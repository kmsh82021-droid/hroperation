import { supabaseAdmin } from '@/lib/supabase/admin'
import { getIstDateString } from '@/lib/payroll'

export interface SyncableJobTerms {
  role_title?: string | null
  leaves_per_year?: number | null
  leaves_total?: number | null
  leaves_per_month?: number | null
}

/**
 * Syncs an employee's assigned job title and annual leave entitlement into
 * Supabase 1 (`user_profiles.job_title` and `leave_balances`).
 * Safe to call both at hiring/assignment time and during auto-bind on first login.
 */
export async function syncJobAssignmentToSupabase1(
  userId: string,
  terms: SyncableJobTerms
): Promise<{ syncedJobTitle: boolean; syncedLeaveAllowance: boolean }> {
  let syncedJobTitle = false
  let syncedLeaveAllowance = false

  if (terms.role_title) {
    try {
      const { error } = await supabaseAdmin
        .from('user_profiles')
        .update({ job_title: terms.role_title })
        .eq('id', userId)
      if (!error) syncedJobTitle = true
    } catch {
      // Non-fatal
    }
  }

  const leavesPerYear =
    terms.leaves_per_year != null && Number.isFinite(Number(terms.leaves_per_year))
      ? Number(terms.leaves_per_year)
      : null
  const leavesTotal =
    terms.leaves_total != null && Number.isFinite(Number(terms.leaves_total))
      ? Number(terms.leaves_total)
      : null
  const leavesPerMonth =
    terms.leaves_per_month != null && Number.isFinite(Number(terms.leaves_per_month))
      ? Number(terms.leaves_per_month)
      : null

  const allowanceToSync =
    leavesPerYear ?? leavesTotal ?? (leavesPerMonth != null ? leavesPerMonth * 12 : null)

  if (allowanceToSync !== null && allowanceToSync >= 0) {
    try {
      const istYear = Number(getIstDateString().slice(0, 4))
      const { data: existingBal } = await supabaseAdmin
        .from('leave_balances')
        .select('id')
        .eq('user_id', userId)
        .eq('leave_type', 'annual' as any)
        .eq('year', istYear)
        .maybeSingle()

      if (existingBal?.id) {
        const { error } = await supabaseAdmin
          .from('leave_balances')
          .update({ total: allowanceToSync })
          .eq('id', existingBal.id)
        if (!error) syncedLeaveAllowance = true
      } else {
        const { error } = await supabaseAdmin.from('leave_balances').insert({
          user_id: userId,
          leave_type: 'annual' as any,
          year: istYear,
          total: allowanceToSync,
          used: 0,
          pending: 0,
          carried_forward: 0,
        })
        if (!error) syncedLeaveAllowance = true
      }
    } catch {
      // Non-fatal if leave_balances has different constraints
    }
  }

  return { syncedJobTitle, syncedLeaveAllowance }
}
