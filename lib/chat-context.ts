import { supabaseAdmin } from '@/lib/supabase/admin'
import { getWorkSchedule } from '@/lib/actions/schedule'

export async function getChatContext(userId: string): Promise<string> {
  const today = new Date().toISOString().split('T')[0]
  const weekStart = new Date()
  weekStart.setDate(weekStart.getDate() - weekStart.getDay() + 1)
  const weekStartStr = weekStart.toISOString().split('T')[0]
  const weekEnd = new Date(weekStart)
  weekEnd.setDate(weekEnd.getDate() + 6)
  const weekEndStr = weekEnd.toISOString().split('T')[0]
  const nextWeekStart = new Date(weekStart)
  nextWeekStart.setDate(nextWeekStart.getDate() + 7)
  const nextWeekStartStr = nextWeekStart.toISOString().split('T')[0]
  const nextWeekEnd = new Date(nextWeekStart)
  nextWeekEnd.setDate(nextWeekEnd.getDate() + 6)
  const nextWeekEndStr = nextWeekEnd.toISOString().split('T')[0]

  const currentYear = new Date().getFullYear()
  const [
    { data: profile },
    { data: attendance },
    { data: weekAttendance },
    { data: leaveBalances },
    { data: pendingLeave },
    schedule,
    { data: dept },
    { data: approvers },
    { data: lastYearAnnual },
    { data: allAttendance },
    { data: allWfh },
    { data: allLeaveToday },
    { data: allStaff },
    { data: teamLeaveThisWeek },
    { data: teamLeaveNextWeek },
  ] = await Promise.all([
    supabaseAdmin
      .from('user_profiles')
      .select('full_name, display_name, email, designation, department_id, joining_date, created_at, phone')
      .eq('id', userId)
      .maybeSingle(),
    supabaseAdmin
      .from('attendance')
      .select('clock_in, clock_out, work_date, status')
      .eq('user_id', userId)
      .eq('work_date', today)
      .maybeSingle(),
    supabaseAdmin
      .from('attendance')
      .select('clock_in, clock_out, work_date')
      .eq('user_id', userId)
      .gte('work_date', weekStartStr)
      .lte('work_date', today)
      .order('work_date'),
    supabaseAdmin
      .from('leave_balances')
      .select('leave_type, total, used')
      .eq('user_id', userId)
      .eq('year', currentYear),
    (supabaseAdmin as any)
      .from('leave_requests')
      .select('leave_type, start_date, end_date, status, days_count')
      .eq('user_id', userId)
      .in('status', ['pending', 'approved'])
      .gte('end_date', today)
      .order('start_date')
      .limit(5),
    getWorkSchedule(userId),
    supabaseAdmin.from('departments').select('id, name'),
    (supabaseAdmin as any)
      .from('user_approvers')
      .select('priority, approver:user_profiles!user_approvers_approver_id_fkey(full_name)')
      .eq('user_id', userId)
      .order('priority'),
    supabaseAdmin
      .from('leave_balances')
      .select('total, used')
      .eq('user_id', userId)
      .eq('leave_type', 'annual')
      .eq('year', currentYear - 1)
      .maybeSingle(),
    supabaseAdmin.from('attendance').select('user_id, clock_in, clock_out, status').eq('work_date', today),
    (supabaseAdmin as any).from('wfh_records').select('user_id').eq('wfh_date', today),
    (supabaseAdmin as any)
      .from('leave_requests')
      .select('user_id')
      .eq('status', 'approved')
      .lte('start_date', today)
      .gte('end_date', today),
    supabaseAdmin.from('user_profiles').select('id, full_name, display_name').eq('is_active', true),
    (supabaseAdmin as any)
      .from('leave_requests')
      .select('user_id, leave_type, start_date, end_date, days_count')
      .eq('status', 'approved')
      .lte('start_date', weekEndStr)
      .gte('end_date', weekStartStr),
    (supabaseAdmin as any)
      .from('leave_requests')
      .select('user_id, leave_type, start_date, end_date, days_count')
      .eq('status', 'approved')
      .lte('start_date', nextWeekEndStr)
      .gte('end_date', nextWeekStartStr),
  ])

  const name = (profile as any)?.display_name || (profile as any)?.full_name || 'User'
  const firstName = name.split(' ')[0]
  const deptName = (dept ?? []).find((d: any) => d.id === (profile as any)?.department_id)?.name ?? 'Not set'
  const joinedAt = (profile as any)?.joining_date ?? (profile as any)?.created_at?.split('T')[0] ?? 'Unknown'

  let attendanceToday = 'Not clocked in'
  if (attendance) {
    const a = attendance as any
    const fmtTime = (ts: string) =>
      new Date(ts).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' })
    if (a.clock_in && !a.clock_out) attendanceToday = `Clocked in at ${fmtTime(a.clock_in)}`
    else if (a.clock_in && a.clock_out) attendanceToday = `Clocked in ${fmtTime(a.clock_in)} — out ${fmtTime(a.clock_out)}`
    else if (a.status === 'late') attendanceToday = 'Running late (logged)'
  }

  let weekHours = 0
  const weekDetails: string[] = []
  for (const row of (weekAttendance ?? []) as any[]) {
    if (row.clock_in && row.clock_out) {
      const hrs = (new Date(row.clock_out).getTime() - new Date(row.clock_in).getTime()) / 3600000
      weekHours += hrs
      const day = new Date(row.work_date + 'T12:00:00').toLocaleDateString('en-GB', { weekday: 'short' })
      weekDetails.push(`${day}: ${hrs.toFixed(1)}h`)
    }
  }

  const maxCarry = 5
  let annualCarry = 0
  if (lastYearAnnual) {
    const rem = Math.max(0, Number((lastYearAnnual as any).total) - Number((lastYearAnnual as any).used))
    annualCarry = Math.min(rem, maxCarry)
  }

  const leaveLines = (leaveBalances ?? []).map((lb: any) => {
    const cf = lb.leave_type === 'annual' ? annualCarry : 0
    const effectiveTotal = Number(lb.total) + cf
    const remaining = Math.max(0, effectiveTotal - Number(lb.used ?? 0))
    return `${lb.leave_type}: ${remaining} days remaining (${lb.used ?? 0} used, ${effectiveTotal} total${cf > 0 ? `, ${cf} carried forward` : ''})`
  })

  const leaveLines2 = (pendingLeave ?? []).map((lr: any) => {
    return `${lr.leave_type} leave: ${lr.start_date} to ${lr.end_date} (${lr.status}, ${lr.days_count} days)`
  })

  const workDays = schedule.work_days ?? ['mon', 'tue', 'wed', 'thu', 'fri', 'sat']
  const dailyHours = schedule.daily_hours ?? 9
  const weeklyTarget = workDays.length * dailyHours

  const approverNames = (approvers ?? [])
    .map((a: any) => `${a.priority}. ${a.approver?.full_name ?? 'Unknown'}`)
    .join(', ')

  const staffMap = new Map<string, string>()
  for (const s of (allStaff ?? []) as any[]) {
    staffMap.set(s.id, s.display_name || s.full_name || 'Unknown')
  }
  const staffName = (uid: string) => staffMap.get(uid) ?? 'Unknown'

  const thisWeekLeaveLines = (teamLeaveThisWeek ?? [])
    .filter((lr: any) => lr.user_id !== userId)
    .map((lr: any) => `${staffName(lr.user_id)}: ${lr.leave_type} leave (${lr.start_date} to ${lr.end_date})`)

  const nextWeekLeaveLines = (teamLeaveNextWeek ?? [])
    .filter((lr: any) => lr.user_id !== userId)
    .map((lr: any) => `${staffName(lr.user_id)}: ${lr.leave_type} leave (${lr.start_date} to ${lr.end_date})`)

  const officeTodayLines = (() => {
    const clockedInIds = new Set<string>()
    const clockedOutIds = new Set<string>()
    const lateIds = new Set<string>()
    for (const a of (allAttendance ?? []) as any[]) {
      if (a.status === 'late' && !a.clock_in) lateIds.add(a.user_id)
      else if (a.clock_in && !a.clock_out) clockedInIds.add(a.user_id)
      else if (a.clock_in && a.clock_out) clockedOutIds.add(a.user_id)
    }
    const wfhIds = new Set<string>((allWfh ?? []).map((w: any) => w.user_id))
    const leaveIds = new Set<string>((allLeaveToday ?? []).map((l: any) => l.user_id))
    const lines: string[] = []
    for (const [id, sName] of staffMap) {
      if (clockedInIds.has(id)) lines.push(`${sName}: In Office`)
      else if (clockedOutIds.has(id)) lines.push(`${sName}: Left Office`)
      else if (wfhIds.has(id)) lines.push(`${sName}: Working from Home`)
      else if (leaveIds.has(id)) lines.push(`${sName}: On Leave`)
      else if (lateIds.has(id)) lines.push(`${sName}: Running Late`)
    }
    return lines
  })()

  return `
CURRENT DATE/TIME: ${new Date().toLocaleString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' })}

USER PROFILE:
- Name: ${name} (first name: ${firstName})
- Email: ${(profile as any)?.email ?? 'Unknown'}
- Designation: ${(profile as any)?.designation ?? 'Not set'}
- Department: ${deptName}
- Phone: ${(profile as any)?.phone ?? 'Not set'}
- Joined: ${joinedAt}

TODAY'S ATTENDANCE:
${attendanceToday}

THIS WEEK'S ATTENDANCE:
${weekDetails.length > 0 ? weekDetails.join('\n') : 'No attendance records this week'}
Total this week: ${weekHours.toFixed(1)} hours
Weekly target: ${weeklyTarget.toFixed(1)} hours
Overtime/deficit: ${weekHours >= weeklyTarget ? `+${(weekHours - weeklyTarget).toFixed(1)}h ahead` : `-${(weeklyTarget - weekHours).toFixed(1)}h behind`}

LEAVE BALANCES:
${leaveLines.length > 0 ? leaveLines.join('\n') : 'No leave balances found'}

UPCOMING/PENDING LEAVE:
${leaveLines2.length > 0 ? leaveLines2.join('\n') : 'No upcoming or pending leave'}

WORK SCHEDULE:
- Working days: ${workDays.join(', ')}
- Daily hours: ${dailyHours}h
- Weekly target: ${weeklyTarget.toFixed(1)}h

LEAVE APPROVERS:
${approverNames || 'No approvers set'}

TEAM LEAVE THIS WEEK (${weekStartStr} to ${weekEndStr}):
${thisWeekLeaveLines.length > 0 ? thisWeekLeaveLines.join('\n') : 'No colleagues on leave this week'}

TEAM LEAVE NEXT WEEK (${nextWeekStartStr} to ${nextWeekEndStr}):
${nextWeekLeaveLines.length > 0 ? nextWeekLeaveLines.join('\n') : 'No colleagues on leave next week'}

OFFICE TODAY (who's in/out — only share status, NOT clock times):
${officeTodayLines.length > 0 ? officeTodayLines.join('\n') : 'No data yet'}
`.trim()
}
