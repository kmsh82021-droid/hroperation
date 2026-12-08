import { NextResponse, type NextRequest } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { getSupabase2Admin } from '@/lib/supabase/admin2'
import { getIstDateString, round2 } from '@/lib/payroll'
import { getServerAccessContext, resolveTargetUserAccess } from '@/lib/rbac-server'
import { canManageOrg, canToggleTargetActive } from '@/lib/rbac'
import { initiateUnifiedOffboardingPipeline } from '@/lib/offboarding-fnf-server'

export const dynamic = 'force-dynamic'

function addDaysToIsoDate(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d + Math.max(0, days)))
  return dt.toISOString().slice(0, 10)
}

async function getCallerContext() {
  const caller = await getServerAccessContext()
  if (!caller) return null

  const approverRowsRes = await supabaseAdmin
    .from('user_approvers')
    .select('user_id')
    .eq('approver_id', caller.userId)

  const isAdmin = canManageOrg(caller.access.accessLevel)
  const directReportIds = new Set(
    (!approverRowsRes.error && approverRowsRes.data ? approverRowsRes.data : []).map(
      (r: { user_id: string }) => r.user_id
    )
  )
  const canReview = isAdmin || directReportIds.size > 0 || caller.access.accessLevel === 'manager'

  return {
    userId: caller.userId,
    email: caller.email,
    name: caller.displayName,
    accessLevel: caller.access.accessLevel,
    isAdmin,
    directReportIds,
    canReview,
  }
}

export async function GET() {
  const ctx = await getCallerContext()
  if (!ctx) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const sb2 = getSupabase2Admin()
  if (!sb2) return NextResponse.json({ error: 'Supabase 2 is not configured.' }, { status: 500 })

  const { data: myRows, error: myErr } = await sb2
    .from('employee_resignations')
    .select('*')
    .eq('user_id', ctx.userId)
    .order('created_at', { ascending: false })
    .limit(10)

  if (myErr) {
    const missingTable =
      myErr.code === 'PGRST205' ||
      myErr.code === '42P01' ||
      String(myErr.message || '').includes('schema cache')
    if (missingTable) {
      return NextResponse.json({
        missingTable: true,
        myResignations: [],
        teamResignations: [],
        canReview: ctx.canReview,
        isAdmin: ctx.isAdmin,
      })
    }
    return NextResponse.json({ error: myErr.message }, { status: 500 })
  }

  let teamResignations: any[] = []
  if (ctx.canReview) {
    const { data: rows } = await sb2
      .from('employee_resignations')
      .select('*')
      .in('status', ['pending', 'approved'])
      .order('created_at', { ascending: false })
      .limit(100)

    teamResignations = (rows ?? []).filter((r: any) => {
      if (ctx.isAdmin) return true
      return r.manager_id === ctx.userId || ctx.directReportIds.has(r.user_id)
    })
  }

  return NextResponse.json({
    missingTable: false,
    myResignations: myRows ?? [],
    teamResignations,
    canReview: ctx.canReview,
    isAdmin: ctx.isAdmin,
  })
}

export async function POST(request: NextRequest) {
  const ctx = await getCallerContext()
  if (!ctx) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const sb2 = getSupabase2Admin()
  if (!sb2) return NextResponse.json({ error: 'Supabase 2 is not configured.' }, { status: 500 })

  const body = (await request.json()) as { reason?: string }
  const reason = (body.reason || '').trim()
  if (!reason || reason.length < 5) {
    return NextResponse.json(
      { error: 'Please provide a brief reason for your resignation.' },
      { status: 400 }
    )
  }

  // Prevent duplicate active resignation
  const { data: activeExisting } = await sb2
    .from('employee_resignations')
    .select('id, status')
    .eq('user_id', ctx.userId)
    .in('status', ['pending', 'approved'])
    .maybeSingle()

  if (activeExisting) {
    return NextResponse.json(
      { error: 'You already have an active resignation request.' },
      { status: 409 }
    )
  }

  // Look up employee's active job assignment (for mandatory notice_period_days) & direct manager
  const [byUserRes, byEmailRes, managerRes] = await Promise.all([
    sb2
      .from('employee_job_assignments')
      .select('role_title, track, notice_period_days')
      .eq('user_id', ctx.userId)
      .eq('status', 'active')
      .maybeSingle(),
    sb2
      .from('employee_job_assignments')
      .select('role_title, track, notice_period_days')
      .eq('employee_email', ctx.email)
      .eq('status', 'active')
      .maybeSingle(),
    supabaseAdmin
      .from('user_approvers')
      .select('approver_id')
      .eq('user_id', ctx.userId)
      .order('priority', { ascending: true })
      .limit(1),
  ])

  const assignment = byUserRes.data || byEmailRes.data
  const noticePeriodDays =
    assignment?.notice_period_days != null
      ? Number(assignment.notice_period_days)
      : assignment?.track === 'Full-Time'
      ? 30
      : 15

  const resignationDate = getIstDateString()
  const calculatedLwd = addDaysToIsoDate(resignationDate, noticePeriodDays)
  const managerId =
    !managerRes.error && managerRes.data?.[0]?.approver_id
      ? managerRes.data[0].approver_id
      : null

  const { data: inserted, error: insErr } = await sb2
    .from('employee_resignations')
    .insert({
      user_id: ctx.userId,
      employee_name: ctx.name,
      employee_email: ctx.email,
      manager_id: managerId,
      role_title: assignment?.role_title || 'Team Member',
      notice_period_days: noticePeriodDays,
      resignation_date: resignationDate,
      calculated_last_working_day: calculatedLwd,
      reason,
      status: 'pending',
    })
    .select('*')
    .single()

  if (insErr) {
    return NextResponse.json({ error: insErr.message }, { status: 500 })
  }

  return NextResponse.json({ success: true, resignation: inserted })
}

