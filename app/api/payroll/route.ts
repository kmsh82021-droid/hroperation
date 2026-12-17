import { NextResponse, type NextRequest } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { getSupabase2Admin } from '@/lib/supabase/admin2'
import {
  computeMonthlyPayroll,
  deriveWeeklyOffDays,
  getIstDateString,
  type AttendanceRecordInput,
  type LeaveRequestInput,
  type WfhRecordInput,
} from '@/lib/payroll'
import { syncJobAssignmentToSupabase1 } from '@/lib/sync-job-assignment'
import {
  getServerAccessContext,
  listAllStaffAccessMap,
  resolveTargetUserAccess,
} from '@/lib/rbac-server'
import { canViewTargetCompensation } from '@/lib/rbac'
import { getUserLeaveBalancesForYear } from '@/lib/leave-balance-server'
import { fetchBankHolidays } from '@/lib/helpers'

export const dynamic = 'force-dynamic'

function isMissingTableError(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false
  return (
    err.code === 'PGRST205' ||
    err.code === '42P01' ||
    String(err.message || '').includes('schema cache') ||
    String(err.message || '').includes('does not exist')
  )
}

function parseMonthParam(monthParam: string | null, istToday: string) {
  const [fallbackYear, fallbackMonth] = istToday.split('-').map(Number)
  let year = fallbackYear
  let month = fallbackMonth

  if (monthParam && /^\d{4}-\d{2}$/.test(monthParam.trim())) {
    const [yStr, mStr] = monthParam.trim().split('-')
    const y = Number(yStr)
    const m = Number(mStr)
    if (y >= 2020 && y <= 2100 && m >= 1 && m <= 12) {
      year = y
      month = m
    }
  }

  const monthStr = `${year}-${String(month).padStart(2, '0')}`
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate()
  return {
    year,
    month,
    monthStr,
    monthStart: `${monthStr}-01`,
    monthEnd: `${monthStr}-${String(lastDay).padStart(2, '0')}`,
  }
}

function maskPayrollSummary(summary: any) {
  return {
    ...summary,
    monthlySalary: 0,
    dailyPayRate: 0,
    earnedAmount: 0,
    projectedFullMonthAmount: 0,
    deductionAmount: 0,
    compensationMasked: true,
  }
}

function maskPayrollDays(days: any[]) {
  return days.map(d => ({
    ...d,
    dayPayGrade: 0,
    earnedPay: 0,
  }))
}

