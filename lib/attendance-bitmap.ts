// ============================================================
// Packed 31-Byte Monthly Attendance Bitmap Codec
// Compresses an entire month of daily attendance per employee
// into a single 31-character bitmap + compact summary.
//
// Status Codes (1 byte per day, index 0 = Day 1 .. index 30 = Day 31):
//   P = Present (Full Day)
//   H = Half Day (4.0 <= hours < 7.0)
//   R = Regularized (Approved Full/Half Day Regularization)
//   L = Approved Leave
//   I = Incomplete (Clock-In without Clock-Out)
//   0 = Absent / No Punch
//   - = Day does not exist in this calendar month (e.g. Feb 30/31)
//
// Pure isomorphic module — 100% unit-testable (zero DB imports).
// ============================================================

export type DayBitmapCode = 'P' | 'H' | 'R' | 'L' | 'I' | '0' | '-'

export interface DailyAttendanceInput {
  work_date: string // YYYY-MM-DD
  clock_in?: string | null
  clock_out?: string | null
  total_hours?: number | null
  status?: string | null
  notes?: string | null
}

export interface MonthlyBitmapEncoded {
  month_key: string // YYYY-MM
  days_in_month: number
  bitmap31: string // Exactly 31 chars
  packed_hours: number[] // Length = days_in_month (rounded to 0.5/0.01)
  present_days: number
  half_days: number
  regularized_days: number
  leave_days: number
  incomplete_days: number
  absent_days: number
  total_hours: number
}

export interface DecodedDayEntry {
  work_date: string
  day: number
  code: DayBitmapCode
  hours: number
}

export function getDaysInMonth(year: number, month1to12: number): number {
  return new Date(Date.UTC(year, month1to12, 0)).getUTCDate()
}

const MAX_CREDITED_DAILY_HOURS = 9
const MIN_FULL_DAY_HOURS = 8.5

export function classifyAttendanceRow(row: DailyAttendanceInput): {
  code: DayBitmapCode
  hours: number
} {
  const statusLower = String(row.status || '').toLowerCase()
  const notesLower = String(row.notes || '').toLowerCase()
  let computedRaw = Number(row.total_hours)
  if ((!Number.isFinite(computedRaw) || computedRaw <= 0) && row.clock_in && row.clock_out) {
    computedRaw = Math.max(
      0,
      (new Date(row.clock_out).getTime() - new Date(row.clock_in).getTime()) / 3_600_000
    )
  }
  const capped =
    Number.isFinite(computedRaw) && computedRaw > 0
      ? Math.min(MAX_CREDITED_DAILY_HOURS, computedRaw)
      : 0
  const hours = Math.round(capped * 100) / 100

  if (statusLower === 'leave' || statusLower === 'on_leave') {
    return { code: 'L', hours: 0 }
  }
  if (notesLower.includes('regularized')) {
    return { code: 'R', hours: hours || MAX_CREDITED_DAILY_HOURS }
  }
  if (!row.clock_in) {
    if (statusLower === 'present' && notesLower.startsWith('wfh')) {
      return { code: 'P', hours: MAX_CREDITED_DAILY_HOURS }
    }
    return { code: '0', hours: 0 }
  }
  if (!row.clock_out) {
    return { code: 'I', hours: 0 }
  }
  // Minimum 8.5 hours required for Full Day 'P' (< 8.5h = no full day)
  if (hours >= MIN_FULL_DAY_HOURS) {
    return { code: 'P', hours }
  }
  if (hours >= 4) {
    return { code: 'H', hours }
  }
  return { code: 'I', hours }
}

export function encodeMonthlyAttendanceBitmap(
  year: number,
  month1to12: number,
  rows: DailyAttendanceInput[]
): MonthlyBitmapEncoded {
  const daysInMonth = getDaysInMonth(year, month1to12)
  const monthKey = `${year}-${String(month1to12).padStart(2, '0')}`
  const codes: DayBitmapCode[] = Array.from({ length: 31 }, (_, idx) =>
    idx < daysInMonth ? '0' : '-'
  )
  const packedHours: number[] = Array.from({ length: daysInMonth }, () => 0)

  for (const row of rows) {
    if (!row.work_date || !row.work_date.startsWith(`${monthKey}-`)) continue
    const dayNum = Number(row.work_date.slice(8, 10))
    if (!Number.isInteger(dayNum) || dayNum < 1 || dayNum > daysInMonth) continue
    const { code, hours } = classifyAttendanceRow(row)
    codes[dayNum - 1] = code
    packedHours[dayNum - 1] = hours
  }

  let presentDays = 0
  let halfDays = 0
  let regularizedDays = 0
  let leaveDays = 0
  let incompleteDays = 0
  let absentDays = 0
  let totalHours = 0

  for (let i = 0; i < daysInMonth; i++) {
    totalHours += packedHours[i]
    switch (codes[i]) {
      case 'P':
        presentDays++
        break
      case 'H':
        halfDays++
        break
      case 'R':
        regularizedDays++
        break
      case 'L':
        leaveDays++
        break
      case 'I':
        incompleteDays++
        break
      case '0':
        absentDays++
        break
    }
  }

  return {
    month_key: monthKey,
    days_in_month: daysInMonth,
    bitmap31: codes.join(''),
    packed_hours: packedHours,
    present_days: presentDays,
    half_days: halfDays,
    regularized_days: regularizedDays,
    leave_days: leaveDays,
    incomplete_days: incompleteDays,
    absent_days: absentDays,
    total_hours: Math.round(totalHours * 100) / 100,
  }
}

export function decodeMonthlyAttendanceBitmap(
  year: number,
  month1to12: number,
  bitmap31: string,
  packedHours?: number[]
): DecodedDayEntry[] {
  const daysInMonth = getDaysInMonth(year, month1to12)
  const monthKey = `${year}-${String(month1to12).padStart(2, '0')}`
  const entries: DecodedDayEntry[] = []

  for (let i = 0; i < daysInMonth; i++) {
    const ch = (bitmap31[i] || '0') as DayBitmapCode
    const hours =
      Array.isArray(packedHours) && Number.isFinite(Number(packedHours[i]))
        ? Number(packedHours[i])
        : ch === 'P' || ch === 'R'
          ? 9
          : ch === 'H'
            ? 4.5
            : 0
    entries.push({
      work_date: `${monthKey}-${String(i + 1).padStart(2, '0')}`,
      day: i + 1,
      code: ch,
      hours,
    })
  }
  return entries
}
