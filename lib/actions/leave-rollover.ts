'use server'

import { supabaseAdmin } from '@/lib/supabase/admin'
import { revalidatePath } from 'next/cache'
import { getServerAccessContext } from '@/lib/rbac-server'
import { canManageLeaveAllowances } from '@/lib/rbac'
import {
  computeAnnualCarryForward,
  extractCarryConfig,
  extractLeaveYear,
  roundDays,
} from '@/lib/leave-balance'
import { listAllAuthUsers } from '@/lib/leave-balance-server'

// ── Auth helper ──────────────────────────────────────────────

async function requireLeaveAllowanceManager(): Promise<{ ok: boolean; error?: string }> {
  const ctx = await getServerAccessContext()
  if (!ctx) return { ok: false, error: 'Not authenticated' }
  if (!canManageLeaveAllowances(ctx.access.accessLevel)) {
    return { ok: false, error: 'HR Admin, Director, Admin, Founder, or Accounts access required' }
  }
  return { ok: true }
}

// ── Public actions ───────────────────────────────────────────

export interface RolloverPreviewRow {
  userId: string
  name: string
  email: string
  currentTotal: number
  used: number
  pending: number
  remaining: number
  cap: number
  willCarry: number
  nextYearBase: number
  nextYearTotal: number
  alreadyExists: boolean
}

export async function previewYearEndRollover(fromYear: number): Promise<{
  rows: RolloverPreviewRow[]
  toYear: number
  error?: string
}> {
  const auth = await requireLeaveAllowanceManager()
  if (!auth.ok) return { rows: [], toYear: fromYear + 1, error: auth.error }

  const toYear = fromYear + 1

  // Live SB1 schema: leave_balances has ONLY `total` and `used` (no `pending` or `carried_forward`);
  // pending is computed dynamically from `leave_requests(status='pending')` and `max_carry_forward`
  // lives in `auth.users.user_metadata`.
  const [{ data: balances, error: balErr }, { data: nextYearRows }, { data: pendingReqs }, authUsers] =
    await Promise.all([
      supabaseAdmin
        .from('leave_balances')
        .select('user_id, total, used')
        .eq('leave_type', 'annual')
        .eq('year', fromYear),
      supabaseAdmin
        .from('leave_balances')
        .select('user_id')
        .eq('leave_type', 'annual')
        .eq('year', toYear),
      supabaseAdmin
        .from('leave_requests')
        .select('user_id, days_count, start_date')
        .eq('leave_type', 'annual')
        .eq('status', 'pending')
        .gte('start_date', `${fromYear}-01-01`)
        .lte('start_date', `${fromYear}-12-31`),
      listAllAuthUsers(),
    ])

  if (balErr) {
    return { rows: [], toYear, error: balErr.message }
  }

  if (!balances || balances.length === 0) {
    return { rows: [], toYear, error: `No annual leave records found for ${fromYear}` }
  }

  const nextYearSet = new Set((nextYearRows ?? []).map((r: { user_id: string }) => r.user_id))

  const pendingByUser = new Map<string, number>()
  for (const r of pendingReqs ?? []) {
    if (extractLeaveYear(r.start_date) !== fromYear) continue
    const days = Number(r.days_count ?? 0)
    if (Number.isFinite(days) && days > 0) {
      pendingByUser.set(r.user_id, roundDays((pendingByUser.get(r.user_id) ?? 0) + days))
    }
  }

  const maxCarryByUser = new Map<string, number>()
  for (const u of authUsers) {
    maxCarryByUser.set(u.id, extractCarryConfig(u.user_metadata ?? null).maxCarryForward)
  }

  const userIds = balances.map((b: { user_id: string }) => b.user_id)
  const { data: profiles } = await supabaseAdmin
    .from('user_profiles')
    .select('id, full_name, email')
    .in('id', userIds)
    .order('full_name')

  const profileMap = new Map(
    (profiles ?? []).map((p: { id: string; full_name: string | null; email: string | null }) => [p.id, p])
  )

  const rows: RolloverPreviewRow[] = []

  for (const b of balances as Array<{ user_id: string; total: number; used: number }>) {
    const profile = profileMap.get(b.user_id)
    if (!profile) continue

    const currentTotal = Number(b.total ?? 0)
    const used = Number(b.used ?? 0)
    const pending = pendingByUser.get(b.user_id) ?? 0
    const cap = maxCarryByUser.get(b.user_id) ?? 5
    const remaining = Math.max(0, roundDays(currentTotal - used - pending))
    const willCarry = computeAnnualCarryForward({
      lastYearBalance: { total: currentTotal, used },
      lastYearPendingDays: pending,
      maxCarryForward: cap,
    })
    // In live SB1, `leave_balances.total` stores the base annual allowance; carry-over
    // is computed dynamically from `fromYear` remaining so it never double-counts or compounds.
    const nextYearBase = currentTotal
    const nextYearTotal = roundDays(nextYearBase + willCarry)

    rows.push({
      userId: b.user_id,
      name: profile.full_name ?? profile.email ?? 'Unknown',
      email: profile.email ?? '',
      currentTotal,
      used,
      pending,
      remaining,
      cap,
      willCarry,
      nextYearBase,
      nextYearTotal,
      alreadyExists: nextYearSet.has(b.user_id),
    })
  }

  rows.sort((a, b) => a.name.localeCompare(b.name))
  return { rows, toYear }
}

export async function runYearEndRollover(
  fromYear: number
): Promise<{ success: boolean; error?: string; count?: number }> {
  const auth = await requireLeaveAllowanceManager()
  if (!auth.ok) return { success: false, error: auth.error }

  const { rows, error } = await previewYearEndRollover(fromYear)
  if (error) return { success: false, error }

  const toYear = fromYear + 1

  // Preserve `used` if a balance row already exists for `toYear`
  const { data: existingToYearRows } = await supabaseAdmin
    .from('leave_balances')
    .select('user_id, used')
    .eq('leave_type', 'annual')
    .eq('year', toYear)

  const existingUsedMap = new Map(
    (existingToYearRows ?? []).map((r: { user_id: string; used: number }) => [r.user_id, Number(r.used ?? 0)])
  )

  let count = 0

  for (const row of rows) {
    // Live SB1 columns only: `total` stores base annual entitlement (carry-over is computed
    // dynamically from `fromYear`), preserving any `used` days already recorded in `toYear`.
    const { error: upsertError } = await supabaseAdmin.from('leave_balances').upsert(
      {
        user_id: row.userId,
        leave_type: 'annual',
        year: toYear,
        total: row.nextYearBase,
        used: existingUsedMap.get(row.userId) ?? 0,
      },
      { onConflict: 'user_id,leave_type,year' }
    )

    if (upsertError) {
      console.error(`Rollover failed for ${row.name}:`, upsertError)
    } else {
      count++
    }
  }

  revalidatePath('/admin/leave')
  revalidatePath('/leave')
  revalidatePath('/')
  return { success: true, count }
}
