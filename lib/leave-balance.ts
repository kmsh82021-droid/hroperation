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
  return Math.round(total * 100) / 100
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
    const remaining = Math.max(0, lyTotal - lyUsed - lyPending)
    return Math.min(remaining, maxCarry)
  }
  return parseFiniteNonNegative(params.manualCarryForwardDays, 0)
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
  const raw = Math.round((baseTotal + carry - used - pending) * 100) / 100
  return params.clampZero === false ? raw : Math.max(0, raw)
}
