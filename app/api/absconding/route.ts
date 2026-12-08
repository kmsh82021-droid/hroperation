import { NextResponse, type NextRequest } from 'next/server'
import { revalidatePath } from 'next/cache'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { getSupabase2Admin } from '@/lib/supabase/admin2'
import { writeAuditLog } from '@/lib/audit'
import { canManageOrg, canToggleTargetActive, canUpdateApplicantStage, isFounderEmail } from '@/lib/rbac'
import { getServerAccessContext, resolveTargetUserAccess } from '@/lib/rbac-server'
import {
  computeMonthlyPayroll,
  deriveWeeklyOffDays,
  getIstDateString,
  round2,
} from '@/lib/payroll'
import { addUtcDays, getWeekdayCode } from '@/lib/absconding-engine'
import {
  loadAllHierarchyNodes,
  loadAssignedHrMap,
  resolveAssignedHrPartner,
  setReportingLine,
} from '@/lib/hierarchy-server'
import { getEmployeeItAssetsFromD1, resolveItDepartmentHead } from '@/lib/it-assets-d1'
import { formatHierarchyShortBadge, isFounderNode } from '@/lib/hierarchy-engine'
import {
  createOffboardingCaseInMongo,
  flagAbscondingByManagerInMongo,
  getMisconductRecordByIdFromMongo,
  getOffboardingCaseByIdFromMongo,
  listMisconductRecordsFromMongo,
  listOffboardingCasesFromMongo,
  resolveMisconductCaseInMongo,
  updateOffboardingCaseInMongo,
} from '@/lib/absconding-mongo'
import {
  sendAbscondingTerminationEmail,
  sendHrAbscondingEscalationEmail,
  sendItHeadOffboardingAssetCollectionEmail,
  sendRedeploymentNoticeEmail,
} from '@/lib/absconding-emails'

export const dynamic = 'force-dynamic'

function addWorkingDaysSkippingSunday(isoDate: string, workingDays: number): string {
  let cursor = isoDate
  let added = 0
  while (added < workingDays) {
    cursor = addUtcDays(cursor, 1)
    if (getWeekdayCode(cursor) !== 'sun') {
      added++
    }
  }
  return cursor
}

