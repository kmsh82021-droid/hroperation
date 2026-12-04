// ============================================================
// Pure Leave Balance & Carry-Forward Helpers
// Isomorphic (safe in Server Actions, API routes, and unit tests).
//
// Live SB1 schema stores only `leave_balances(total, used)` —
// `pending` is computed dynamically from `leave_requests(status='pending')`,
// and `max_carry_forward` / `carry_forward_days` live in
// `auth.users.user_metadata`.
// ============================================================

export const DEFAULT_MAX_CARRY_FORWARD = 5

export interface CarryConfig {
  maxCarryForward: number
  carryForwardDays: number
}

export interface PendingLeaveRow {
  leave_type?: string | null
  days_count?: number | string | null
  start_date?: string | null
  status?: string | null
}

function parseFiniteNonNegative(value: unknown, fallback: number): number {
  if (value === null || value === undefined || value === '') return fallback
  const n = Number(value)
  if (!Number.isFinite(n) || n < 0) return fallback
  return n
}

export function roundDays(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100
}

export function isValidIsoDate(value: string | null | undefined): boolean {
  if (!value) return false
  const trimmed = String(value).trim()
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed)
  if (!match) return false
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  if (month < 1 || month > 12 || day < 1 || day > 31) return false
  const d = new Date(Date.UTC(year, month - 1, day))
  return (
    d.getUTCFullYear() === year &&
    d.getUTCMonth() === month - 1 &&
    d.getUTCDate() === day
  )
}

export function getTodayIsoDate(now: Date = new Date(), timeZone: string = 'Asia/Kolkata'): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(now)
    const y = parts.find(p => p.type === 'year')?.value
    const m = parts.find(p => p.type === 'month')?.value
    const d = parts.find(p => p.type === 'day')?.value
    if (y && m && d) return `${y}-${m}-${d}`
  } catch {
    // Fallback to UTC ISO date
  }
  return now.toISOString().slice(0, 10)
}

export function extractCarryConfig(userMetadata?: Record<string, unknown> | null): CarryConfig {
  const meta = userMetadata ?? {}
  return {
    maxCarryForward: parseFiniteNonNegative(meta.max_carry_forward, DEFAULT_MAX_CARRY_FORWARD),
    carryForwardDays: parseFiniteNonNegative(meta.carry_forward_days, 0),
  }
}

export function extractLeaveYear(startDate?: string | null): number | null {
  if (!startDate) return null
  const match = /^(\d{4})/.exec(String(startDate).trim())
  if (match) return Number(match[1])
  const parsed = new Date(startDate)
  const y = parsed.getUTCFullYear()
  return Number.isFinite(y) ? y : null
}

export function sumPendingDays(
  rows: PendingLeaveRow[] | null | undefined,
  filter?: { leaveType?: string; year?: number }
): number {
  if (!Array.isArray(rows) || rows.length === 0) return 0
  let total = 0
  for (const row of rows) {
    if (row.status !== undefined && row.status !== null && row.status !== 'pending') continue
    if (filter?.leaveType !== undefined && row.leave_type !== filter.leaveType) continue
    if (filter?.year !== undefined) {
      const rowYear = extractLeaveYear(row.start_date)
      if (rowYear !== filter.year) continue
    }
    const days = Number(row.days_count ?? 0)
    if (Number.isFinite(days) && days > 0) {
      total += days
    }
  }
  return roundDays(total)
}

export function computeAnnualCarryForward(params: {
  lastYearBalance?: { total?: number | string | null; used?: number | string | null } | null
  lastYearPendingDays?: number
  maxCarryForward?: number
  manualCarryForwardDays?: number
}): number {
  const maxCarry = parseFiniteNonNegative(params.maxCarryForward, DEFAULT_MAX_CARRY_FORWARD)
  if (params.lastYearBalance) {
    const lyTotal = parseFiniteNonNegative(params.lastYearBalance.total, 0)
    const lyUsed = parseFiniteNonNegative(params.lastYearBalance.used, 0)
    const lyPending = parseFiniteNonNegative(params.lastYearPendingDays, 0)
    const remaining = Math.max(0, roundDays(lyTotal - lyUsed - lyPending))
    return roundDays(Math.min(remaining, maxCarry))
  }
  return roundDays(parseFiniteNonNegative(params.manualCarryForwardDays, 0))
}

export function computeRemainingBalance(params: {
  total?: number | string | null
  used?: number | string | null
  pendingDays?: number
  annualCarry?: number
  leaveType: string
  clampZero?: boolean
}): number {
  const baseTotal = parseFiniteNonNegative(params.total, 0)
  const used = parseFiniteNonNegative(params.used, 0)
  const pending = parseFiniteNonNegative(params.pendingDays, 0)
  const carry = params.leaveType === 'annual' ? parseFiniteNonNegative(params.annualCarry, 0) : 0
  const raw = roundDays(baseTotal + carry - used - pending)
  return params.clampZero === false ? raw : Math.max(0, raw)
}

/**
 * Normalizes legacy `"HH:MM"` correction timestamps into full ISO-8601 strings
 * anchored to `workDate`, leaving valid ISO strings untouched.
 */
export function normalizeAttendanceTimestamp(
  proposedValue: string,
  workDate?: string | null
): string {
  const trimmed = String(proposedValue ?? '').trim()
  if (!trimmed || trimmed.includes('T') || !workDate || !isValidIsoDate(workDate)) {
    return trimmed
  }
  const match = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(trimmed)
  if (!match) return trimmed
  const h = Number(match[1])
  const m = Number(match[2])
  const s = match[3] ? Number(match[3]) : 0
  if (h < 0 || h > 23 || m < 0 || m > 59 || s < 0 || s > 59) return trimmed
  const dt = new Date(`${workDate}T00:00:00.000Z`)
  dt.setUTCHours(h, m, s, 0)
  return dt.toISOString()
}

/**
 * Computes net worked hours from clock_in/clock_out minus any valid break interval
 * (break_start..break_end), rounded to 2 decimal places — consistent with lib/payroll.ts.
 */
export function computeAttendanceTotalHours(record: {
  clock_in?: string | null
  clock_out?: string | null
  break_start?: string | null
  break_end?: string | null
}): number | null {
  if (!record.clock_in || !record.clock_out) return null
  const inMs = new Date(record.clock_in).getTime()
  const outMs = new Date(record.clock_out).getTime()
  if (!Number.isFinite(inMs) || !Number.isFinite(outMs) || outMs < inMs) return null

  let breakMs = 0
  if (record.break_start && record.break_end) {
    const bs = new Date(record.break_start).getTime()
    const be = new Date(record.break_end).getTime()
    if (Number.isFinite(bs) && Number.isFinite(be) && be > bs) {
      breakMs = be - bs
    }
  }

  const netMs = Math.max(0, outMs - inMs - breakMs)
  return roundDays(netMs / 3_600_000)
}