export async function GET(request: NextRequest) {
  const caller = await getServerAccessContext()
  if (!caller) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const sb2 = getSupabase2Admin()
  if (!sb2) {
    return NextResponse.json({ error: 'Supabase 2 is not configured.' }, { status: 500 })
  }

  const now = new Date()
  const todayStr = getIstDateString(now)
  const nowIso = now.toISOString()

  const { searchParams } = new URL(request.url)
  const { year, month, monthStr, monthStart, monthEnd } = parseMonthParam(searchParams.get('month'), todayStr)
  const requestedUserId = searchParams.get('userId')?.trim() || null
  const mode = searchParams.get('mode')?.trim() || 'self'

  const { data: myApproverRows } = await supabaseAdmin
    .from('user_approvers')
    .select('user_id')
    .eq('approver_id', caller.userId)

  const directReportIds = new Set((myApproverRows || []).map((r: { user_id: string }) => r.user_id))
  const isOrgWideTeamViewer = ['founder', 'admin', 'director', 'accounts', 'hr_admin'].includes(
    caller.access.accessLevel
  )
  const isFullAdmin = ['founder', 'admin', 'director', 'accounts'].includes(caller.access.accessLevel)
  const isManager = caller.access.accessLevel === 'manager' || directReportIds.size > 0
  const canViewTeam = isOrgWideTeamViewer || isManager

  // ── TEAM SUMMARY MODE ──
  if (mode === 'team') {
    if (!canViewTeam) {
      return NextResponse.json(
        { error: 'Restricted to Founder, Admin, Director, Accounts, HR Admin & Managers.' },
        { status: 403 }
      )
    }

    const scopedIds = isOrgWideTeamViewer ? null : Array.from(new Set([caller.userId, ...directReportIds]))

    let profilesQuery = supabaseAdmin
      .from('user_profiles')
      .select('id, email, full_name, display_name, designation, is_active')
      .eq('is_active', true)
      .order('full_name')
    if (scopedIds) profilesQuery = profilesQuery.in('id', scopedIds)

    let attQuery = supabaseAdmin
      .from('attendance')
      .select('user_id, work_date, clock_in, clock_out, break_start, break_end, total_hours, status, notes')
      .gte('work_date', monthStart)
      .lte('work_date', monthEnd)
    if (scopedIds) attQuery = attQuery.in('user_id', scopedIds)

    let leavesQuery = supabaseAdmin
      .from('leave_requests')
      .select('id, user_id, start_date, end_date, leave_type, day_type, days_count, status')
      .lte('start_date', monthEnd)
      .gte('end_date', monthStart)
    if (scopedIds) leavesQuery = leavesQuery.in('user_id', scopedIds)

    let wfhQuery = supabaseAdmin
      .from('wfh_records')
      .select('user_id, wfh_date, wfh_type')
      .gte('wfh_date', monthStart)
      .lte('wfh_date', monthEnd)
    if (scopedIds) wfhQuery = wfhQuery.in('user_id', scopedIds)

    const [profilesRes, assignmentsRes, attRes, leavesRes, wfhRes, staffAccess] = await Promise.all([
      profilesQuery,
      sb2.from('employee_job_assignments').select('*').eq('status', 'active'),
      attQuery,
      leavesQuery,
      wfhQuery,
      listAllStaffAccessMap(),
    ])

    if (assignmentsRes.error && isMissingTableError(assignmentsRes.error)) {
      return NextResponse.json({
        needsMigration: true,
        error: 'employee_job_assignments table not created yet in Supabase 2.',
        month: monthStr,
        team: [],
      })
    }

    const assignmentsByUserId = new Map<string, any>()
    const assignmentsByEmail = new Map<string, any>()
    for (const a of assignmentsRes.data || []) {
      if (a.user_id) assignmentsByUserId.set(a.user_id, a)
      if (a.employee_email) assignmentsByEmail.set(String(a.employee_email).toLowerCase(), a)
    }

    const attByUser = new Map<string, AttendanceRecordInput[]>()
    for (const r of attRes.data || []) {
      const list = attByUser.get(r.user_id) ?? []
      list.push(r)
      attByUser.set(r.user_id, list)
    }

    const leavesByUser = new Map<string, LeaveRequestInput[]>()
    for (const l of leavesRes.data || []) {
      const list = leavesByUser.get(l.user_id) ?? []
      list.push(l)
      leavesByUser.set(l.user_id, list)
    }

    const wfhByUser = new Map<string, WfhRecordInput[]>()
    for (const w of wfhRes.data || []) {
      const list = wfhByUser.get(w.user_id) ?? []
      list.push(w)
      wfhByUser.set(w.user_id, list)
    }

    const profiles = (profilesRes.data || []).filter((p: any) => {
      if (isOrgWideTeamViewer) return true
      return p.id === caller.userId || directReportIds.has(p.id)
    })

    const publicHolidays = await fetchBankHolidays()

    const team = profiles.map((p: any) => {
      const emailKey = (p.email || '').trim().toLowerCase()
      const assignment = assignmentsByUserId.get(p.id) ?? assignmentsByEmail.get(emailKey) ?? null
      const targetAccess =
        staffAccess.accessByUserId.get(p.id) ??
        (emailKey ? staffAccess.accessByEmail.get(emailKey) : undefined)
      const targetLevel = targetAccess?.accessLevel ?? 'employee'
      const showComp = canViewTargetCompensation({
        actor: caller.access,
        targetLevel,
        isSelf: p.id === caller.userId,
      })

      const monthlySalary = showComp ? Number(assignment?.monthly_salary) || 0 : 0
      const dailyTargetHours = Number(assignment?.daily_target_hours) || 9
      const workingDaysPerMonth = Number(assignment?.working_days_per_month) || 26

      const payroll = computeMonthlyPayroll({
        year,
        month,
        today: todayStr,
        nowIso,
        monthlySalary,
        dailyTargetHours,
        workingDaysPerMonth,
        weeklyOffDays: deriveWeeklyOffDays(workingDaysPerMonth, assignment?.work_timings),
        joinedDate: assignment?.joined_date ?? null,
        attendanceRecords: attByUser.get(p.id) ?? [],
        leaveRequests: leavesByUser.get(p.id) ?? [],
        wfhRecords: wfhByUser.get(p.id) ?? [],
        publicHolidays,
      })

      return {
        userId: p.id,
        name: p.display_name || p.full_name || p.email?.split('@')[0] || 'Employee',
        email: p.email || '',
        roleTitle: assignment?.role_title || p.designation || null,
        track: assignment?.track || null,
        department: assignment?.department || null,
        hasAssignment: Boolean(assignment),
        leavesPerMonth: assignment?.leaves_per_month ?? null,
        leavesPerYear: assignment?.leaves_per_year ?? null,
        leavesTotal: assignment?.leaves_total ?? null,
        compensationMasked: !showComp,
        summary: showComp ? payroll.summary : maskPayrollSummary(payroll.summary),
      }
    })

    return NextResponse.json({
      month: monthStr,
      canViewTeam,
      isFullAdmin,
      team,
    })
  }

  // ── SINGLE EMPLOYEE MODE ──
  const targetUserId = requestedUserId || caller.userId
  const isSelf = targetUserId === caller.userId
  if (!isSelf && !isOrgWideTeamViewer && !directReportIds.has(targetUserId)) {
    return NextResponse.json(
      { error: 'You do not have permission to view this employee payroll.' },
      { status: 403 }
    )
  }

  const { data: targetProfile } = await supabaseAdmin
    .from('user_profiles')
    .select('id, email, full_name, display_name, designation')
    .eq('id', targetUserId)
    .maybeSingle()

  const targetEmail = (
    targetProfile?.email || (isSelf ? caller.email : '') || ''
  )
    .trim()
    .toLowerCase()

  const targetResolved = isSelf
    ? { access: caller.access }
    : await resolveTargetUserAccess(targetUserId, targetEmail)
  const showComp = canViewTargetCompensation({
    actor: caller.access,
    targetLevel: targetResolved.access.accessLevel,
    isSelf,
  })

  let assignment: any = null
  const byIdRes = await sb2
    .from('employee_job_assignments')
    .select('*')
    .eq('user_id', targetUserId)
    .eq('status', 'active')
    .maybeSingle()

  if (byIdRes.error && isMissingTableError(byIdRes.error)) {
    return NextResponse.json({
      needsMigration: true,
      error: 'employee_job_assignments table not created yet in Supabase 2.',
      month: monthStr,
      canViewTeam,
      assignment: null,
      summary: null,
      days: [],
    })
  }

  assignment = byIdRes.data ?? null

  if (!assignment && targetEmail) {
    const byEmailRes = await sb2
      .from('employee_job_assignments')
      .select('*')
      .eq('employee_email', targetEmail)
      .eq('status', 'active')
      .maybeSingle()

    if (byEmailRes.data) {
      assignment = byEmailRes.data
      if (!assignment.user_id) {
        await sb2
          .from('employee_job_assignments')
          .update({ user_id: targetUserId, updated_at: nowIso })
          .eq('id', assignment.id)
        assignment.user_id = targetUserId
        await syncJobAssignmentToSupabase1(targetUserId, {
          role_title: assignment.role_title,
          leaves_per_year: assignment.leaves_per_year,
          leaves_total: assignment.leaves_total,
          leaves_per_month: assignment.leaves_per_month,
        })
      }
    }
  }

  const yearStart = `${year}-01-01`
  const yearEnd = `${year}-12-31`

  const [attRes, leavesRes, yearLeavesRes, wfhRes, balancesRes] = await Promise.all([
    supabaseAdmin
      .from('attendance')
      .select('work_date, clock_in, clock_out, break_start, break_end, total_hours, status, notes')
      .eq('user_id', targetUserId)
      .gte('work_date', monthStart)
      .lte('work_date', monthEnd)
      .order('work_date', { ascending: true }),
    supabaseAdmin
      .from('leave_requests')
      .select('id, start_date, end_date, leave_type, day_type, days_count, status')
      .eq('user_id', targetUserId)
      .lte('start_date', monthEnd)
      .gte('end_date', monthStart),
    supabaseAdmin
      .from('leave_requests')
      .select('days_count, leave_type, status')
      .eq('user_id', targetUserId)
      .eq('status', 'approved')
      .gte('start_date', yearStart)
      .lte('start_date', yearEnd),
    supabaseAdmin
      .from('wfh_records')
      .select('wfh_date, wfh_type')
      .eq('user_id', targetUserId)
      .gte('wfh_date', monthStart)
      .lte('wfh_date', monthEnd),
    getUserLeaveBalancesForYear(targetUserId, year),
  ])

  const monthlySalary = showComp ? Number(assignment?.monthly_salary) || 0 : 0
  const dailyTargetHours = Number(assignment?.daily_target_hours) || 9
  const workingDaysPerMonth = Number(assignment?.working_days_per_month) || 26

  const publicHolidays = await fetchBankHolidays()

  const payroll = computeMonthlyPayroll({
    year,
    month,
    today: todayStr,
    nowIso,
    monthlySalary,
    dailyTargetHours,
    workingDaysPerMonth,
    weeklyOffDays: deriveWeeklyOffDays(workingDaysPerMonth, assignment?.work_timings),
    joinedDate: assignment?.joined_date ?? null,
    attendanceRecords: (attRes.data || []) as AttendanceRecordInput[],
    leaveRequests: (leavesRes.data || []) as LeaveRequestInput[],
    wfhRecords: (wfhRes.data || []) as WfhRecordInput[],
    publicHolidays,
  })

  const approvedPaidLeaveUsedThisYear = (yearLeavesRes.data || [])
    .filter((l: any) => String(l.leave_type).toLowerCase() !== 'unpaid')
    .reduce((sum: number, l: any) => sum + (Number(l.days_count) || 0), 0)

  const safeAssignment = assignment
    ? showComp
      ? assignment
      : {
          ...assignment,
          monthly_salary: null,
          compensation_label: 'Restricted (Hours & Leave Terms Only)',
        }
    : null

  return NextResponse.json({
    month: monthStr,
    canViewTeam,
    isFullAdmin,
    compensationMasked: !showComp,
    employee: {
      userId: targetUserId,
      name:
        targetProfile?.display_name ||
        targetProfile?.full_name ||
        targetEmail.split('@')[0] ||
        'Employee',
      email: targetEmail,
      jobTitle: assignment?.role_title || (targetProfile as any)?.designation || null,
    },
    assignment: safeAssignment,
    leaveBalances: balancesRes.balances,
    approvedPaidLeaveUsedThisYear,
    summary: showComp ? payroll.summary : maskPayrollSummary(payroll.summary),
    days: showComp ? payroll.days : maskPayrollDays(payroll.days),
  })
}
