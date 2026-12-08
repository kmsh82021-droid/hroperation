// ============================================================
// Absconding & Consecutive Absence Detection Engine
// Pure isomorphic module — zero DB/Next imports (100% unit-testable).
// ============================================================

const DAY_CODES = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const

export function addUtcDays(isoDate: string, deltaDays: number): string {
  const [y, m, d] = isoDate.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays))
  return dt.toISOString().slice(0, 10)
}

export function getWeekdayCode(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d))
  return DAY_CODES[dt.getUTCDay()]
}

export function expandIsoDateRange(startIso: string, endIso: string): string[] {
  if (!startIso || !endIso || endIso < startIso) return []
  const out: string[] = []
  let cursor = startIso
  let guard = 0
  while (cursor <= endIso && guard < 366) {
    out.push(cursor)
    cursor = addUtcDays(cursor, 1)
    guard++
  }
  return out
}

export interface ConsecutiveAbsenceResult {
  consecutiveAbsentDays: number
  absentDates: string[]
  streakStartDate: string | null
  isFlaggedForAbsconding: boolean // true on Day 8+ (missed > 7 scheduled working days)
}

/**
 * Counts consecutive scheduled working days missed up to `todayIso` (inclusive),
 * ignoring non-working days (e.g. Sundays) and holidays, and stopping as soon as
 * any attended date, leave date (pending or approved), WFH date, or pre-joining date is reached.
 */
export function computeConsecutiveAbsences(params: {
  todayIso: string
  joiningDate?: string | null
  workDays?: string[] | null
  attendedDates: Set<string>
  leaveDates: Set<string>
  wfhDates: Set<string>
  holidayDates: Set<string>
  lookbackCalendarDays?: number
  thresholdDays?: number
}): ConsecutiveAbsenceResult {
  const {
    todayIso,
    joiningDate = null,
    workDays,
    attendedDates,
    leaveDates,
    wfhDates,
    holidayDates,
    lookbackCalendarDays = 45,
    thresholdDays = 8, // 7 missed scheduled days -> flagged on the 8th day
  } = params

  const activeWorkDays = new Set(
    (workDays && workDays.length > 0 ? workDays : ['mon', 'tue', 'wed', 'thu', 'fri']).map((d) =>
      d.toLowerCase()
    )
  )

  const minDate = addUtcDays(todayIso, -Math.max(1, lookbackCalendarDays))
  const lowerBound = joiningDate && joiningDate > minDate ? joiningDate : minDate

  const absentDatesDesc: string[] = []
  let cursor = todayIso
  let guard = 0

  while (cursor >= lowerBound && guard <= lookbackCalendarDays + 1) {
    guard++
    const dayCode = getWeekdayCode(cursor)
    if (!activeWorkDays.has(dayCode) || holidayDates.has(cursor)) {
      cursor = addUtcDays(cursor, -1)
      continue
    }

    if (attendedDates.has(cursor) || leaveDates.has(cursor) || wfhDates.has(cursor)) {
      break
    }

    absentDatesDesc.push(cursor)
    cursor = addUtcDays(cursor, -1)
  }

  const absentDates = absentDatesDesc.reverse()
  return {
    consecutiveAbsentDays: absentDates.length,
    absentDates,
    streakStartDate: absentDates[0] ?? null,
    isFlaggedForAbsconding: absentDates.length >= thresholdDays,
  }
}
