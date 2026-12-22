// ============================================================
// Pure Isomorphic Packed Monthly Attendance Codec (zero DB imports)
// Packs an entire employee-month into 1 compact object:
//   bitmap31 + punches { "day": [inMinIst, outMinIst] } + meta
// ============================================================

type DayBitmapCode = 'P' | 'H' | 'R' | 'L' | 'I' | '0' | '-'

const MAX_CREDITED_DAILY_HOURS = 9
const MIN_FULL_DAY_HOURS = 8.5

function getDaysInMonth(year: number, month1to12: number): number {
  return new Date(Date.UTC(year, month1to12, 0)).getUTCDate()
}

function classifyAttendanceRow(row: {
  work_date: string
  clock_in?: string | null
  clock_out?: string | null
  total_hours?: number | null
  status?: string | null
  notes?: string | null
}): { code: DayBitmapCode; hours: number } {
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
  if (hours >= MIN_FULL_DAY_HOURS) {
    return { code: 'P', hours }
  }
  if (hours >= 4) {
    return { code: 'H', hours }
  }
  return { code: 'I', hours }
}

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000

export interface PackedDayMeta {
  s?: string // status: present | half_day | late | absent | leave
  h?: number // credited total_hours
  n?: string // notes (e.g. regularization note, late reason)
  el?: boolean // early_leave
  bs?: number | null // break_start IST minutes
  be?: number | null // break_end IST minutes
}

export interface MonthlyAttendanceDoc {
  user_id: string
  month: string // YYYY-MM
  bitmap31: string // 31 chars: P|H|R|L|I|0|-
  punches: Record<string, [number | null, number | null]> // day "1".."31" -> [inMin, outMin]
  meta?: Record<string, PackedDayMeta>
  present_days: number
  half_days: number
  regularized_days: number
  leave_days: number
  incomplete_days: number
  total_hours: number
  updated_at: string
}

export interface AttendanceDayRecord {
  id: string
  user_id: string
  work_date: string // YYYY-MM-DD
  clock_in: string | null
  clock_out: string | null
  break_start?: string | null
  break_end?: string | null
  total_hours: number | null
  status: string | null
  notes: string | null
  early_leave?: boolean | null
}

/**
 * Converts a UTC ISO timestamp into minutes elapsed since `workDate 00:00:00 IST`.
 * Supports same-day (0..1439) and overnight shifts (e.g. 1470 = 00:30 AM IST next day).
 */
export function isoToIstMinutes(workDate: string, iso: string | null | undefined): number | null {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(workDate)) return null
  const ts = new Date(iso).getTime()
  if (!Number.isFinite(ts)) return null
  const workMidnightUtcMs = Date.parse(`${workDate}T00:00:00.000Z`) - IST_OFFSET_MS
  const diffMin = Math.round((ts - workMidnightUtcMs) / 60_000)
  if (diffMin < -720 || diffMin > 2160) {
    const istDate = new Date(ts + IST_OFFSET_MS)
    return istDate.getUTCHours() * 60 + istDate.getUTCMinutes()
  }
  return Math.max(0, diffMin)
}

/**
 * Reconstructs the UTC ISO string from `workDate` (YYYY-MM-DD) and IST minutes since midnight.
 */
export function istMinutesToIso(workDate: string, mins: number | null | undefined): string | null {
  if (mins === null || mins === undefined || !Number.isFinite(mins)) return null
  if (!/^\d{4}-\d{2}-\d{2}$/.test(workDate)) return null
  const workMidnightUtcMs = Date.parse(`${workDate}T00:00:00.000Z`) - IST_OFFSET_MS
  return new Date(workMidnightUtcMs + Math.round(mins) * 60_000).toISOString()
}

export function monthsInDateRange(startDate: string, endDate: string): string[] {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) return []
  const [sy, sm] = startDate.split('-').map(Number)
  const [ey, em] = endDate.split('-').map(Number)
  const out: string[] = []
  let y = sy
  let m = sm
  let guard = 0
  while ((y < ey || (y === ey && m <= em)) && guard < 120) {
    out.push(`${y}-${String(m).padStart(2, '0')}`)
    m++
    if (m > 12) {
      m = 1
      y++
    }
    guard++
  }
  return out
}

