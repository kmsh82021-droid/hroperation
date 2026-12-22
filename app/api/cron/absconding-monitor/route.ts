export const dynamic = 'force-dynamic'

import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { getSupabase2Admin } from '@/lib/supabase/admin2'
import { getIstDateString } from '@/lib/payroll'
import { isFounderEmail } from '@/lib/rbac'
import {
  addUtcDays,
  computeConsecutiveAbsences,
  expandIsoDateRange,
} from '@/lib/absconding-engine'
import {
  listOpenMisconductCasesMap,
  markEmployeeScnSentInMongo,
  markManagerAlertSentInMongo,
  resolveMisconductCaseInMongo,
  upsertOpenAbscondingCaseInMongo,
} from '@/lib/absconding-mongo'
import {
  sendEmployeeMisconductNoticeEmail,
  sendManagerAbscondingAlertEmail,
} from '@/lib/absconding-emails'
import { listAttendanceDaysForUsers } from '@/lib/attendance-monthly-mongo'

const LOOKBACK_CALENDAR_DAYS = 45

export async function GET(request: Request) {
  const authHeader = request.headers.get('authorization')
  if (authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const todayIst = getIstDateString()
  const lookbackStart = addUtcDays(todayIst, -LOOKBACK_CALENDAR_DAYS)
  const sb2 = getSupabase2Admin()

  const [
    profilesRes,
    deptsRes,
    rolesRes,
    schedulesRes,
    attendanceRes,
    leavesRes,
    wfhRes,
    holidaysRes,
    approversRes,
    resignationsRes,
    openCasesByUser,
  ] = await Promise.all([
    supabaseAdmin
      .from('user_profiles')
      .select('id, full_name, display_name, email, department_id, joining_date, is_active')
      .eq('is_active', true),
    supabaseAdmin.from('departments').select('id, name'),
    supabaseAdmin.from('user_roles').select('user_id, role'),
    supabaseAdmin.from('work_schedules').select('user_id, work_days'),
    listAttendanceDaysForUsers({ startDate: lookbackStart, endDate: todayIst })
      .then((data) => ({ data, error: null as { message?: string } | null }))
      .catch((err) => ({ data: null, error: { message: err instanceof Error ? err.message : String(err) } })),
    (supabaseAdmin as any)
      .from('leave_requests')
      .select('user_id, status, start_date, end_date')
      .in('status', ['pending', 'approved'])
      .gte('end_date', lookbackStart)
      .lte('start_date', todayIst),
    (supabaseAdmin as any)
      .from('wfh_records')
      .select('user_id, wfh_date')
      .gte('wfh_date', lookbackStart)
      .lte('wfh_date', todayIst),
    (supabaseAdmin as any)
      .from('calendar_events')
      .select('user_id, event_date, event_end_date')
      .eq('event_type', 'holiday')
      .gte('event_date', lookbackStart)
      .lte('event_date', todayIst),
    supabaseAdmin
      .from('user_approvers')
      .select('user_id, approver_id, priority')
      .order('priority', { ascending: true }),
    sb2
      ? sb2
          .from('employee_resignations')
          .select('user_id, status')
          .in('status', ['pending', 'approved', 'completed'])
      : Promise.resolve({ data: [] as any[] }),
    listOpenMisconductCasesMap(),
  ])

  if (profilesRes.error || attendanceRes.error) {
    return NextResponse.json(
      {
        error:
          profilesRes.error?.message ||
          attendanceRes.error?.message ||
          'Database query failed during absconding check.',
      },
      { status: 500 }
    )
  }

  const profiles = (profilesRes.data ?? []) as Array<{
    id: string
    full_name: string
    display_name: string | null
    email: string
    department_id: string | null
    joining_date: string | null
    is_active: boolean
  }>

  const profileById = new Map(profiles.map((p) => [p.id, p]))
  const deptNameById = new Map(
    ((deptsRes.data ?? []) as Array<{ id: string; name: string }>).map((d) => [d.id, d.name])
  )

  const exemptExecIds = new Set<string>()
  const fallbackHrAdminIds: string[] = []
  for (const r of (rolesRes.data ?? []) as Array<{ user_id: string; role: string }>) {
    if (r.role === 'director') exemptExecIds.add(r.user_id)
    if (r.role === 'admin' || r.role === 'hr') fallbackHrAdminIds.push(r.user_id)
  }

  // Fallback recipient if a flagged employee has no direct reporting manager assigned
  const fallbackAdminProfile =
    profiles.find((p) => isFounderEmail(p.email)) ||
    profiles.find((p) => fallbackHrAdminIds.includes(p.id)) ||
    null

  const workDaysByUser = new Map<string, string[]>()
  for (const s of (schedulesRes.data ?? []) as Array<{ user_id: string; work_days: string[] | null }>) {
    if (Array.isArray(s.work_days) && s.work_days.length > 0) {
      workDaysByUser.set(s.user_id, s.work_days)
    }
  }

  const attendedByUser = new Map<string, Set<string>>()
  for (const row of (attendanceRes.data ?? []) as Array<{
    user_id: string
    work_date: string
    clock_in: string | null
    status: string
  }>) {
    const markedPresent = Boolean(row.clock_in) || (Boolean(row.status) && row.status !== 'absent')
    if (!markedPresent) continue
    if (!attendedByUser.has(row.user_id)) attendedByUser.set(row.user_id, new Set())
    attendedByUser.get(row.user_id)!.add(row.work_date)
  }

  const leaveByUser = new Map<string, Set<string>>()
  for (const row of (leavesRes.data ?? []) as Array<{
    user_id: string
    status: string
    start_date: string
    end_date: string
  }>) {
    if (!leaveByUser.has(row.user_id)) leaveByUser.set(row.user_id, new Set())
    const set = leaveByUser.get(row.user_id)!
    for (const d of expandIsoDateRange(row.start_date, row.end_date)) {
      set.add(d)
    }
  }

  const wfhByUser = new Map<string, Set<string>>()
  for (const row of (wfhRes.data ?? []) as Array<{ user_id: string; wfh_date: string }>) {
    if (!wfhByUser.has(row.user_id)) wfhByUser.set(row.user_id, new Set())
    wfhByUser.get(row.user_id)!.add(row.wfh_date)
  }

  const holidaysByUser = new Map<string, Set<string>>()
  for (const row of (holidaysRes.data ?? []) as Array<{
    user_id: string | null
    event_date: string
    event_end_date: string | null
  }>) {
    const key = row.user_id || '__global__'
    if (!holidaysByUser.has(key)) holidaysByUser.set(key, new Set())
    const set = holidaysByUser.get(key)!
    for (const d of expandIsoDateRange(row.event_date, row.event_end_date || row.event_date)) {
      set.add(d)
    }
  }
  const globalHolidays = holidaysByUser.get('__global__') ?? new Set<string>()

  const directManagerByUser = new Map<string, string>()
  for (const row of (approversRes.data ?? []) as Array<{
    user_id: string
    approver_id: string
    priority: number
  }>) {
    if (!directManagerByUser.has(row.user_id)) {
      directManagerByUser.set(row.user_id, row.approver_id)
    }
  }

  const resignedUserIds = new Set<string>(
    ((resignationsRes.data ?? []) as Array<{ user_id: string }>).map((r) => r.user_id)
  )

  let flaggedCount = 0
  let employeeScnSent = 0
  let managerAlertsSent = 0
  let autoResolvedCount = 0

  for (const emp of profiles) {
    if (!emp.email || isFounderEmail(emp.email) || exemptExecIds.has(emp.id)) {
      continue
    }

    const existingOpen = openCasesByUser.get(emp.id)
    const empName = emp.display_name || emp.full_name || emp.email

    // Stop condition 1: Employee submitted resignation
    if (resignedUserIds.has(emp.id)) {
      if (existingOpen) {
        await resolveMisconductCaseInMongo({
          caseId: existingOpen.id,
          status: 'resolved_resigned',
          resolutionNote: `Daily alerts stopped on ${todayIst}: employee submitted a resignation. Misconduct record retained on file.`,
        })
        autoResolvedCount++
      }
      continue
    }

    const attendedDates = attendedByUser.get(emp.id) ?? new Set<string>()
    const leaveDates = leaveByUser.get(emp.id) ?? new Set<string>()
    const wfhDates = wfhByUser.get(emp.id) ?? new Set<string>()
    const holidayDates = new Set<string>([
      ...globalHolidays,
      ...(holidaysByUser.get(emp.id) ?? []),
    ])

    const streak = computeConsecutiveAbsences({
      todayIso: todayIst,
      joiningDate: emp.joining_date ? emp.joining_date.slice(0, 10) : null,
      workDays: workDaysByUser.get(emp.id) ?? ['mon', 'tue', 'wed', 'thu', 'fri'],
      attendedDates,
      leaveDates,
      wfhDates,
      holidayDates,
      lookbackCalendarDays: LOOKBACK_CALENDAR_DAYS,
      thresholdDays: 8,
    })

    // Stop conditions 2 & 3: Employee applied for leave OR started marking attendance again
    if (!streak.isFlaggedForAbsconding) {
      if (existingOpen) {
        const appliedLeaveToday = leaveDates.has(todayIst)
        await resolveMisconductCaseInMongo({
          caseId: existingOpen.id,
          status: appliedLeaveToday ? 'resolved_leave' : 'resolved_returned',
          resolutionNote: appliedLeaveToday
            ? `Daily alerts stopped on ${todayIst}: employee applied for leave. Prior unauthorized absence remains logged as misconduct.`
            : `Daily alerts stopped on ${todayIst}: employee resumed marking attendance. Prior unauthorized absence remains logged as misconduct.`,
        })
        autoResolvedCount++
      }
      continue
    }

    // Stop daily manager alerts once manager has already escalated to HR
    if (existingOpen?.status === 'manager_flagged_absconding') {
      continue
    }

    // Day 8+ (missed 7+ consecutive scheduled working days)
    flaggedCount++
    const managerId = directManagerByUser.get(emp.id) ?? fallbackAdminProfile?.id ?? null
    const managerProfile = managerId ? profileById.get(managerId) ?? fallbackAdminProfile : fallbackAdminProfile
    const managerName = managerProfile
      ? managerProfile.display_name || managerProfile.full_name || managerProfile.email
      : null

    const misconductCase = await upsertOpenAbscondingCaseInMongo({
      existingCase: existingOpen,
      userId: emp.id,
      employeeName: empName,
      employeeEmail: emp.email,
      personalEmail: null,
      departmentId: emp.department_id,
      departmentName: emp.department_id ? deptNameById.get(emp.department_id) ?? null : null,
      managerId: managerProfile?.id ?? null,
      managerName,
      managerEmail: managerProfile?.email ?? null,
      consecutiveAbsentDays: streak.consecutiveAbsentDays,
      absentDates: streak.absentDates,
      streakStartDate: streak.streakStartDate,
    })

    // Send initial Misconduct Show-Cause Notice to employee once per case
    if (!misconductCase.employee_scn_sent_at) {
      const empMailRes = await sendEmployeeMisconductNoticeEmail({
        employeeEmail: emp.email,
        personalEmail: misconductCase.personal_email,
        employeeName: empName,
        caseCode: misconductCase.case_code,
        consecutiveAbsentDays: streak.consecutiveAbsentDays,
        absentDates: streak.absentDates,
      })
      if (empMailRes.success) {
        await markEmployeeScnSentInMongo(misconductCase.id)
        employeeScnSent++
      }
    }

    // Send daily reminder to Manager until resolved / absconded / leave / resign / attendance resumed
    if (managerProfile?.email && misconductCase.last_manager_alert_date !== todayIst) {
      const mgrMailRes = await sendManagerAbscondingAlertEmail({
        managerEmail: managerProfile.email,
        managerName: managerName || 'Manager',
        employeeName: empName,
        employeeEmail: emp.email,
        departmentName: misconductCase.department_name,
        caseCode: misconductCase.case_code,
        consecutiveAbsentDays: streak.consecutiveAbsentDays,
        absentDates: streak.absentDates,
        alertNumber: misconductCase.manager_alert_count + 1,
      })
      if (mgrMailRes.success) {
        await markManagerAlertSentInMongo(misconductCase.id, todayIst)
        managerAlertsSent++
      }
    }
  }

  return NextResponse.json({
    success: true,
    date: todayIst,
    flaggedCount,
    employeeScnSent,
    managerAlertsSent,
    autoResolvedCount,
  })
}