async function computeAutomatedFnf(params: {
  userId: string
  employeeEmail: string
  lastWorkingDay: string
  noticeShortfallDeductionInr?: number
  unreturnedAssetsCount?: number
  unreturnedAssetValueInr?: number
}) {
  const {
    userId,
    employeeEmail,
    lastWorkingDay,
    noticeShortfallDeductionInr = 0,
    unreturnedAssetsCount = 0,
    unreturnedAssetValueInr = 0,
  } = params
  const sb2 = getSupabase2Admin()
  const [yStr, mStr] = lastWorkingDay.split('-')
  const year = Number(yStr)
  const month = Number(mStr)
  const monthStart = `${yStr}-${mStr}-01`

  const [assignmentRes, attRes, leavesRes, wfhRes, balRes] = await Promise.all([
    sb2
      ? sb2
          .from('employee_job_assignments')
          .select('*')
          .eq('employee_email', employeeEmail)
          .order('updated_at', { ascending: false })
          .limit(1)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    supabaseAdmin
      .from('attendance')
      .select('work_date, clock_in, clock_out, break_start, break_end, total_hours, status, notes')
      .eq('user_id', userId)
      .gte('work_date', monthStart)
      .lte('work_date', lastWorkingDay),
    (supabaseAdmin as any)
      .from('leave_requests')
      .select('id, start_date, end_date, leave_type, day_type, days_count, status')
      .eq('user_id', userId)
      .gte('end_date', monthStart)
      .lte('start_date', lastWorkingDay),
    (supabaseAdmin as any)
      .from('wfh_records')
      .select('wfh_date, wfh_type')
      .eq('user_id', userId)
      .gte('wfh_date', monthStart)
      .lte('wfh_date', lastWorkingDay),
    supabaseAdmin
      .from('leave_balances')
      .select('leave_type, total, used')
      .eq('user_id', userId)
      .eq('year', year),
  ])

  const assignment: any = assignmentRes?.data ?? null
  const monthlySalary = Number(assignment?.monthly_salary ?? assignment?.stipend_amount ?? 0)
  const workingDaysPerMonth = Number(assignment?.working_days_per_month ?? 26) || 26
  const dailyRate = workingDaysPerMonth > 0 ? round2(monthlySalary / workingDaysPerMonth) : 0

  let earnedWagesInr = 0
  let workedDaysCurrentMonth = 0

  if (monthlySalary > 0) {
    const payroll = computeMonthlyPayroll({
      year,
      month,
      today: lastWorkingDay,
      monthlySalary,
      dailyTargetHours: Number(assignment?.daily_target_hours ?? 9) || 9,
      workingDaysPerMonth,
      weeklyOffDays: deriveWeeklyOffDays(workingDaysPerMonth, assignment?.work_timings),
      joinedDate: assignment?.joined_date ?? null,
      attendanceRecords: (attRes.data ?? []) as any[],
      leaveRequests: (leavesRes.data ?? []) as any[],
      wfhRecords: (wfhRes.data ?? []) as any[],
    })
    earnedWagesInr = round2(payroll.summary.totalEarnedPay)
    workedDaysCurrentMonth = round2(
      payroll.summary.fullDaysCompleted + payroll.summary.partialDaysCount
    )
  }

  const annualBal = (balRes.data ?? []).find((b: any) => b.leave_type === 'annual') as
    | { total: number; used: number }
    | undefined
  const unavailedEarnedLeaveDays = annualBal
    ? Math.max(0, round2(Number(annualBal.total ?? 0) - Number(annualBal.used ?? 0)))
    : 0
  const leaveEncashmentInr = round2(unavailedEarnedLeaveDays * dailyRate)

  // Legal cap on employee notice shortfall deduction: max 15 days' wages (UP Shops Act §20)
  const maxShortfallCap = round2(15 * dailyRate)
  const safeShortfall = Math.min(Math.max(0, round2(noticeShortfallDeductionInr)), maxShortfallCap)
  const safeAssetValue = Math.max(0, round2(unreturnedAssetValueInr))
  const totalCredits = round2(earnedWagesInr + leaveEncashmentInr)
  const totalDeductions = round2(safeShortfall + safeAssetValue)
  const netPayableInr = Math.max(0, round2(totalCredits - totalDeductions))
  const recoveryBalanceInr = Math.max(0, round2(totalDeductions - totalCredits))

  return {
    monthly_salary_inr: round2(monthlySalary),
    working_days_per_month: workingDaysPerMonth,
    daily_rate_inr: dailyRate,
    worked_days_current_month: workedDaysCurrentMonth,
    earned_wages_inr: earnedWagesInr,
    unavailed_earned_leave_days: unavailedEarnedLeaveDays,
    leave_encashment_inr: leaveEncashmentInr,
    notice_shortfall_deduction_inr: safeShortfall,
    unreturned_assets_count: unreturnedAssetsCount,
    unreturned_asset_value_inr: safeAssetValue,
    unreturned_asset_deduction_inr: safeAssetValue,
    other_deductions_inr: 0,
    net_payable_inr: netPayableInr,
    recovery_balance_inr: recoveryBalanceInr,
    fnf_status: 'calculated' as const,
    fnf_paid_at: null,
    fnf_payout_ref: null,
  }
}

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
    action?:
      | 'manager_flag_absconding'
      | 'hr_fire_offboard'
      | 'hr_redeploy'
      | 'approve_kt'
      | 'update_offboarding'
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
    const assetReturnDeadline = body.assetReturnDeadline?.trim() || addUtcDays(todayIst, 3)
    const ktDeadline = body.ktDeadline?.trim() || addUtcDays(todayIst, 3)
    const fnfLegalDeadline = addWorkingDaysSkippingSunday(todayIst, 2)
    const d1Assets = await getEmployeeItAssetsFromD1(record.user_id).catch(() => null)
    const unreturnedAssets = (d1Assets?.assets ?? []).filter((a) => !a.returned)
    const unreturnedAssetValueInr = round2(
      unreturnedAssets.reduce((sum, a) => sum + (Number(a.cost_inr) || 0), 0)
    )
    const autoAssetsText =
      unreturnedAssets.length > 0
        ? unreturnedAssets
            .map(
              (a) =>
                `${a.title}${a.description ? ` (${a.description})` : ''} — ₹${Math.round(
                  a.cost_inr || 0
                ).toLocaleString('en-IN')}`
            )
            .join('; ')
        : d1Assets
        ? '0 Company IT Assets Assigned'
        : 'Company laptop, charger, ID card, and all company files/credentials'

    const assignedAssetsNote = body.assignedAssetsNote?.trim() || autoAssetsText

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

    // 3. Auto-calculate F&F (including automatic deduction for unreturned IT assets)
    const fnf = await computeAutomatedFnf({
      userId: record.user_id,
      employeeEmail: record.employee_email,
      lastWorkingDay: todayIst,
      noticeShortfallDeductionInr: Number(body.noticeShortfallDeductionInr ?? 0),
      unreturnedAssetsCount: unreturnedAssets.length,
      unreturnedAssetValueInr,
    })

    // 4. Create Offboarding Case (with Mandatory KT Approval + Asset Checklist + 2-Day F&F)
    const assignedHr = await resolveAssignedHrPartner(record.user_id)
    const offboarding = await createOffboardingCaseInMongo({
      misconductCaseId: record.id,
      userId: record.user_id,
      employeeName: record.employee_name,
      employeeEmail: record.employee_email,
      departmentName: record.department_name,
      managerId: record.manager_id,
      managerName: record.manager_name,
      assignedHrId: assignedHr?.id ?? caller.userId,
      assignedHrName: assignedHr?.name ?? caller.displayName,
      separationType: 'absconding_misconduct',
      lastWorkingDay: todayIst,
      assetReturnDeadline,
      ktDeadline,
      fnfLegalDeadline,
      assignedAssetsNote,
      fnf,
    })

    // 5. Mark Misconduct Case as absconded_terminated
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

    // 6. Email employee with Termination Order + Asset Return Deadline + Mandatory KT + Automated F&F
    await sendAbscondingTerminationEmail({
      employeeEmail: record.employee_email,
      personalEmail: record.personal_email,
      employeeName: record.employee_name,
      caseCode: record.case_code,
      offboardingCode: offboarding.offboarding_code,
      consecutiveAbsentDays: record.consecutive_absent_days,
      terminatedByName: caller.displayName,
      assetReturnDeadline,
      ktDeadline,
      fnfLegalDeadline,
      assignedAssetsNote,
      earnedWagesInr: fnf.earned_wages_inr,
      leaveEncashmentInr: fnf.leave_encashment_inr,
      unreturnedAssetDeductionInr: fnf.unreturned_asset_deduction_inr,
      netPayableInr: fnf.net_payable_inr,
    }).catch(() => {})

    // 7. Dynamically notify Head of "Information Technology" Department ONLY if employee has unreturned IT assets
    if (unreturnedAssets.length > 0) {
      try {
        const itHead = await resolveItDepartmentHead()
        if (itHead?.email) {
          await sendItHeadOffboardingAssetCollectionEmail({
            itHeadEmail: itHead.email,
            itHeadName: itHead.name,
            employeeName: record.employee_name,
            employeeEmail: record.employee_email,
            departmentName: record.department_name,
            offboardingCode: offboarding.offboarding_code,
            terminationDate: todayIst,
            assetReturnDeadline,
            unreturnedAssets,
            totalAssetValueInr: unreturnedAssetValueInr,
          }).catch(() => {})
        }
      } catch {
        // Non-fatal
      }
    }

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
        fnf_legal_deadline: fnfLegalDeadline,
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
      offCase.fnf.earned_wages_inr + offCase.fnf.leave_encashment_inr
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

  return NextResponse.json({ error: 'Unsupported action.' }, { status: 400 })
}