export function expandMonthlyDocToRecords(doc: MonthlyAttendanceDoc): AttendanceDayRecord[] {
  const [yStr, mStr] = doc.month.split('-')
  const year = Number(yStr)
  const month = Number(mStr)
  if (!Number.isInteger(year) || !Number.isInteger(month)) return []
  const daysInMonth = getDaysInMonth(year, month)

  const punches = doc.punches || {}
  const metaMap = doc.meta || {}
  const dayKeys = new Set<string>([...Object.keys(punches), ...Object.keys(metaMap)])
  const out: AttendanceDayRecord[] = []

  for (const key of dayKeys) {
    const d = Number(key)
    if (!Number.isInteger(d) || d < 1 || d > daysInMonth) continue
    const workDate = `${doc.month}-${String(d).padStart(2, '0')}`
    const pair = punches[key]
    const meta = metaMap[key]
    const inMin = pair ? pair[0] : null
    const outMin = pair ? pair[1] : null
    const clockIn = istMinutesToIso(workDate, inMin)
    const clockOut = istMinutesToIso(workDate, outMin)
    const breakStart = istMinutesToIso(workDate, meta?.bs ?? null)
    const breakEnd = istMinutesToIso(workDate, meta?.be ?? null)
    let totalHours: number | null =
      meta?.h !== undefined && meta?.h !== null && Number.isFinite(Number(meta.h))
        ? Number(meta.h)
        : null
    if (totalHours === null && inMin !== null && outMin !== null && outMin >= inMin) {
      let mins = outMin - inMin
      if (meta?.bs != null && meta?.be != null && meta.be > meta.bs) {
        mins = Math.max(0, mins - (meta.be - meta.bs))
      }
      totalHours = Math.round(Math.min(9, mins / 60) * 100) / 100
    }

    out.push({
      id: `${doc.user_id}:${workDate}`,
      user_id: doc.user_id,
      work_date: workDate,
      clock_in: clockIn,
      clock_out: clockOut,
      break_start: breakStart,
      break_end: breakEnd,
      total_hours: totalHours,
      status: meta?.s ?? (clockIn ? 'present' : null),
      notes: meta?.n ?? null,
      early_leave: meta?.el ?? false,
    })
  }

  return out
}

export function recomputeMonthlySummary(
  month: string,
  punches: Record<string, [number | null, number | null]>,
  metaMap: Record<string, PackedDayMeta>
): {
  bitmap31: string
  present_days: number
  half_days: number
  regularized_days: number
  leave_days: number
  incomplete_days: number
  total_hours: number
} {
  const [yStr, mStr] = month.split('-')
  const year = Number(yStr)
  const monthNum = Number(mStr)
  const daysInMonth = getDaysInMonth(year, monthNum)
  const codes: DayBitmapCode[] = Array.from({ length: 31 }, (_, idx) =>
    idx < daysInMonth ? '0' : '-'
  )

  let presentDays = 0
  let halfDays = 0
  let regularizedDays = 0
  let leaveDays = 0
  let incompleteDays = 0
  let totalHours = 0

  for (let d = 1; d <= daysInMonth; d++) {
    const key = String(d)
    const pair = punches[key]
    const meta = metaMap[key]
    if (!pair && !meta) continue
    const workDate = `${month}-${String(d).padStart(2, '0')}`
    const clockIn = istMinutesToIso(workDate, pair?.[0] ?? null)
    const clockOut = istMinutesToIso(workDate, pair?.[1] ?? null)
    const { code, hours } = classifyAttendanceRow({
      work_date: workDate,
      clock_in: clockIn,
      clock_out: clockOut,
      total_hours: meta?.h ?? null,
      status: meta?.s ?? null,
      notes: meta?.n ?? null,
    })
    codes[d - 1] = code
    totalHours += hours
    if (code === 'P') presentDays++
    else if (code === 'H') halfDays++
    else if (code === 'R') regularizedDays++
    else if (code === 'L') leaveDays++
    else if (code === 'I') incompleteDays++
  }

  return {
    bitmap31: codes.join(''),
    present_days: presentDays,
    half_days: halfDays,
    regularized_days: regularizedDays,
    leave_days: leaveDays,
    incomplete_days: incompleteDays,
    total_hours: Math.round(totalHours * 100) / 100,
  }
}

export function parseCompositeAttendanceId(
  id: string
): { userId: string; workDate: string } | null {
  const m = /^([0-9a-f-]{36}):(\d{4}-\d{2}-\d{2})$/i.exec(String(id || '').trim())
  if (!m) return null
  return { userId: m[1], workDate: m[2] }
}
