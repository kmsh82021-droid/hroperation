// ============================================================
// Attendance-Gated Efficiency & Daily Task Governance Engine
// Pure isomorphic TypeScript — 100% unit-testable (zero DB imports).
//
// Core Invariants:
// 1. Attendance Prerequisite: A day is ONLY eligible for efficiency calculation
//    if the employee BOTH clocked in AND clocked out (`clock_in && clock_out`).
//    Absent days, leave days, or missing clock-in/clock-out produce NO efficiency.
// 2. Hierarchy Scope for Daily Self-Tasks:
//    - Applies ONLY to `L2 -> L1 -> IC (leaf node)` (`hierarchyLevel <= 2`) who
//      are NOT executive/HR leadership (`founder`, `admin`, `director`, `hr_admin`, `hr_executive`).
//    - `L3+`, Founder, Portal Admin, Director, HR Admin/HRBP are EXEMPT from daily
//      subtasks; their efficiency comes 100% from Assigned Tasks (`employee_tasks`).
// 3. Duration-Aware Assigned Task Weighting:
//    - Each assigned task (`weight` 1..10, `start_date..due_date`) contributes its
//      weight across every PRESENT day (`clock_in && clock_out`) inside its active
//      date span (minimum 1 day on due_date if attended). Thus a month-long task
//      naturally carries ~25x the cumulative impact of a 1-day minor task.
// 4. Verified Daily Subtasks Score (for IC / L1 / L2):
//    - On present days, manager marks each self-declared daily task `completion_verified: true | false`.
//    - Subtask score = `(approvedCompletedCount / totalSelfAssignedCount) * 100`.
//    - Blended efficiency for IC/L1/L2 (when both exist): 60% Assigned Tasks + 40% Verified Daily Tasks.
// ============================================================

const DAY_CODES = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const
const FULL_DAY_NAMES = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const

function addUtcDays(isoDate: string, deltaDays: number): string {
  const [y, m, d] = isoDate.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays))
  return dt.toISOString().slice(0, 10)
}

function getWeekdayIndex(isoDate: string): number {
  const [y, m, d] = isoDate.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d))
  return dt.getUTCDay()
}

function getWeekdayCode(isoDate: string): string {
  return DAY_CODES[getWeekdayIndex(isoDate)]
}

export function formatNextWorkDayLabel(
  targetIsoDate: string,
  fromIsoDate?: string
): {
  weekdayName: string
  isWeekendSkip: boolean
  heading: string
  shortBadge: string
  gatePhrase: string
} {
  if (!targetIsoDate || !/^\d{4}-\d{2}-\d{2}$/.test(targetIsoDate)) {
    return {
      weekdayName: 'Next Working Day',
      isWeekendSkip: false,
      heading: "Tomorrow's Daily Plan",
      shortBadge: 'Tomorrow Plan',
      gatePhrase: 'tomorrow',
    }
  }

  const weekdayName = FULL_DAY_NAMES[getWeekdayIndex(targetIsoDate)] || 'Next Working Day'
  let diffDays = 1
  if (fromIsoDate && /^\d{4}-\d{2}-\d{2}$/.test(fromIsoDate)) {
    const [fy, fm, fd] = fromIsoDate.split('-').map(Number)
    const [ty, tm, td] = targetIsoDate.split('-').map(Number)
    diffDays = Math.round(
      (Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) / 86_400_000
    )
  } else if (weekdayName === 'Monday') {
    diffDays = 2
  }

  const isWeekendSkip = diffDays >= 2
  if (isWeekendSkip) {
    return {
      weekdayName,
      isWeekendSkip: true,
      heading: `Task for ${weekdayName} Approval`,
      shortBadge: `${weekdayName} Plan`,
      gatePhrase: `${weekdayName} approval`,
    }
  }

  return {
    weekdayName,
    isWeekendSkip: false,
    heading: "Tomorrow's Daily Plan",
    shortBadge: 'Tomorrow Plan',
    gatePhrase: 'tomorrow',
  }
}

export interface EfficiencyAttendanceRow {
  work_date: string
  clock_in: string | null
  clock_out: string | null
}

export interface EfficiencyAssignedTaskRow {
  id: string
  start_date: string
  due_date: string
  weight?: number | null
  status: string // 'assigned' | 'in_progress' | 'submitted' | 'completed'
}

export interface EfficiencyDailySubTaskRow {
  id: string
  target_date: string // YYYY-MM-DD
  plan_approval_status: 'pending' | 'approved' | 'rejected'
  completion_verified: boolean | null
}

export function isSubjectToDailyTaskRules(params: {
  hierarchyLevel: number
  accessLevel: string
  isFounder?: boolean
}): boolean {
  if (params.isFounder) return false
  if (params.hierarchyLevel >= 3) return false
  if (
    ['founder', 'admin', 'director', 'hr_admin', 'hr_executive'].includes(
      params.accessLevel
    )
  ) {
    return false
  }
  return params.hierarchyLevel <= 2
}

