import { NextResponse, type NextRequest } from 'next/server'
import { revalidatePath } from 'next/cache'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { getSupabase2Admin } from '@/lib/supabase/admin2'
import { writeAuditLog } from '@/lib/audit'
import { canManageOrg, canToggleTargetActive, canUpdateApplicantStage, isFounderEmail } from '@/lib/rbac'
import { getServerAccessContext, resolveTargetUserAccess } from '@/lib/rbac-server'
import {
  getIstDateString,
  round2,
} from '@/lib/payroll'
import { addUtcDays } from '@/lib/absconding-engine'
import {
  loadAllHierarchyNodes,
  loadAssignedHrMap,
  resolveAssignedHrPartner,
  setReportingLine,
} from '@/lib/hierarchy-server'
import { formatHierarchyShortBadge, isFounderNode } from '@/lib/hierarchy-engine'
import {
  createDisciplinaryMisconductCaseInMongo,
  flagAbscondingByManagerInMongo,
  getMisconductRecordByIdFromMongo,
  getOffboardingCaseByIdFromMongo,
  listMisconductRecordsFromMongo,
  listOffboardingCasesFromMongo,
  recordMisconductInquiryInMongo,
  resolveMisconductCaseInMongo,
  updateOffboardingCaseInMongo,
  type MisconductType,
} from '@/lib/absconding-mongo'
import {
  sendAbscondingTerminationEmail,
  sendDisciplinaryShowCauseEmail,
  sendHrAbscondingEscalationEmail,
  sendRedeploymentNoticeEmail,
} from '@/lib/absconding-emails'
import { initiateUnifiedOffboardingPipeline } from '@/lib/offboarding-fnf-server'

export const dynamic = 'force-dynamic'

export async function GET() {
  const caller = await getServerAccessContext()
  if (!caller) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const isHrAuthority =
    canManageOrg(caller.access.accessLevel) ||
    canUpdateApplicantStage(caller.access.accessLevel) ||
    isFounderEmail(caller.email)

  const [{ data: approverRows }, { data: deptRows }, hierarchyState, hrMap] = await Promise.all([
    supabaseAdmin.from('user_approvers').select('user_id').eq('approver_id', caller.userId),
    supabaseAdmin.from('departments').select('id, name').order('name'),
    loadAllHierarchyNodes(),
    loadAssignedHrMap(),
  ])

  const directReportIds = new Set(
    ((approverRows ?? []) as Array<{ user_id: string }>).map((r) => r.user_id)
  )

  const [records, offboardingCases] = await Promise.all([
    listMisconductRecordsFromMongo({
      viewerId: caller.userId,
      isPrivilegedViewer: isHrAuthority,
      directReportIds,
    }),
    listOffboardingCasesFromMongo({
      viewerId: caller.userId,
      isPrivilegedViewer: isHrAuthority,
      directReportIds,
    }),
  ])

  const departments = (deptRows ?? []) as Array<{ id: string; name: string }>
  const deptNameById = new Map(departments.map((d) => [d.id, d.name]))
  const hrDeptIds = new Set(
    departments.filter((d) => /human\s*resources|\bhr\b/i.test(d.name)).map((d) => d.id)
  )

  const { nodesByUser, profilesByUser } = hierarchyState

  const managers = Array.from(nodesByUser.values())
    .filter((n) => {
      const p = profilesByUser.get(n.userId)
      return p?.is_active && (isFounderNode(n) || n.hierarchyLevel >= 1)
    })
    .map((n) => {
      const p = profilesByUser.get(n.userId)!
      return {
        id: n.userId,
        name: p.display_name || p.full_name || p.email,
        email: p.email,
        departmentId: n.departmentId,
        badge: formatHierarchyShortBadge(n.hierarchyLevel, isFounderNode(n)),
      }
    })
    .sort((a, b) => a.name.localeCompare(b.name))

  const founderProfile = Array.from(profilesByUser.values()).find(
    (p) => p.is_active && isFounderEmail(p.email)
  )

  const hrPartners = Array.from(profilesByUser.values())
    .filter(
      (p) =>
        p.is_active &&
        (isFounderEmail(p.email) || (p.department_id ? hrDeptIds.has(p.department_id) : false))
    )
    .map((p) => ({
      id: p.id,
      name: p.display_name || p.full_name || p.email,
      email: p.email,
      isFounder: isFounderEmail(p.email),
    }))
    .sort((a, b) => (a.isFounder === b.isFounder ? a.name.localeCompare(b.name) : a.isFounder ? -1 : 1))

  const staffHrAssignments = isHrAuthority
    ? Array.from(profilesByUser.values())
        .filter((p) => p.is_active && !isFounderEmail(p.email))
        .map((p) => {
          const explicitHrId = hrMap.get(p.id) ?? null
          const resolvedHr =
            (explicitHrId && profilesByUser.get(explicitHrId)) || founderProfile || null
          return {
            userId: p.id,
            name: p.display_name || p.full_name || p.email,
            email: p.email,
            departmentName: p.department_id ? deptNameById.get(p.department_id) ?? null : null,
            assignedHrId: explicitHrId || founderProfile?.id || null,
            assignedHrName: resolvedHr
              ? resolvedHr.display_name || resolvedHr.full_name || resolvedHr.email
              : 'Unassigned',
            isFallbackFounder: !explicitHrId && Boolean(founderProfile),
          }
        })
        .sort((a, b) => a.name.localeCompare(b.name))
    : []

  return NextResponse.json({
    viewer: {
      userId: caller.userId,
      displayName: caller.displayName,
      isHrAuthority,
      isManager: caller.access.accessLevel === 'manager' || directReportIds.size > 0,
    },
    records,
    offboardingCases,
    departments,
    managers,
    hrPartners,
    staffHrAssignments,
  })
}

