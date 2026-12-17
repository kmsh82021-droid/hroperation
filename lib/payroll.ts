// ============================================================
// Payroll & Daily Attendance-Based Pay Grade Engine
// Pure TypeScript — zero DB dependencies so unit tests run directly.
//
// Rules:
// 1. Daily pay grade = monthlySalary / workingDaysPerMonth (default 26, Mon–Sat).
// 2. Completing >= dailyTargetHours (default 9h) between clock-in & clock-out
//    completes that day's full pay grade (100% of dailyRate).
// 3. Partial hours (< dailyTargetHours, e.g. 5–6 hrs) with no approved leave
//    are prorated strictly by (workedHours / dailyTargetHours) * dailyRate.
// 4. Leave days are ONLY paid when status === 'approved' AND leave_type !== 'unpaid'.
//    Pending, rejected, cancelled, withdrawn, or unpaid leaves generate 0 leave pay.
// 5. Half-day approved paid leave (0.5 day) combines with worked hours (capped at 1.0 day).
// ============================================================

const MAX_CREDITED_DAILY_HOURS = 9
const MIN_FULL_DAY_HOURS = 8.5

function capDailyWorkedHours(rawHours: number, maxHours: number = MAX_CREDITED_DAILY_HOURS): number {
  if (!Number.isFinite(rawHours) || rawHours <= 0) return 0
  const cap = Number.isFinite(maxHours) && maxHours > 0 ? maxHours : MAX_CREDITED_DAILY_HOURS
  return Math.min(cap, rawHours)
}

function getMinFullDayHours(targetHours: number = MAX_CREDITED_DAILY_HOURS): number {
  if (!Number.isFinite(targetHours) || targetHours <= 0) return MIN_FULL_DAY_HOURS
  if (targetHours === 9) return MIN_FULL_DAY_HOURS
  return Math.max(0.5, Math.round((targetHours - 0.5) * 100) / 100)
}

export interface AttendanceRecordInput {
  work_date: string // YYYY-MM-DD
  clock_in?: string | null
  clock_out?: string | null
  break_start?: string | null
  break_end?: string | null
  total_hours?: number | null
  status?: string | null
  notes?: string | null
}

export interface LeaveRequestInput {
  id?: string
  start_date: string // YYYY-MM-DD
  end_date: string // YYYY-MM-DD
  leave_type: string // 'annual' | 'sick' | 'personal' | 'compassionate' | 'unpaid' | 'maternity' | ...
  day_type?: string | null // 'full' | 'half_am' | 'half_pm'
  days_count?: number | null
  status: string // 'pending' | 'approved' | 'rejected' | 'cancelled' | 'withdrawn'
}

export interface WfhRecordInput {
  wfh_date: string // YYYY-MM-DD
  wfh_type?: string | null // 'full' | 'half_am' | 'half_pm'
}

export type DayPayStatus =
  | 'full_day'
  | 'partial_day'
  | 'public_holiday'
  | 'approved_leave_full'
  | 'approved_leave_half'
  | 'unpaid_leave'
  | 'leave_pending'
  | 'leave_rejected'
  | 'wfh_day'
  | 'in_progress'
  | 'missing_clock_out'
  | 'absent'
  | 'weekly_off'
  | 'upcoming'

export interface DayPayBreakdown {
  date: string
  weekday: number // 0 = Sun ... 6 = Sat
  weekdayLabel: string
  clockIn: string | null
  clockOut: string | null
  workedHours: number
  elapsedHours: number | null
  targetHours: number
  leaveStatus: string | null
  leaveType: string | null
  leaveDayType: string | null
  dayStatus: DayPayStatus
  payFraction: number // 0..1
  earnedPay: number
  note: string
}

export interface MonthlyPayrollSummary {
  month: string // YYYY-MM
  monthlySalary: number
  workingDaysPerMonth: number
  dailyTargetHours: number
  dailyRate: number
  hourlyRate: number
  totalEarnedPay: number
  uncappedEarnedPay: number
  totalWorkedHours: number
  fullDaysCompleted: number
  partialDaysCount: number
  approvedPaidLeaveDays: number
  pendingLeaveDays: number
  rejectedLeaveDays: number
  unpaidLeaveDays: number
  wfhDays: number
  absentDays: number
  missingClockOutDays: number
  workingDaysElapsed: number
}