export function getNextScheduledWorkDate(
  fromIsoDate: string,
  workDays?: string[] | null
): string {
  const normalized = (workDays && workDays.length > 0
    ? workDays
    : ['mon', 'tue', 'wed', 'thu', 'fri', 'sat']
  )
    .map((d) => d.trim().toLowerCase().slice(0, 3))
    .filter((d) => d !== 'sun' && DAY_CODES.includes(d as (typeof DAY_CODES)[number]))

  const active = new Set(
    normalized.length > 0 ? normalized : ['mon', 'tue', 'wed', 'thu', 'fri', 'sat']
  )
  let cursor = addUtcDays(fromIsoDate, 1)
  for (let i = 0; i < 14; i++) {
    if (active.has(getWeekdayCode(cursor))) return cursor
    cursor = addUtcDays(cursor, 1)
  }
  return addUtcDays(fromIsoDate, 1)
}

export function getCompletedAttendanceDates(
  rows: EfficiencyAttendanceRow[]
): Set<string> {
  const set = new Set<string>()
  for (const r of rows) {
    if (r.work_date && r.clock_in && r.clock_out) {
      set.add(r.work_date)
    }
  }
  return set
}

export interface UserEfficiencyResult {
  presentDaysCount: number
  hasAttendanceToCalculate: boolean
  assignedTaskPointsPossible: number
  assignedTaskPointsEarned: number
  assignedTaskEfficiency: number | null
  dailyTasksTotalOnPresentDays: number
  dailyTasksApprovedCompleted: number
  dailyTaskEfficiency: number | null
  overallEfficiency: number | null
}

export function computeUserEfficiency(params: {
  hierarchyLevel: number
  accessLevel: string
  isFounder?: boolean
  attendanceRows: EfficiencyAttendanceRow[]
  assignedTasks: EfficiencyAssignedTaskRow[]
  dailySubTasks: EfficiencyDailySubTaskRow[]
}): UserEfficiencyResult {
  const presentDates = getCompletedAttendanceDates(params.attendanceRows)

  // Rule 1: Without at least 1 completed attendance day (clock_in AND clock_out),
  // efficiency MUST NOT begin to be calculated.
  if (presentDates.size === 0) {
    return {
      presentDaysCount: 0,
      hasAttendanceToCalculate: false,
      assignedTaskPointsPossible: 0,
      assignedTaskPointsEarned: 0,
      assignedTaskEfficiency: null,
      dailyTasksTotalOnPresentDays: 0,
      dailyTasksApprovedCompleted: 0,
      dailyTaskEfficiency: null,
      overallEfficiency: null,
    }
  }

  // Rule 2: Duration-aware Assigned Task points strictly across PRESENT days
  let possiblePoints = 0
  let earnedPoints = 0

  for (const t of params.assignedTasks) {
    const rawW = Number(t.weight)
    const w = Number.isFinite(rawW) && rawW >= 1 && rawW <= 10 ? rawW : 5
    const start = t.start_date || t.due_date
    const end = t.due_date >= start ? t.due_date : start

    let activePresentDays = 0
    for (const d of presentDates) {
      if (d >= start && d <= end) {
        activePresentDays++
      }
    }
    if (activePresentDays === 0) continue

    const taskContribution = w * activePresentDays
    possiblePoints += taskContribution
    if (t.status === 'completed') {
      earnedPoints += taskContribution
    }
  }

  const assignedEff =
    possiblePoints > 0
      ? Math.round((earnedPoints / possiblePoints) * 1000) / 10
      : null

  const useDailySubTasks = isSubjectToDailyTaskRules({
    hierarchyLevel: params.hierarchyLevel,
    accessLevel: params.accessLevel,
    isFounder: params.isFounder,
  })

  let dailyTotal = 0
  let dailyApproved = 0

  if (useDailySubTasks) {
    for (const st of params.dailySubTasks) {
      if (!presentDates.has(st.target_date)) continue
      if (st.plan_approval_status === 'rejected') continue
      dailyTotal++
      if (st.completion_verified === true) {
        dailyApproved++
      }
    }
  }

  const dailyEff =
    useDailySubTasks && dailyTotal > 0
      ? Math.round((dailyApproved / dailyTotal) * 1000) / 10
      : null

  let overall: number | null = null
  if (useDailySubTasks) {
    if (assignedEff !== null && dailyEff !== null) {
      overall = Math.round((assignedEff * 0.6 + dailyEff * 0.4) * 10) / 10
    } else if (assignedEff !== null) {
      overall = assignedEff
    } else if (dailyEff !== null) {
      overall = dailyEff
    }
  } else {
    overall = assignedEff
  }

  return {
    presentDaysCount: presentDates.size,
    hasAttendanceToCalculate: true,
    assignedTaskPointsPossible: possiblePoints,
    assignedTaskPointsEarned: earnedPoints,
    assignedTaskEfficiency: assignedEff,
    dailyTasksTotalOnPresentDays: dailyTotal,
    dailyTasksApprovedCompleted: dailyApproved,
    dailyTaskEfficiency: dailyEff,
    overallEfficiency: overall,
  }
}

