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