export interface MonthlyPayrollResult {
  summary: MonthlyPayrollSummary
  days: DayPayBreakdown[]
}

const WEEKDAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

export function round2(n: number): number {
  if (!Number.isFinite(n)) return 0
  return Math.round((n + Number.EPSILON) * 100) / 100
}

/**
 * Returns YYYY-MM-DD in Asia/Kolkata (IST, UTC+5:30) so midnight boundaries
 * between 00:00 and 05:30 IST never evaluate as the previous UTC day.
 */
export function getIstDateString(date: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date)
  const y = parts.find((p) => p.type === 'year')?.value ?? String(date.getUTCFullYear())
  const m = parts.find((p) => p.type === 'month')?.value ?? String(date.getUTCMonth() + 1).padStart(2, '0')
  const d = parts.find((p) => p.type === 'day')?.value ?? String(date.getUTCDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

/**
 * Infers weekly off days (0 = Sun, 6 = Sat) from role schedule settings.
 * 5-day Mon-Fri roles (workingDaysPerMonth <= 23 or Mon-Fri timings) treat Sat & Sun as weekly offs.
 */
export function deriveWeeklyOffDays(
  workingDaysPerMonth?: number | null,
  workTimings?: string | null
): number[] {
  if (workTimings && /mon\s*(?:[-–—]|to)\s*fri/i.test(workTimings)) {
    return [0, 6]
  }
  if (typeof workingDaysPerMonth === 'number' && Number.isFinite(workingDaysPerMonth) && workingDaysPerMonth > 0 && workingDaysPerMonth <= 23) {
    return [0, 6]
  }
  return [0]
}

/**
 * Compute worked hours from clock_in / clock_out (minus break if both break_start & break_end exist).
 * Falls back to stored total_hours only when clock_in/clock_out are absent.
 */
export function computeWorkedHours(
  record: AttendanceRecordInput | null | undefined,
  opts: { isToday?: boolean; nowIso?: string; maxDailyHours?: number } = {}
): {
  workedHours: number
  elapsedHours: number | null
  inProgress: boolean
  missingClockOut: boolean
} {
  if (!record) {
    return { workedHours: 0, elapsedHours: null, inProgress: false, missingClockOut: false }
  }

  const maxCap =
    opts.maxDailyHours != null && Number.isFinite(opts.maxDailyHours) && opts.maxDailyHours > 0
      ? opts.maxDailyHours
      : MAX_CREDITED_DAILY_HOURS

  const inMs = record.clock_in ? Date.parse(record.clock_in) : NaN
  const outMs = record.clock_out ? Date.parse(record.clock_out) : NaN
  const breakStartMs = record.break_start ? Date.parse(record.break_start) : NaN
  const breakEndMs = record.break_end ? Date.parse(record.break_end) : NaN
  const breakMs =
    Number.isFinite(breakStartMs) && Number.isFinite(breakEndMs) && breakEndMs > breakStartMs
      ? breakEndMs - breakStartMs
      : 0

  if (Number.isFinite(inMs) && Number.isFinite(outMs)) {
    const workedMs = Math.max(0, outMs - inMs - breakMs)
    const rawHours = workedMs / 3_600_000
    return {
      workedHours: round2(capDailyWorkedHours(rawHours, maxCap)),
      elapsedHours: null,
      inProgress: false,
      missingClockOut: false,
    }
  }

  if (Number.isFinite(inMs) && !Number.isFinite(outMs)) {
    if (opts.isToday) {
      const nowMs = opts.nowIso ? Date.parse(opts.nowIso) : Date.now()
      const elapsedMs = Number.isFinite(nowMs) ? Math.max(0, nowMs - inMs - breakMs) : 0
      return {
        workedHours: 0,
        elapsedHours: round2(capDailyWorkedHours(elapsedMs / 3_600_000, maxCap)),
        inProgress: true,
        missingClockOut: false,
      }
    }
    return { workedHours: 0, elapsedHours: null, inProgress: false, missingClockOut: true }
  }

  // Manual total_hours fallback (no clock_in/clock_out timestamps)
  const stored = Number(record.total_hours)
  if (Number.isFinite(stored) && stored > 0) {
    return {
      workedHours: round2(capDailyWorkedHours(stored, maxCap)),
      elapsedHours: null,
      inProgress: false,
      missingClockOut: false,
    }
  }

  return { workedHours: 0, elapsedHours: null, inProgress: false, missingClockOut: false }
}

function leavePriority(l: LeaveRequestInput): number {
  const s = (l.status || '').toLowerCase()
  const t = (l.leave_type || '').toLowerCase()
  if (s === 'approved' && t !== 'unpaid') return 4
  if (s === 'approved' && t === 'unpaid') return 3
  if (s === 'pending') return 2
  if (s === 'rejected') return 1
  return 0
}

function selectPrimaryLeave(leaves: LeaveRequestInput[]): LeaveRequestInput | null {
  const active = leaves.filter((l) => {
    const s = (l.status || '').toLowerCase()
    return s !== 'cancelled' && s !== 'withdrawn'
  })
  if (active.length === 0) return null
  return active.sort((a, b) => leavePriority(b) - leavePriority(a))[0]
}

export function evaluateDayPay(params: {
  date: string
  today: string
  nowIso?: string
  dailyRate: number
  dailyTargetHours: number
  attendance?: AttendanceRecordInput | null
  leaves?: LeaveRequestInput[]
  wfh?: WfhRecordInput | null
  weeklyOffDays?: number[] // default [0] (Sunday)
  joinedDate?: string | null
  publicHolidays?: Set<string> | string[] | null
}): DayPayBreakdown {
  const {
    date,
    today,
    nowIso,
    dailyRate: rawDailyRate,
    dailyTargetHours: rawTarget,
    attendance = null,
    leaves = [],
    wfh = null,
    weeklyOffDays = [0],
    joinedDate = null,
    publicHolidays = null,
  } = params

  const dailyRate = Number.isFinite(rawDailyRate) && rawDailyRate > 0 ? rawDailyRate : 0
  const targetHours = Number.isFinite(rawTarget) && rawTarget > 0 ? rawTarget : 9
  const fullDayMinHours = getMinFullDayHours(targetHours)
  const isPublicHoliday =
    publicHolidays instanceof Set
      ? publicHolidays.has(date)
      : Array.isArray(publicHolidays)
      ? publicHolidays.includes(date)
      : false

  const [y, m, d] = date.split('-').map(Number)
  const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay()
  const weekdayLabel = WEEKDAY_LABELS[weekday] ?? ''
  const isToday = date === today

  // Upcoming dates or dates before joining
  if (date > today || (joinedDate && date < joinedDate)) {
    return {
      date,
      weekday,
      weekdayLabel,
      clockIn: null,
      clockOut: null,
      workedHours: 0,
      elapsedHours: null,
      targetHours,
      leaveStatus: null,
      leaveType: null,
      leaveDayType: null,
      dayStatus: 'upcoming',
      payFraction: 0,
      earnedPay: 0,
      note: joinedDate && date < joinedDate ? 'Before joining date' : 'Upcoming',
    }
  }

  const { workedHours, elapsedHours, inProgress, missingClockOut } = computeWorkedHours(attendance, {
    isToday,
    nowIso,
    maxDailyHours: targetHours,
  })
  const workedFraction = targetHours > 0 ? Math.min(1, workedHours / targetHours) : 0
  const primaryLeave = selectPrimaryLeave(leaves)
  const leaveStatus = primaryLeave ? primaryLeave.status.toLowerCase() : null
  const leaveType = primaryLeave ? primaryLeave.leave_type.toLowerCase() : null
  const leaveDayType = primaryLeave ? (primaryLeave.day_type || 'full').toLowerCase() : null

  // Weekly off (e.g. Sunday, or Sat/Sun for 5-day schedules) — stays weekly_off
  // even if a multi-day leave request spans across it, unless the employee actually worked/WFH.
  if (weeklyOffDays.includes(weekday) && workedHours === 0 && !inProgress && !wfh) {
    return {
      date,
      weekday,
      weekdayLabel,
      clockIn: attendance?.clock_in ?? null,
      clockOut: attendance?.clock_out ?? null,
      workedHours: 0,
      elapsedHours: null,
      targetHours,
      leaveStatus: null,
      leaveType: null,
      leaveDayType: null,
      dayStatus: 'weekly_off',
      payFraction: 0,
      earnedPay: 0,
      note: 'Weekly off',
    }
  }

  // Official Festive / National Holiday (not counted/deducted in leaves; 100% paid working holiday)
  if (isPublicHoliday && workedHours === 0 && !inProgress) {
    return {
      date,
      weekday,
      weekdayLabel,
      clockIn: attendance?.clock_in ?? null,
      clockOut: attendance?.clock_out ?? null,
      workedHours: 0,
      elapsedHours: null,
      targetHours,
      leaveStatus: null,
      leaveType: null,
      leaveDayType: null,
      dayStatus: 'public_holiday',
      payFraction: 1,
      earnedPay: round2(dailyRate),
      note: 'Company Festive / National Holiday (100% paid — not counted in leaves)',
    }
  }

  // 1. Approved Leave
  if (primaryLeave && leaveStatus === 'approved') {
    if (leaveType === 'unpaid') {
      const frac = workedFraction
      return {
        date,
        weekday,
        weekdayLabel,
        clockIn: attendance?.clock_in ?? null,
        clockOut: attendance?.clock_out ?? null,
        workedHours,
        elapsedHours,
        targetHours,
        leaveStatus,
        leaveType,
        leaveDayType,
        dayStatus: 'unpaid_leave',
        payFraction: round2(frac),
        earnedPay: round2(dailyRate * frac),
        note: workedHours > 0
          ? `Approved unpaid leave + ${workedHours}h worked`
          : 'Approved unpaid leave (LOP — ₹0)',
      }
    }

    const isHalf = leaveDayType === 'half_am' || leaveDayType === 'half_pm'
    if (isHalf) {
      const totalFraction = Math.min(1, 0.5 + workedFraction)
      return {
        date,
        weekday,
        weekdayLabel,
        clockIn: attendance?.clock_in ?? null,
        clockOut: attendance?.clock_out ?? null,
        workedHours,
        elapsedHours,
        targetHours,
        leaveStatus,
        leaveType,
        leaveDayType,
        dayStatus: totalFraction >= 1 ? 'approved_leave_full' : 'approved_leave_half',
        payFraction: round2(totalFraction),
        earnedPay: round2(dailyRate * totalFraction),
        note:
          workedHours > 0
            ? `Approved half-day ${leaveType} leave + ${workedHours}h worked (${Math.round(totalFraction * 100)}%)`
            : `Approved half-day ${leaveType} leave (50% pay)`,
      }
    }

    return {
      date,
      weekday,
      weekdayLabel,
      clockIn: attendance?.clock_in ?? null,
      clockOut: attendance?.clock_out ?? null,
      workedHours,
      elapsedHours,
      targetHours,
      leaveStatus,
      leaveType,
      leaveDayType,
      dayStatus: 'approved_leave_full',
      payFraction: 1,
      earnedPay: round2(dailyRate),
      note: `Manager-approved ${leaveType} leave (100% pay)`,
    }
  }

  // 2. Pending or Rejected Leave — NOT paid for leave; only actual worked hours count
  if (primaryLeave && (leaveStatus === 'pending' || leaveStatus === 'rejected')) {
    const isPending = leaveStatus === 'pending'

    // If the employee came to work anyway and completed >= fullDayMinHours (8.5h), credit full_day
    if (workedHours >= fullDayMinHours) {
      return {
        date,
        weekday,
        weekdayLabel,
        clockIn: attendance?.clock_in ?? null,
        clockOut: attendance?.clock_out ?? null,
        workedHours,
        elapsedHours: null,
        targetHours,
        leaveStatus,
        leaveType,
        leaveDayType,
        dayStatus: 'full_day',
        payFraction: 1,
        earnedPay: round2(dailyRate),
        note: isPending
          ? `Completed ${workedHours}h / ${targetHours}h (leave request pending — paid for full shift worked)`
          : `Completed ${workedHours}h / ${targetHours}h (leave rejected — paid for full shift worked)`,
      }
    }

    // If the employee worked partial hours despite pending/rejected leave, prorate strictly to worked hours
    if (workedHours > 0) {
      const frac = workedFraction
      return {
        date,
        weekday,
        weekdayLabel,
        clockIn: attendance?.clock_in ?? null,
        clockOut: attendance?.clock_out ?? null,
        workedHours,
        elapsedHours,
        targetHours,
        leaveStatus,
        leaveType,
        leaveDayType,
        dayStatus: 'partial_day',
        payFraction: round2(frac),
        earnedPay: round2(dailyRate * frac),
        note: isPending
          ? `Leave awaiting manager approval — paid only for ${workedHours}h / ${targetHours}h worked (${Math.round(frac * 100)}%)`
          : `Leave rejected — paid only for ${workedHours}h / ${targetHours}h worked (${Math.round(frac * 100)}%)`,
      }
    }

    return {
      date,
      weekday,
      weekdayLabel,
      clockIn: attendance?.clock_in ?? null,
      clockOut: attendance?.clock_out ?? null,
      workedHours: 0,
      elapsedHours,
      targetHours,
      leaveStatus,
      leaveType,
      leaveDayType,
      dayStatus: isPending ? 'leave_pending' : 'leave_rejected',
      payFraction: 0,
      earnedPay: 0,
      note: isPending
        ? 'Leave pending manager approval (unpaid until approved)'
        : 'Leave rejected by manager (unpaid)',
    }
  }

  // 3. Normal workday — check in-progress / missing clock-out / WFH (+ half-day combo) / full / partial / absent
  if (inProgress) {
    return {
      date,
      weekday,
      weekdayLabel,
      clockIn: attendance?.clock_in ?? null,
      clockOut: null,
      workedHours: 0,
      elapsedHours,
      targetHours,
      leaveStatus: null,
      leaveType: null,
      leaveDayType: null,
      dayStatus: 'in_progress',
      payFraction: 0,
      earnedPay: 0,
      note: `Clocked in (${elapsedHours ?? 0}h elapsed) — clock out to finalize today's pay`,
    }
  }

  if (missingClockOut) {
    return {
      date,
      weekday,
      weekdayLabel,
      clockIn: attendance?.clock_in ?? null,
      clockOut: null,
      workedHours: 0,
      elapsedHours: null,
      targetHours,
      leaveStatus: null,
      leaveType: null,
      leaveDayType: null,
      dayStatus: 'missing_clock_out',
      payFraction: 0,
      earnedPay: 0,
      note: 'Missing clock-out — submit an attendance correction to process pay',
    }
  }

  // WFH recorded — full-day WFH pays 100%; half-day WFH (half_am/half_pm) combines with worked hours up to 100%
  if (wfh) {
    const wfhType = (wfh.wfh_type || 'full').toLowerCase()
    if (wfhType === 'full') {
      return {
        date,
        weekday,
        weekdayLabel,
        clockIn: attendance?.clock_in ?? null,
        clockOut: attendance?.clock_out ?? null,
        workedHours,
        elapsedHours: null,
        targetHours,
        leaveStatus: null,
        leaveType: null,
        leaveDayType: null,
        dayStatus: 'wfh_day',
        payFraction: 1,
        earnedPay: round2(dailyRate),
        note: 'Work From Home — Full Day (100%)',
      }
    }

    const totalFraction = Math.min(1, 0.5 + workedFraction)
    return {
      date,
      weekday,
      weekdayLabel,
      clockIn: attendance?.clock_in ?? null,
      clockOut: attendance?.clock_out ?? null,
      workedHours,
      elapsedHours: null,
      targetHours,
      leaveStatus: null,
      leaveType: null,
      leaveDayType: null,
      dayStatus: 'wfh_day',
      payFraction: round2(totalFraction),
      earnedPay: round2(dailyRate * totalFraction),
      note:
        workedHours > 0
          ? `Work From Home (Half Day) + ${workedHours}h worked (${Math.round(totalFraction * 100)}%)`
          : 'Work From Home — Half Day (50%)',
    }
  }

  if (workedHours >= fullDayMinHours) {
    return {
      date,
      weekday,
      weekdayLabel,
      clockIn: attendance?.clock_in ?? null,
      clockOut: attendance?.clock_out ?? null,
      workedHours,
      elapsedHours: null,
      targetHours,
      leaveStatus: null,
      leaveType: null,
      leaveDayType: null,
      dayStatus: 'full_day',
      payFraction: 1,
      earnedPay: round2(dailyRate),
      note: `Completed ${workedHours}h / ${targetHours}h (min ${fullDayMinHours}h met, capped at ${targetHours}h) — full day pay grade achieved`,
    }
  }

  if (workedHours > 0) {
    const frac = workedHours / targetHours
    return {
      date,
      weekday,
      weekdayLabel,
      clockIn: attendance?.clock_in ?? null,
      clockOut: attendance?.clock_out ?? null,
      workedHours,
      elapsedHours: null,
      targetHours,
      leaveStatus: null,
      leaveType: null,
      leaveDayType: null,
      dayStatus: 'partial_day',
      payFraction: round2(frac),
      earnedPay: round2(dailyRate * frac),
      note: `Partial day: ${workedHours}h / ${targetHours}h (${Math.round(frac * 100)}% prorated pay, no leave applied)`,
    }
  }

  return {
    date,
    weekday,
    weekdayLabel,
    clockIn: null,
    clockOut: null,
    workedHours: 0,
    elapsedHours: null,
    targetHours,
    leaveStatus: null,
    leaveType: null,
    leaveDayType: null,
    dayStatus: 'absent',
    payFraction: 0,
    earnedPay: 0,
    note: 'No attendance & no approved leave (₹0)',
  }
}

export function computeMonthlyPayroll(input: {
  year: number
  month: number // 1..12
  today: string // YYYY-MM-DD
  nowIso?: string
  monthlySalary: number
  dailyTargetHours?: number
  workingDaysPerMonth?: number
  weeklyOffDays?: number[]
  joinedDate?: string | null
  attendanceRecords: AttendanceRecordInput[]
  leaveRequests: LeaveRequestInput[]
  wfhRecords?: WfhRecordInput[]
  publicHolidays?: Set<string> | string[] | null
}): MonthlyPayrollResult {
  const {
    year,
    month,
    today,
    nowIso,
    monthlySalary: rawSalary,
    dailyTargetHours: rawTarget = 9,
    workingDaysPerMonth: rawWorkDays = 26,
    weeklyOffDays = [0],
    joinedDate = null,
    attendanceRecords,
    leaveRequests,
    wfhRecords = [],
    publicHolidays = null,
  } = input

  const monthlySalary = Number.isFinite(rawSalary) && rawSalary > 0 ? rawSalary : 0
  const dailyTargetHours = Number.isFinite(rawTarget) && rawTarget > 0 ? rawTarget : 9
  const workingDaysPerMonth =
    Number.isFinite(rawWorkDays) && rawWorkDays >= 1 ? Math.round(rawWorkDays) : 26

  const dailyRate = monthlySalary > 0 ? monthlySalary / workingDaysPerMonth : 0
  const hourlyRate = dailyTargetHours > 0 ? dailyRate / dailyTargetHours : 0

  const attByDate = new Map<string, AttendanceRecordInput>()
  for (const a of attendanceRecords) {
    if (a?.work_date) attByDate.set(a.work_date, a)
  }

  const wfhByDate = new Map<string, WfhRecordInput>()
  for (const w of wfhRecords) {
    if (w?.wfh_date) wfhByDate.set(w.wfh_date, w)
  }

  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate()
  const monthStr = `${year}-${String(month).padStart(2, '0')}`
  const days: DayPayBreakdown[] = []

  let uncappedEarnedPay = 0
  let totalWorkedHours = 0
  let fullDaysCompleted = 0
  let partialDaysCount = 0
  let approvedPaidLeaveDays = 0
  let pendingLeaveDays = 0
  let rejectedLeaveDays = 0
  let unpaidLeaveDays = 0
  let wfhDays = 0
  let absentDays = 0
  let missingClockOutDays = 0
  let workingDaysElapsed = 0

  for (let dayNum = 1; dayNum <= lastDay; dayNum++) {
    const date = `${monthStr}-${String(dayNum).padStart(2, '0')}`
    const dayLeaves = leaveRequests.filter(
      (lr) => lr.start_date <= date && lr.end_date >= date
    )
    const breakdown = evaluateDayPay({
      date,
      today,
      nowIso,
      dailyRate,
      dailyTargetHours,
      attendance: attByDate.get(date) ?? null,
      leaves: dayLeaves,
      wfh: wfhByDate.get(date) ?? null,
      weeklyOffDays,
      joinedDate,
      publicHolidays,
    })

    days.push(breakdown)
    uncappedEarnedPay += breakdown.earnedPay
    totalWorkedHours += breakdown.workedHours

    if (breakdown.dayStatus !== 'upcoming' && breakdown.dayStatus !== 'weekly_off') {
      workingDaysElapsed += 1
    }

    switch (breakdown.dayStatus) {
      case 'full_day':
      case 'public_holiday':
        fullDaysCompleted += 1
        break
      case 'partial_day':
        partialDaysCount += 1
        break
      case 'approved_leave_full':
        approvedPaidLeaveDays += breakdown.leaveDayType?.startsWith('half') ? 0.5 : 1
        break
      case 'approved_leave_half':
        approvedPaidLeaveDays += 0.5
        break
      case 'leave_pending':
        pendingLeaveDays += 1
        break
      case 'leave_rejected':
        rejectedLeaveDays += 1
        break
      case 'unpaid_leave':
        unpaidLeaveDays += 1
        break
      case 'wfh_day':
        wfhDays += breakdown.note.includes('Half Day') ? 0.5 : 1
        break
      case 'absent':
        absentDays += 1
        break
      case 'missing_clock_out':
        missingClockOutDays += 1
        break
      default:
        break
    }
  }

  uncappedEarnedPay = round2(uncappedEarnedPay)
  const totalEarnedPay =
    monthlySalary > 0 ? round2(Math.min(monthlySalary, uncappedEarnedPay)) : uncappedEarnedPay

  return {
    summary: {
      month: monthStr,
      monthlySalary: round2(monthlySalary),
      workingDaysPerMonth,
      dailyTargetHours,
      dailyRate: round2(dailyRate),
      hourlyRate: round2(hourlyRate),
      totalEarnedPay,
      uncappedEarnedPay,
      totalWorkedHours: round2(totalWorkedHours),
      fullDaysCompleted,
      partialDaysCount,
      approvedPaidLeaveDays: round2(approvedPaidLeaveDays),
      pendingLeaveDays,
      rejectedLeaveDays,
      unpaidLeaveDays,
      wfhDays: round2(wfhDays),
      absentDays,
      missingClockOutDays,
      workingDaysElapsed,
    },
    days,
  }
}

/**
 * Best-effort parser to extract a monthly numeric salary from display strings
 * like "₹15,000 / month", "INR 25000", "₹15k / month", or "2026 Stipend: ₹12,000/mo".
 * Prefers currency-prefixed amounts so calendar years (e.g. "2026") aren't misread as salary.
 */
export function parseSalaryFromText(text: string | null | undefined): number {
  if (!text) return 0
  const cleaned = text.replace(/,/g, '')

  // 1. Prefer explicit currency prefix (₹, Rs., INR), with optional 'k' shorthand
  const currencyMatch = cleaned.match(/(?:₹|rs\.?|inr)\s*(\d+(?:\.\d{1,2})?)\s*(k)?\b/i)
  if (currencyMatch) {
    const base = Number(currencyMatch[1])
    const mult = currencyMatch[2] ? 1000 : 1
    const val = base * mult
    if (Number.isFinite(val) && val > 0) return val
  }

  // 2. Fallback: shorthand like "15k / month"
  const kMatch = cleaned.match(/\b(\d+(?:\.\d{1,2})?)\s*k\b/i)
  if (kMatch) {
    const val = Number(kMatch[1]) * 1000
    if (Number.isFinite(val) && val > 0) return val
  }

  // 3. Fallback: plain 4-8 digit number (skipping 4-digit calendar years 2020-2039)
  const numMatches = cleaned.matchAll(/\b(\d{4,8}(?:\.\d{1,2})?)\b/g)
  for (const m of numMatches) {
    const n = Number(m[1])
    if (Number.isFinite(n) && n > 0 && !(n >= 2020 && n <= 2039 && Number.isInteger(n))) {
      return n
    }
  }

  return 0
}