export async function POST(request: NextRequest) {
  const caller = await getServerAccessContext()
  if (!caller) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const body = (await request.json().catch(() => ({}))) as {
    caseId?: string
    offboardingCaseId?: string
    targetUserId?: string
    action?:
      | 'manager_flag_absconding'
      | 'hr_create_disciplinary_scn'
      | 'hr_record_inquiry'
      | 'hr_initiate_separation'
      | 'hr_fire_offboard'
      | 'hr_redeploy'
      | 'approve_kt'
      | 'update_offboarding'
    misconductType?: Exclude<MisconductType, 'absconding_7_plus_days'>
    incidentSummary?: string
    evidenceUrl?: string
    employeeReplySummary?: string
    inquiryFindings?: string
    separationMode?: 'discharge_with_notice' | 'discharge_pay_in_lieu' | 'probation_exit' | 'retrenchment'
    lastWorkingDay?: string
    noticePayInLieuDays?: number
    notes?: string
    assetReturnDeadline?: string
    ktDeadline?: string
    assignedAssetsNote?: string
    noticeShortfallDeductionInr?: number
    newDepartmentId?: string | null
    newManagerId?: string | null
    checklist?: Partial<{
      assets_returned: boolean
      id_card_returned: boolean
      email_revoked: boolean
      lark_revoked: boolean
      github_revoked: boolean
    }>
    otherDeductionsInr?: number
    fnfStatus?: 'calculated' | 'paid'
    fnfPayoutRef?: string
  }

  const isHrAuthority =
    canManageOrg(caller.access.accessLevel) ||
    canUpdateApplicantStage(caller.access.accessLevel) ||
    isFounderEmail(caller.email)

  // ── 1. Manager Action: Flag Absconding & Escalate to Assigned HR ONLY ──
  if (body.action === 'manager_flag_absconding') {
    const caseId = String(body.caseId || '').trim()
    if (!caseId) return NextResponse.json({ error: 'caseId is required.' }, { status: 400 })
    const record = await getMisconductRecordByIdFromMongo(caseId)
    if (!record) return NextResponse.json({ error: 'Misconduct case not found.' }, { status: 404 })
    if (record.status !== 'open') {
      return NextResponse.json(
        { error: `Case is already in status "${record.status}".` },
        { status: 400 }
      )
    }

    const { data: approverRow } = await supabaseAdmin
      .from('user_approvers')
      .select('user_id')
      .eq('user_id', record.user_id)
      .eq('approver_id', caller.userId)
      .maybeSingle()

    const isDirectManager = record.manager_id === caller.userId || Boolean(approverRow)
    if (!isDirectManager && !isHrAuthority) {
      return NextResponse.json(
        { error: 'Only the employee’s Direct Reporting Manager or HR can flag absconding.' },
        { status: 403 }
      )
    }

    const assignedHr = await resolveAssignedHrPartner(record.user_id)
    const updated = await flagAbscondingByManagerInMongo({
      caseId: record.id,
      managerId: caller.userId,
      managerName: caller.displayName,
      assignedHrUserId: assignedHr?.id ?? null,
      assignedHrName: assignedHr?.name ?? null,
      assignedHrEmail: assignedHr?.email ?? null,
      managerNotes: body.notes ?? null,
    })

    if (assignedHr?.email) {
      await sendHrAbscondingEscalationEmail({
        hrEmail: assignedHr.email,
        hrName: assignedHr.name,
        managerName: caller.displayName,
        employeeName: record.employee_name,
        employeeEmail: record.employee_email,
        departmentName: record.department_name,
        caseCode: record.case_code,
        consecutiveAbsentDays: record.consecutive_absent_days,
        managerNotes: body.notes ?? null,
      }).catch(() => {})
    }

    await writeAuditLog({
      actorId: caller.userId,
      actorEmail: caller.email,
      action: 'user_updated',
      entityTable: 'hr_misconduct_records',
      entityId: record.id,
      beforeData: { status: record.status },
      afterData: {
        status: 'manager_flagged_absconding',
        assigned_hr_email: assignedHr?.email ?? null,
      },
    }).catch(() => {})

    try {
      revalidatePath('/absconding')
    } catch {
      // Non-fatal
    }

    return NextResponse.json({
      success: true,
      record: updated,
      notifiedHr: assignedHr ? `${assignedHr.name} (${assignedHr.email})` : null,
    })
  }

  // ── 2. HR Choice A: Confirm Termination & Start Offboarding + Automated F&F ──
  if (body.action === 'hr_fire_offboard') {
    if (!isHrAuthority) {
      return NextResponse.json(
        {
          error:
            'Managers cannot fire employees directly. Only HR / Founder can confirm termination and start offboarding.',
        },
        { status: 403 }
      )
    }
    const caseId = String(body.caseId || '').trim()
    if (!caseId) return NextResponse.json({ error: 'caseId is required.' }, { status: 400 })
    const record = await getMisconductRecordByIdFromMongo(caseId)
    if (!record) return NextResponse.json({ error: 'Misconduct case not found.' }, { status: 404 })
    if (record.status === 'absconded_terminated') {
      return NextResponse.json({ error: 'Termination & offboarding already initiated.' }, { status: 400 })
    }

    // Natural Justice Guardrail: Non-absconding disciplinary misconduct cases MUST have
    // Show-Cause Notice issued + Employee Reply / Inquiry Findings recorded before 0-notice termination.
    if (
      record.misconduct_type !== 'absconding_7_plus_days' &&
      (!record.employee_scn_sent_at || !record.inquiry_findings)
    ) {
      return NextResponse.json(
        {
          error:
            'Statutory Natural Justice Guardrail: You must first issue a Show-Cause Notice and record Employee Reply & Inquiry Findings before confirming 0-notice misconduct termination.',
        },
        { status: 400 }
      )
    }

    const targetAccess = await resolveTargetUserAccess(record.user_id, record.employee_email)
    const activeCheck = canToggleTargetActive({
      actorLevel: caller.access.accessLevel,
      targetCurrentLevel: targetAccess.access.accessLevel,
      isSelf: record.user_id === caller.userId,
      targetEmail: record.employee_email,
    })
    if (!activeCheck.allowed) {
      return NextResponse.json(
        { error: activeCheck.reason || 'Not permitted to deactivate this user.' },
        { status: 403 }
      )
    }

    const todayIst = getIstDateString()
    const nowIso = new Date().toISOString()

    // 1. Deactivate portal access & revoke active sessions
    await supabaseAdmin
      .from('user_profiles')
      .update({ is_active: false })
      .eq('id', record.user_id)
    await (supabaseAdmin.auth.admin as any).signOut?.(record.user_id).catch(() => {})

    // 2. End active job assignment in SB2
    const sb2 = getSupabase2Admin()
    if (sb2) {
      await sb2
        .from('employee_job_assignments')
        .update({ status: 'ended', updated_at: nowIso })
        .eq('employee_email', record.employee_email)
    }

    // 3. Unified Offboarding Pipeline (Automated F&F + Asset Deduction + IT Head Alert)
    const { offboarding } = await initiateUnifiedOffboardingPipeline({
      misconductCaseId: record.id,
      userId: record.user_id,
      employeeName: record.employee_name,
      employeeEmail: record.employee_email,
      personalEmail: record.personal_email,
      departmentName: record.department_name,
      managerId: record.manager_id,
      managerName: record.manager_name,
      actorUserId: caller.userId,
      actorDisplayName: caller.displayName,
      separationType:
        record.misconduct_type === 'absconding_7_plus_days'
          ? 'absconding_misconduct'
          : 'termination',
      lastWorkingDay: todayIst,
      assetReturnDeadline: body.assetReturnDeadline?.trim() || addUtcDays(todayIst, 3),
      ktDeadline: body.ktDeadline?.trim() || addUtcDays(todayIst, 3),
      assignedAssetsNoteOverride: body.assignedAssetsNote,
      noticeShortfallDeductionInr: Number(body.noticeShortfallDeductionInr ?? 0),
      includeGratuityIfEligible: false,
      sendGenericOffboardingEmail: false,
    })
    const fnf = offboarding.fnf

    // 4. Mark Misconduct Case as absconded_terminated
    const updated = await resolveMisconductCaseInMongo({
      caseId: record.id,
      status: 'absconded_terminated',
      resolutionNote:
        body.notes?.trim() ||
        `HR (${caller.displayName}) confirmed misconduct termination & initiated offboarding ${offboarding.offboarding_code}.`,
      resolvedByUserId: caller.userId,
      resolvedByName: caller.displayName,
      offboardingCaseId: offboarding.id,
    })

    // 5. Email employee with Termination Order + Asset Return Deadline + Mandatory KT + Automated F&F
    await sendAbscondingTerminationEmail({
      employeeEmail: record.employee_email,
      personalEmail: record.personal_email,
      employeeName: record.employee_name,
      caseCode: record.case_code,
      offboardingCode: offboarding.offboarding_code,
      consecutiveAbsentDays: record.consecutive_absent_days,
      terminatedByName: caller.displayName,
      assetReturnDeadline: offboarding.asset_return_deadline,
      ktDeadline: offboarding.kt_deadline,
      fnfLegalDeadline: offboarding.fnf_legal_deadline,
      assignedAssetsNote: offboarding.assigned_assets_note,
      earnedWagesInr: fnf.earned_wages_inr,
      leaveEncashmentInr: fnf.leave_encashment_inr,
      unreturnedAssetDeductionInr: fnf.unreturned_asset_deduction_inr,
      netPayableInr: fnf.net_payable_inr,
    }).catch(() => {})

    await writeAuditLog({
      actorId: caller.userId,
      actorEmail: caller.email,
      action: 'user_updated',
      entityTable: 'hr_offboarding_cases',
      entityId: offboarding.id,
      afterData: {
        offboarding_code: offboarding.offboarding_code,
        misconduct_case_code: record.case_code,
        net_payable_inr: fnf.net_payable_inr,
        fnf_legal_deadline: offboarding.fnf_legal_deadline,
      },
    }).catch(() => {})

    try {
      revalidatePath('/absconding')
      revalidatePath('/directory')
      revalidatePath('/hierarchy')
    } catch {
      // Non-fatal
    }

    return NextResponse.json({ success: true, record: updated, offboarding })
  }

  // ── 3. HR Choice B: Redeploy Resource to Another Department / Manager ──
  if (body.action === 'hr_redeploy') {
    if (!isHrAuthority) {
      return NextResponse.json(
        { error: 'Only HR / Founder can redeploy an employee.' },
        { status: 403 }
      )
    }
    const caseId = String(body.caseId || '').trim()
    if (!caseId) return NextResponse.json({ error: 'caseId is required.' }, { status: 400 })
    const record = await getMisconductRecordByIdFromMongo(caseId)
    if (!record) return NextResponse.json({ error: 'Misconduct case not found.' }, { status: 404 })

    let newDepartmentName: string | null = record.department_name
    if (body.newDepartmentId) {
      await (supabaseAdmin as any)
        .from('user_profiles')
        .update({ department_id: body.newDepartmentId })
        .eq('id', record.user_id)
      const { data: dRow } = await supabaseAdmin
        .from('departments')
        .select('name')
        .eq('id', body.newDepartmentId)
        .maybeSingle()
      newDepartmentName = dRow?.name ?? newDepartmentName
    }

    let newManagerName: string | null = null
    let newManagerEmail: string | null = null
    if (body.newManagerId) {
      const repRes = await setReportingLine({
        actorId: caller.userId,
        actorEmail: caller.email,
        actorAccessLevel: caller.access.accessLevel,
        targetUserId: record.user_id,
        proposedManagerId: body.newManagerId,
        enforceLHierarchyRules: false,
      })
      if (!repRes.ok) {
        return NextResponse.json(
          { error: repRes.error || 'Failed to reassign reporting manager.' },
          { status: repRes.status ?? 400 }
        )
      }
      const { data: mgrRow } = await supabaseAdmin
        .from('user_profiles')
        .select('display_name, full_name, email')
        .eq('id', body.newManagerId)
        .maybeSingle()
      newManagerName = mgrRow?.display_name || mgrRow?.full_name || mgrRow?.email || null
      newManagerEmail = mgrRow?.email || null
    }

    const updated = await resolveMisconductCaseInMongo({
      caseId: record.id,
      status: 'resolved_redeployed',
      resolutionNote:
        body.notes?.trim() ||
        `HR (${caller.displayName}) redeployed resource${newDepartmentName ? ` to ${newDepartmentName}` : ''}${newManagerName ? ` under ${newManagerName}` : ''}. Prior misconduct remains permanently logged.`,
      resolvedByUserId: caller.userId,
      resolvedByName: caller.displayName,
    })

    await sendRedeploymentNoticeEmail({
      employeeEmail: record.employee_email,
      employeeName: record.employee_name,
      newManagerEmail,
      newManagerName,
      newDepartmentName,
      caseCode: record.case_code,
      hrName: caller.displayName,
      notes: body.notes ?? null,
    }).catch(() => {})

    try {
      revalidatePath('/absconding')
      revalidatePath('/hierarchy')
      revalidatePath('/settings')
    } catch {
      // Non-fatal
    }

    return NextResponse.json({ success: true, record: updated })
  }

  // ── 4. Manager Action: Approve Mandatory KT Completed ──
  if (body.action === 'approve_kt') {
    const offId = String(body.offboardingCaseId || '').trim()
    if (!offId) return NextResponse.json({ error: 'offboardingCaseId is required.' }, { status: 400 })
    const offCase = await getOffboardingCaseByIdFromMongo(offId)
    if (!offCase) return NextResponse.json({ error: 'Offboarding case not found.' }, { status: 404 })

    const isCaseManager = offCase.manager_id === caller.userId
    if (!isCaseManager && !isHrAuthority) {
      return NextResponse.json(
        { error: 'Only the employee’s Reporting Manager (or HR/Founder) can approve mandatory KT.' },
        { status: 403 }
      )
    }

    const nowIso = new Date().toISOString()
    const allCleared =
      Object.values(offCase.checklist).every(Boolean) && offCase.fnf.fnf_status === 'paid'

    const updated = await updateOffboardingCaseInMongo(offId, {
      kt_status: 'approved',
      kt_approved_by_user_id: caller.userId,
      kt_approved_by_name: caller.displayName,
      kt_approved_at: nowIso,
      kt_notes: body.notes?.trim() || 'Mandatory KT handover verified and approved.',
      ...(allCleared ? { status: 'completed' } : {}),
    })

    return NextResponse.json({ success: true, offboarding: updated })
  }

  // ── 5. HR Action: Update Offboarding Checklist & Automated F&F Status ──
  if (body.action === 'update_offboarding') {
    if (!isHrAuthority) {
      return NextResponse.json({ error: 'Only HR / Founder can update offboarding clearance & F&F.' }, { status: 403 })
    }
    const offId = String(body.offboardingCaseId || '').trim()
    if (!offId) return NextResponse.json({ error: 'offboardingCaseId is required.' }, { status: 400 })
    const offCase = await getOffboardingCaseByIdFromMongo(offId)
    if (!offCase) return NextResponse.json({ error: 'Offboarding case not found.' }, { status: 404 })

    const nextChecklist = {
      ...offCase.checklist,
      ...(body.checklist ?? {}),
    }

    const nextShortfall =
      body.noticeShortfallDeductionInr !== undefined
        ? Math.min(
            Math.max(0, round2(Number(body.noticeShortfallDeductionInr))),
            round2(15 * offCase.fnf.daily_rate_inr)
          )
        : offCase.fnf.notice_shortfall_deduction_inr

    const nextOtherDed =
      body.otherDeductionsInr !== undefined
        ? Math.max(0, round2(Number(body.otherDeductionsInr)))
        : offCase.fnf.other_deductions_inr

    // Automatically waive unreturned IT asset deduction once IT/HR marks assets_returned = true
    const baseAssetValue = Number(offCase.fnf.unreturned_asset_value_inr ?? 0)
    const nextAssetDeduction = nextChecklist.assets_returned ? 0 : baseAssetValue

    const totalCredits = round2(
      offCase.fnf.earned_wages_inr +
        offCase.fnf.leave_encashment_inr +
        Number(offCase.fnf.notice_pay_in_lieu_inr ?? 0) +
        Number(offCase.fnf.retrenchment_compensation_inr ?? 0) +
        Number(offCase.fnf.gratuity_inr ?? 0)
    )
    const totalDeductions = round2(nextShortfall + nextAssetDeduction + nextOtherDed)
    const nextNet = Math.max(0, round2(totalCredits - totalDeductions))
    const nextRecovery = Math.max(0, round2(totalDeductions - totalCredits))

    const nextFnfStatus = body.fnfStatus ?? offCase.fnf.fnf_status
    const nextFnf = {
      ...offCase.fnf,
      notice_shortfall_deduction_inr: nextShortfall,
      unreturned_asset_deduction_inr: nextAssetDeduction,
      other_deductions_inr: nextOtherDed,
      net_payable_inr: nextNet,
      recovery_balance_inr: nextRecovery,
      fnf_status: nextFnfStatus,
      fnf_paid_at:
        nextFnfStatus === 'paid' && !offCase.fnf.fnf_paid_at
          ? new Date().toISOString()
          : offCase.fnf.fnf_paid_at,
      fnf_payout_ref: body.fnfPayoutRef?.trim() || offCase.fnf.fnf_payout_ref,
    }

    const allDone =
      offCase.kt_status === 'approved' &&
      Object.values(nextChecklist).every(Boolean) &&
      nextFnf.fnf_status === 'paid'

    const updated = await updateOffboardingCaseInMongo(offId, {
      checklist: nextChecklist,
      fnf: nextFnf,
      status: allDone ? 'completed' : 'in_progress',
    })

    return NextResponse.json({ success: true, offboarding: updated })
  }

  // ── 6. HR Action: Issue Non-Absconding Disciplinary Show-Cause Notice (Natural Justice) ──
  if (body.action === 'hr_create_disciplinary_scn') {
    if (!isHrAuthority) {
      return NextResponse.json(
        { error: 'Only HR / Founder can issue a formal Disciplinary Show-Cause Notice.' },
        { status: 403 }
      )
    }
    const targetUserId = String(body.targetUserId || '').trim()
    const misconductType = (body.misconductType || 'policy_breach') as Exclude<
      MisconductType,
      'absconding_7_plus_days'
    >
    const incidentSummary = String(body.incidentSummary || '').trim()
    if (!targetUserId || !incidentSummary) {
      return NextResponse.json(
        { error: 'targetUserId and incidentSummary are required.' },
        { status: 400 }
      )
    }

    const [{ data: emp }, { data: mgrLink }] = await Promise.all([
      supabaseAdmin
        .from('user_profiles')
        .select('id, email, full_name, display_name, department_id')
        .eq('id', targetUserId)
        .maybeSingle(),
      supabaseAdmin
        .from('user_approvers')
        .select('approver_id')
        .eq('user_id', targetUserId)
        .limit(1)
        .maybeSingle(),
    ])
    if (!emp) return NextResponse.json({ error: 'Employee not found.' }, { status: 404 })

    const [deptRes, mgrRes, assignedHr] = await Promise.all([
      emp.department_id
        ? supabaseAdmin.from('departments').select('name').eq('id', emp.department_id).maybeSingle()
        : Promise.resolve({ data: null }),
      mgrLink?.approver_id
        ? supabaseAdmin
            .from('user_profiles')
            .select('id, email, full_name, display_name')
            .eq('id', mgrLink.approver_id)
            .maybeSingle()
        : Promise.resolve({ data: null }),
      resolveAssignedHrPartner(targetUserId),
    ])

    const empName = emp.display_name || emp.full_name || emp.email
    const mgr = mgrRes.data as any
    const record = await createDisciplinaryMisconductCaseInMongo({
      userId: emp.id,
      employeeName: empName,
      employeeEmail: emp.email,
      personalEmail: null,
      departmentId: emp.department_id,
      departmentName: (deptRes.data as any)?.name ?? null,
      managerId: mgr?.id ?? null,
      managerName: mgr ? mgr.display_name || mgr.full_name || mgr.email : null,
      managerEmail: mgr?.email ?? null,
      assignedHrUserId: assignedHr?.id ?? caller.userId,
      assignedHrName: assignedHr?.name ?? caller.displayName,
      assignedHrEmail: assignedHr?.email ?? caller.email,
      misconductType,
      incidentSummary,
      evidenceUrl: body.evidenceUrl?.trim() || null,
      actorId: caller.userId,
      actorName: caller.displayName,
    })

    await sendDisciplinaryShowCauseEmail({
      employeeEmail: emp.email,
      employeeName: empName,
      caseCode: record.case_code,
      misconductType,
      incidentSummary,
      evidenceUrl: body.evidenceUrl?.trim() || null,
      replyWindowHours: 48,
    }).catch(() => {})

    return NextResponse.json({ success: true, record })
  }

  // ── 7. HR Action: Record Employee Reply & Domestic Inquiry Findings ──
  if (body.action === 'hr_record_inquiry') {
    if (!isHrAuthority) {
      return NextResponse.json(
        { error: 'Only HR / Founder can record inquiry findings.' },
        { status: 403 }
      )
    }
    const caseId = String(body.caseId || '').trim()
    const reply = String(body.employeeReplySummary || '').trim()
    const findings = String(body.inquiryFindings || '').trim()
    if (!caseId || !findings) {
      return NextResponse.json(
        { error: 'caseId and inquiryFindings are required.' },
        { status: 400 }
      )
    }
    const updated = await recordMisconductInquiryInMongo({
      caseId,
      employeeReplySummary: reply || 'No reply received within stipulated Show-Cause window (ex-parte).',
      inquiryFindings: findings,
      recordedByName: caller.displayName,
    })
    if (!updated) return NextResponse.json({ error: 'Case not found.' }, { status: 404 })
    return NextResponse.json({ success: true, record: updated })
  }

  // ── 8. HR Action: Normal Discharge / Probation Non-Confirmation / Retrenchment ──
  if (body.action === 'hr_initiate_separation') {
    if (!isHrAuthority) {
      return NextResponse.json(
        { error: 'Only HR / Founder can initiate employer separation.' },
        { status: 403 }
      )
    }
    const targetUserId = String(body.targetUserId || '').trim()
    if (!targetUserId) {
      return NextResponse.json({ error: 'targetUserId is required.' }, { status: 400 })
    }

    const { data: emp } = await supabaseAdmin
      .from('user_profiles')
      .select('id, email, full_name, display_name, department_id')
      .eq('id', targetUserId)
      .maybeSingle()
    if (!emp) return NextResponse.json({ error: 'Employee not found.' }, { status: 404 })

    const targetAccess = await resolveTargetUserAccess(emp.id, emp.email)
    const activeCheck = canToggleTargetActive({
      actorLevel: caller.access.accessLevel,
      targetCurrentLevel: targetAccess.access.accessLevel,
      isSelf: emp.id === caller.userId,
      targetEmail: emp.email,
    })
    if (!activeCheck.allowed) {
      return NextResponse.json({ error: activeCheck.reason || 'Forbidden.' }, { status: 403 })
    }

    const [{ data: mgrLink }, deptRes] = await Promise.all([
      supabaseAdmin
        .from('user_approvers')
        .select('approver_id')
        .eq('user_id', emp.id)
        .limit(1)
        .maybeSingle(),
      emp.department_id
        ? supabaseAdmin.from('departments').select('name').eq('id', emp.department_id).maybeSingle()
        : Promise.resolve({ data: null }),
    ])
    const mgrRes = mgrLink?.approver_id
      ? await supabaseAdmin
          .from('user_profiles')
          .select('id, email, full_name, display_name')
          .eq('id', mgrLink.approver_id)
          .maybeSingle()
      : { data: null }
    const mgr = mgrRes.data as any

    const todayIst = getIstDateString()
    const mode = body.separationMode || 'discharge_pay_in_lieu'
    const isProbation = mode === 'probation_exit'
    const isRetrenchment = mode === 'retrenchment'
    const statutoryNoticeDays = isProbation ? 15 : 30

    const lwd =
      body.lastWorkingDay && /^\d{4}-\d{2}-\d{2}$/.test(body.lastWorkingDay)
        ? body.lastWorkingDay
        : mode === 'discharge_with_notice'
        ? addUtcDays(todayIst, statutoryNoticeDays)
        : todayIst

    const servedDays = Math.max(
      0,
      Math.round(
        (Date.parse(`${lwd}T00:00:00Z`) - Date.parse(`${todayIst}T00:00:00Z`)) / 86_400_000
      )
    )
    const defaultNoticePayDays = Math.max(0, statutoryNoticeDays - servedDays)
    const noticePayInLieuDays =
      body.noticePayInLieuDays !== undefined
        ? Math.max(0, Number(body.noticePayInLieuDays))
        : defaultNoticePayDays

    if (lwd <= todayIst) {
      const nowIso = new Date().toISOString()
      await supabaseAdmin.from('user_profiles').update({ is_active: false }).eq('id', emp.id)
      const sb2 = getSupabase2Admin()
      if (sb2) {
        await sb2
          .from('employee_job_assignments')
          .update({ status: 'ended', updated_at: nowIso })
          .eq('employee_email', emp.email)
      }
    }

    const empName = emp.display_name || emp.full_name || emp.email
    const { offboarding } = await initiateUnifiedOffboardingPipeline({
      userId: emp.id,
      employeeName: empName,
      employeeEmail: emp.email,
      departmentName: (deptRes.data as any)?.name ?? null,
      managerId: mgr?.id ?? null,
      managerName: mgr ? mgr.display_name || mgr.full_name || mgr.email : null,
      actorUserId: caller.userId,
      actorDisplayName: caller.displayName,
      separationType: isRetrenchment
        ? 'retrenchment'
        : isProbation
        ? 'probation_exit'
        : 'termination',
      lastWorkingDay: lwd,
      noticePayInLieuDays,
      isRetrenchment,
      includeGratuityIfEligible: true,
      sendGenericOffboardingEmail: true,
    })

    return NextResponse.json({ success: true, offboarding })
  }

  return NextResponse.json({ error: 'Unsupported action.' }, { status: 400 })
}