export const MIN_TOMORROW_APPROVED_TASKS =
  typeof process !== 'undefined' && Number(process.env?.HR_MIN_TOMORROW_APPROVED_TASKS) > 0
    ? Math.round(Number(process.env.HR_MIN_TOMORROW_APPROVED_TASKS))
    : 1

export const MAX_TOMORROW_DAILY_TASKS =
  typeof process !== 'undefined' && Number(process.env?.HR_MAX_TOMORROW_DAILY_TASKS) > 0
    ? Math.round(Number(process.env.HR_MAX_TOMORROW_DAILY_TASKS))
    : 5

export function evaluateEmployeeClockOutGate(params: {
  hierarchyLevel: number
  accessLevel: string
  isFounder?: boolean
  hasManager: boolean
  todayWorkDate?: string
  tomorrowWorkDate: string
  tomorrowTasks: Array<{
    title: string
    plan_approval_status: 'pending' | 'approved' | 'rejected'
    rejection_reason?: string | null
  }>
}): { allowed: boolean; reason?: string; approvedCount?: number; requiredCount?: number } {
  if (
    !params.hasManager ||
    !isSubjectToDailyTaskRules({
      hierarchyLevel: params.hierarchyLevel,
      accessLevel: params.accessLevel,
      isFounder: params.isFounder,
    })
  ) {
    return { allowed: true }
  }

  const nextDay = formatNextWorkDayLabel(params.tomorrowWorkDate, params.todayWorkDate)
  const approvedCount = params.tomorrowTasks.filter((t) => t.plan_approval_status === 'approved').length

  if (params.tomorrowTasks.length === 0) {
    return {
      allowed: false,
      approvedCount: 0,
      requiredCount: MIN_TOMORROW_APPROVED_TASKS,
      reason: `Cannot clock out yet: you must submit at least ${MIN_TOMORROW_APPROVED_TASKS} (and at most ${MAX_TOMORROW_DAILY_TASKS}) daily task(s) for ${nextDay.gatePhrase} (${params.tomorrowWorkDate}) and get them approved by your Reporting Manager first.`,
    }
  }

  if (params.tomorrowTasks.length > MAX_TOMORROW_DAILY_TASKS) {
    return {
      allowed: false,
      approvedCount,
      requiredCount: MIN_TOMORROW_APPROVED_TASKS,
      reason: `Cannot clock out yet: you can submit a maximum of ${MAX_TOMORROW_DAILY_TASKS} daily tasks for ${nextDay.gatePhrase} (${params.tomorrowWorkDate}). Currently ${params.tomorrowTasks.length} submitted — please keep at most ${MAX_TOMORROW_DAILY_TASKS}.`,
    }
  }

  const rejected = params.tomorrowTasks.find((t) => t.plan_approval_status === 'rejected')
  if (rejected) {
    return {
      allowed: false,
      approvedCount,
      requiredCount: MIN_TOMORROW_APPROVED_TASKS,
      reason: `Cannot clock out: your manager rejected daily task "${rejected.title}" (${
        rejected.rejection_reason || 'please redefine and resubmit'
      }). Redefine and get approval before clocking out.`,
    }
  }

  const pending = params.tomorrowTasks.filter((t) => t.plan_approval_status === 'pending')
  if (pending.length > 0) {
    return {
      allowed: false,
      approvedCount,
      requiredCount: MIN_TOMORROW_APPROVED_TASKS,
      reason: `Cannot clock out yet: ${pending.length} daily task(s) for ${nextDay.gatePhrase} (${params.tomorrowWorkDate}) are still awaiting your Reporting Manager's approval (${approvedCount} / ${MIN_TOMORROW_APPROVED_TASKS} approved).`,
    }
  }

  if (approvedCount < MIN_TOMORROW_APPROVED_TASKS) {
    return {
      allowed: false,
      approvedCount,
      requiredCount: MIN_TOMORROW_APPROVED_TASKS,
      reason: `Cannot clock out yet: at least ${MIN_TOMORROW_APPROVED_TASKS} manager-approved daily tasks are required for ${nextDay.gatePhrase} (${params.tomorrowWorkDate}). Currently ${approvedCount} / ${MIN_TOMORROW_APPROVED_TASKS} approved.`,
    }
  }

  return { allowed: true, approvedCount, requiredCount: MIN_TOMORROW_APPROVED_TASKS }
}

export function evaluateManagerClockInGate(params: {
  isFounder?: boolean
  accessLevel: string
  unapprovedReporteeTasks: Array<{
    employeeName: string
    targetDate: string
    reason: 'pending_plan_approval' | 'pending_completion_verification'
  }>
}): { allowed: boolean; reason?: string } {
  if (params.isFounder || params.accessLevel === 'founder') {
    return { allowed: true }
  }
  if (params.unapprovedReporteeTasks.length === 0) {
    return { allowed: true }
  }
  const names = Array.from(
    new Set(params.unapprovedReporteeTasks.map((u) => `${u.employeeName} (${u.targetDate})`))
  ).join(', ')
  return {
    allowed: false,
    reason: `Cannot clock in yet: you have unreviewed daily tasks/completions for your team [${names}]. Please approve/reject or verify them in Tasks first.`,
  }
}