export async function PATCH(request: NextRequest) {
  const ctx = await getCallerContext()
  if (!ctx) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const sb2 = getSupabase2Admin()
  if (!sb2) return NextResponse.json({ error: 'Supabase 2 is not configured.' }, { status: 500 })

  const body = (await request.json()) as {
    id?: string
    action?: 'approve' | 'withdraw' | 'complete_offboarding'
    approved_last_working_day?: string
    notice_mode?: 'standard_notice' | 'mutual_waiver' | 'employer_early_release' | 'employee_shortfall'
    review_note?: string
  }

  if (!body.id || !body.action) {
    return NextResponse.json({ error: 'id and action are required.' }, { status: 400 })
  }

  const { data: row, error: fetchErr } = await sb2
    .from('employee_resignations')
    .select('*')
    .eq('id', body.id)
    .maybeSingle()

  if (fetchErr || !row) {
    return NextResponse.json({ error: 'Resignation record not found.' }, { status: 404 })
  }

  const now = new Date().toISOString()

  if (body.action === 'withdraw') {
    if (row.user_id !== ctx.userId && !ctx.isAdmin) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }
    if (row.status === 'completed') {
      return NextResponse.json({ error: 'Offboarding already completed.' }, { status: 400 })
    }
    await sb2
      .from('employee_resignations')
      .update({ status: 'withdrawn', reviewed_at: now })
      .eq('id', body.id)
    return NextResponse.json({ success: true, status: 'withdrawn' })
  }

  if (row.user_id === ctx.userId && ctx.accessLevel !== 'founder') {
    return NextResponse.json(
      { error: 'You cannot approve or complete your own resignation.' },
      { status: 403 }
    )
  }

  const isAuthorizedManager =
    ctx.isAdmin || row.manager_id === ctx.userId || ctx.directReportIds.has(row.user_id)
  if (!isAuthorizedManager) {
    return NextResponse.json(
      { error: 'Only the Direct Manager, HR Admin, or Founder/Admin can review resignations.' },
      { status: 403 }
    )
  }

  if (body.action === 'approve') {
    const lwd =
      body.approved_last_working_day && /^\d{4}-\d{2}-\d{2}$/.test(body.approved_last_working_day)
        ? body.approved_last_working_day
        : row.calculated_last_working_day
    const modeNote = body.notice_mode ? `[Notice Mode: ${body.notice_mode}] ` : ''
    await sb2
      .from('employee_resignations')
      .update({
        status: 'approved',
        approved_last_working_day: lwd,
        reviewed_by: ctx.userId,
        reviewed_by_name: ctx.name,
        review_note: `${modeNote}${body.review_note?.trim() || ''}`.trim() || null,
        reviewed_at: now,
      })
      .eq('id', body.id)
    return NextResponse.json({ success: true, status: 'approved', approved_last_working_day: lwd })
  }

  if (body.action === 'complete_offboarding') {
    if (!ctx.isAdmin) {
      return NextResponse.json({ error: 'Only Founder, Admin, Director, or HR Admin can complete offboarding.' }, { status: 403 })
    }
    const targetAccess = await resolveTargetUserAccess(row.user_id, row.employee_email)
    const activeCheck = canToggleTargetActive({
      actorLevel: ctx.accessLevel,
      targetCurrentLevel: targetAccess.access.accessLevel,
      isSelf: row.user_id === ctx.userId,
      targetEmail: row.employee_email,
    })
    if (!activeCheck.allowed) {
      return NextResponse.json({ error: activeCheck.reason ?? 'Forbidden.' }, { status: 403 })
    }

    const effectiveLwd =
      (body.approved_last_working_day && /^\d{4}-\d{2}-\d{2}$/.test(body.approved_last_working_day)
        ? body.approved_last_working_day
        : row.approved_last_working_day || row.calculated_last_working_day) || getIstDateString()

    // Determine UP Shops Act §19–20 notice adjustment based on notice_mode
    const savedModeMatch = String(row.review_note || '').match(/\[Notice Mode:\s*([a-z_]+)\]/i)
    const noticeMode =
      body.notice_mode ||
      (savedModeMatch?.[1] as
        | 'standard_notice'
        | 'mutual_waiver'
        | 'employer_early_release'
        | 'employee_shortfall'
        | undefined) ||
      'standard_notice'

    const unservedDays = Math.max(
      0,
      Math.round(
        (Date.parse(`${row.calculated_last_working_day}T00:00:00Z`) -
          Date.parse(`${effectiveLwd}T00:00:00Z`)) /
          86_400_000
      )
    )

    let noticePayInLieuDays = 0
    let noticeShortfallDeductionInr = 0

    if (noticeMode === 'employer_early_release' && unservedDays > 0) {
      noticePayInLieuDays = unservedDays
    } else if (noticeMode === 'employee_shortfall' && unservedDays > 0) {
      const { data: assignRow } = await sb2
        .from('employee_job_assignments')
        .select('monthly_salary, stipend_amount, working_days_per_month')
        .eq('employee_email', row.employee_email)
        .order('updated_at', { ascending: false })
        .limit(1)
        .maybeSingle()
      const sal = Number((assignRow as any)?.monthly_salary ?? (assignRow as any)?.stipend_amount ?? 0)
      const wDays = Number((assignRow as any)?.working_days_per_month ?? 26) || 26
      const dRate = wDays > 0 ? sal / wDays : 0
      noticeShortfallDeductionInr = round2(Math.min(15, unservedDays) * dRate)
    }

    const [{ data: empProf }, { data: mgrProf }] = await Promise.all([
      supabaseAdmin
        .from('user_profiles')
        .select('department_id')
        .eq('id', row.user_id)
        .maybeSingle(),
      row.manager_id
        ? supabaseAdmin
            .from('user_profiles')
            .select('display_name, full_name, email')
            .eq('id', row.manager_id)
            .maybeSingle()
        : Promise.resolve({ data: null }),
    ])
    const deptRes = empProf?.department_id
      ? await supabaseAdmin
          .from('departments')
          .select('name')
          .eq('id', empProf.department_id)
          .maybeSingle()
      : { data: null }

    const { offboarding } = await initiateUnifiedOffboardingPipeline({
      userId: row.user_id,
      employeeName: row.employee_name,
      employeeEmail: row.employee_email,
      departmentName: (deptRes.data as any)?.name ?? null,
      managerId: row.manager_id ?? null,
      managerName: mgrProf
        ? (mgrProf as any).display_name || (mgrProf as any).full_name || (mgrProf as any).email
        : null,
      actorUserId: ctx.userId,
      actorDisplayName: ctx.name,
      separationType: 'resignation',
      lastWorkingDay: effectiveLwd,
      noticePayInLieuDays,
      noticeShortfallDeductionInr,
      includeGratuityIfEligible: true,
      sendGenericOffboardingEmail: true,
    })

    await sb2
      .from('employee_resignations')
      .update({ status: 'completed', reviewed_by: ctx.userId, reviewed_by_name: ctx.name, reviewed_at: now })
      .eq('id', body.id)
    await sb2
      .from('employee_job_assignments')
      .update({ status: 'ended', updated_at: now })
      .eq('employee_email', row.employee_email)
    await supabaseAdmin
      .from('user_profiles')
      .update({ is_active: false })
      .eq('id', row.user_id)
    return NextResponse.json({ success: true, status: 'completed', offboarding })
  }

  return NextResponse.json({ error: 'Unsupported action.' }, { status: 400 })
}
