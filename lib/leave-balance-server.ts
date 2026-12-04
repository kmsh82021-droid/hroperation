// ============================================================
// Server-side Leave Balance Loader (Live SB1 Schema Safe)
// NEVER queries dropped columns (`leave_balances.pending`,
// `leave_balances.carried_forward`, `user_profiles.max_carry_forward`,
// `user_profiles.carry_forward_days`).
// ============================================================

import { supabaseAdmin } from '@/lib/supabase/admin'
import {
  computeAnnualCarryForward,
  computeRemainingBalance,
  extractCarryConfig,
  sumPendingDays,
} from '@/lib/leave-balance'

export interface LeaveBalanceSnapshot {
  balance: { total: number; used: number } | null
  pendingDays: number
  annualCarry: number
  effectiveTotal: number
  remaining: number
  rawRemaining: number
}

export interface EnrichedLeaveBalanceRow {
  id: string
  user_id: string
  year: number
  leave_type: string
  total: number
  used: number
  pending: number
  carried_forward: number
  created_at?: string | null
}

/**
 * Paginates `auth.admin.listUsers` so organizations with >1,000 auth users
 * never silently lose carry-forward / metadata records.
 */
export async function listAllAuthUsers(): Promise<
  Array<{ id: string; email?: string; user_metadata?: Record<string, unknown> }>
> {
  const all: Array<{ id: string; email?: string; user_metadata?: Record<string, unknown> }> = []
  const perPage = 1000
  let page = 1

  while (page <= 50) {
    const res = await supabaseAdmin.auth.admin
      .listUsers({ page, perPage })
      .catch(() => ({ data: { users: [] }, error: null }))
    const batch = res.data?.users ?? []
    for (const u of batch) {
      all.push({
        id: u.id,
        email: u.email,
        user_metadata: (u.user_metadata ?? undefined) as Record<string, unknown> | undefined,
      })
    }
    if (batch.length < perPage) break
    page += 1
  }

  return all
}

/**
 * Loads all leave balance rows for a user in `year`, enriched with
 * dynamically summed pending days (strictly scoped to `year`) and
 * live-SB1-safe `carried_forward` (computed from `year - 1` remaining
 * capped by `auth.users.user_metadata.max_carry_forward`, or manual
 * `carry_forward_days` fallback when no prior-year balance exists).
 */
export async function getUserLeaveBalancesForYear(
  userId: string,
  year: number
): Promise<{
  balances: EnrichedLeaveBalanceRow[]
  annualCarry: number
  maxCarryForward: number
}> {
  const lastYear = year - 1

  const [{ data: rawBalances }, { data: lastYearBal }, { data: pendingRows }, authUserRes] =
    await Promise.all([
      supabaseAdmin
        .from('leave_balances')
        .select('id, user_id, year, leave_type, total, used, created_at')
        .eq('user_id', userId)
        .eq('year', year)
        .order('leave_type'),
      supabaseAdmin
        .from('leave_balances')
        .select('total, used')
        .eq('user_id', userId)
        .eq('leave_type', 'annual' as any)
        .eq('year', lastYear)
        .maybeSingle(),
      supabaseAdmin
        .from('leave_requests')
        .select('leave_type, days_count, start_date, status')
        .eq('user_id', userId)
        .eq('status', 'pending')
        .gte('start_date', `${lastYear}-01-01`)
        .lte('start_date', `${year}-12-31`),
      supabaseAdmin.auth.admin.getUserById(userId).catch(() => ({ data: { user: null } })),
    ])

  const carryCfg = extractCarryConfig(
    (authUserRes?.data?.user?.user_metadata ?? null) as Record<string, unknown> | null
  )
  const lastYearPending = sumPendingDays(pendingRows, { leaveType: 'annual', year: lastYear })
  const annualCarry = computeAnnualCarryForward({
    lastYearBalance: lastYearBal,
    lastYearPendingDays: lastYearPending,
    maxCarryForward: carryCfg.maxCarryForward,
    manualCarryForwardDays: carryCfg.carryForwardDays,
  })

  const balances: EnrichedLeaveBalanceRow[] = (rawBalances ?? []).map((b: any) => ({
    id: b.id,
    user_id: b.user_id,
    year: Number(b.year ?? year),
    leave_type: String(b.leave_type),
    total: Number(b.total ?? 0),
    used: Number(b.used ?? 0),
    pending: sumPendingDays(pendingRows, { leaveType: String(b.leave_type), year }),
    carried_forward: b.leave_type === 'annual' ? annualCarry : 0,
    created_at: b.created_at ?? null,
  }))

  return { balances, annualCarry, maxCarryForward: carryCfg.maxCarryForward }
}

export async function getUserLeaveBalanceSnapshot(
  userId: string,
  leaveType: string,
  year: number
): Promise<LeaveBalanceSnapshot> {
  const isAnnual = leaveType === 'annual'
  const lastYear = year - 1

  const [{ data: balRow }, { data: pendingRows }, lastYearRes, authUserRes] = await Promise.all([
    supabaseAdmin
      .from('leave_balances')
      .select('total, used')
      .eq('user_id', userId)
      .eq('leave_type', leaveType as any)
      .eq('year', year)
      .maybeSingle(),
    supabaseAdmin
      .from('leave_requests')
      .select('leave_type, days_count, start_date, status')
      .eq('user_id', userId)
      .eq('status', 'pending')
      .gte('start_date', `${lastYear}-01-01`)
      .lte('start_date', `${year}-12-31`),
    isAnnual
      ? supabaseAdmin
          .from('leave_balances')
          .select('total, used')
          .eq('user_id', userId)
          .eq('leave_type', 'annual' as any)
          .eq('year', lastYear)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    isAnnual
      ? supabaseAdmin.auth.admin.getUserById(userId).catch(() => ({ data: { user: null } }))
      : Promise.resolve({ data: { user: null } }),
  ])

  const pendingDays = sumPendingDays(pendingRows, { leaveType, year })
  const lastYearPending = isAnnual
    ? sumPendingDays(pendingRows, { leaveType: 'annual', year: lastYear })
    : 0

  const userMetadata = (authUserRes?.data?.user?.user_metadata ?? null) as Record<string, unknown> | null
  const { maxCarryForward, carryForwardDays } = extractCarryConfig(userMetadata)

  const annualCarry = isAnnual
    ? computeAnnualCarryForward({
        lastYearBalance: lastYearRes.data,
        lastYearPendingDays: lastYearPending,
        maxCarryForward,
        manualCarryForwardDays: carryForwardDays,
      })
    : 0

  const balance = balRow
    ? { total: Number(balRow.total ?? 0), used: Number(balRow.used ?? 0) }
    : null

  const effectiveTotal = balance ? balance.total + (isAnnual ? annualCarry : 0) : 0
  const remaining = balance
    ? computeRemainingBalance({
        total: balance.total,
        used: balance.used,
        pendingDays,
        annualCarry,
        leaveType,
        clampZero: true,
      })
    : 0
  const rawRemaining = balance
    ? computeRemainingBalance({
        total: balance.total,
        used: balance.used,
        pendingDays,
        annualCarry,
        leaveType,
        clampZero: false,
      })
    : 0

  return {
    balance,
    pendingDays,
    annualCarry,
    effectiveTotal,
    remaining,
    rawRemaining,
  }
}
