import { supabaseAdmin } from '@/lib/supabase/admin'
import { getIstDateString } from '@/lib/payroll'

export interface SyncableJobTerms {
  role_title?: string | null
  casual_leaves?: number | null
  holiday_leaves?: number | null
  medical_leaves?: number | null
  leaves_per_year?: number | null
  leaves_total?: number | null
  leaves_per_month?: number | null
}

/**
 * Syncs an employee's assigned job title (`designation`) and annual leave entitlement into
 * Supabase 1 (`user_profiles.designation` and `leave_balances`).
 * Strictly uses live SB1 columns (`designation`, `total`, `used`, `year`, `leave_type`).
 */
export async function syncJobAssignmentToSupabase1(
  userId: string,
  terms: SyncableJobTerms
): Promise<{ syncedJobTitle: boolean; syncedLeaveAllowance: boolean }> {
  let syncedJobTitle = false
  let syncedLeaveAllowance = false

  if (terms.role_title) {
    try {
      const { error } = await (supabaseAdmin as any)
        .from('user_profiles')
        .update({ designation: terms.role_title })
        .eq('id', userId)
      if (!error) syncedJobTitle = true
    } catch {
      // Non-fatal
    }
  }

  const istYear = Number(getIstDateString().slice(0, 4))

  const categoryPairs: Array<{ dbType: 'personal' | 'annual' | 'sick'; val: number | null }> = [
    {
      dbType: 'personal',
      val: terms.casual_leaves != null && Number.isFinite(Number(terms.casual_leaves)) ? Number(terms.casual_leaves) : null,
    },
    {
      dbType: 'annual',
      val:
        terms.holiday_leaves != null && Number.isFinite(Number(terms.holiday_leaves))
          ? Number(terms.holiday_leaves)
          : terms.leaves_per_year != null && Number.isFinite(Number(terms.leaves_per_year))
          ? Number(terms.leaves_per_year)
          : terms.leaves_total != null && Number.isFinite(Number(terms.leaves_total))
          ? Number(terms.leaves_total)
          : null,
    },
    {
      dbType: 'sick',
      val: terms.medical_leaves != null && Number.isFinite(Number(terms.medical_leaves)) ? Number(terms.medical_leaves) : null,
    },
  ]

  for (const item of categoryPairs) {
    if (item.val === null || item.val <= 0) continue
    try {
      const { data: existingBal } = await supabaseAdmin
        .from('leave_balances')
        .select('id')
        .eq('user_id', userId)
        .eq('leave_type', item.dbType as any)
        .eq('year', istYear)
        .maybeSingle()

      if (existingBal?.id) {
        const { error } = await supabaseAdmin
          .from('leave_balances')
          .update({ total: item.val })
          .eq('id', existingBal.id)
        if (!error) syncedLeaveAllowance = true
      } else {
        const { error } = await (supabaseAdmin as any).from('leave_balances').insert({
          user_id: userId,
          leave_type: item.dbType as any,
          year: istYear,
          total: item.val,
          used: 0,
        })
        if (!error) syncedLeaveAllowance = true
      }
    } catch {
      // Non-fatal if leave_balances has different constraints
    }
  }

  return { syncedJobTitle, syncedLeaveAllowance }
}
