export const dynamic = 'force-dynamic'

import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { extractLeaveYear, roundDays } from '@/lib/leave-balance'

// Vercel Cron: runs automatically on Jan 1st at 00:05 UTC
// Schedule set in vercel.json.
// Live SB1 schema stores ONLY `leave_balances(user_id, leave_type, year, total, used)`.
// Base annual entitlement is rolled forward into `toYear.total`, while carry-forward
// is computed dynamically from `fromYear` remaining (capped by `auth.users.user_metadata.max_carry_forward`)
// so carry-over never double-counts or compounds.

export async function GET(request: Request) {
  // Verify the request is from Vercel Cron (or a secure internal call)
  const authHeader = request.headers.get('authorization')
  if (!process.env.CRON_SECRET || authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const now = new Date()
  // Rollover: previous year -> current year
  const fromYear = now.getFullYear() - 1
  const toYear = now.getFullYear()

  try {
    const [{ data: balances, error: balErr }, { data: existingToYearRows }, { data: pendingReqs }] =
      await Promise.all([
        supabaseAdmin
          .from('leave_balances')
          .select('user_id, total, used')
          .eq('leave_type', 'annual')
          .eq('year', fromYear),
        supabaseAdmin
          .from('leave_balances')
          .select('user_id, used')
          .eq('leave_type', 'annual')
          .eq('year', toYear),
        supabaseAdmin
          .from('leave_requests')
          .select('user_id, days_count, start_date')
          .eq('leave_type', 'annual')
          .eq('status', 'pending')
          .gte('start_date', `${fromYear}-01-01`)
          .lte('start_date', `${fromYear}-12-31`),
      ])

    if (balErr || !balances || balances.length === 0) {
      console.log(`[cron/year-end-rollover] No annual balances for ${fromYear}`)
      return NextResponse.json({ success: true, count: 0, message: `No data for ${fromYear}` })
    }

    const existingUsedMap = new Map(
      (existingToYearRows ?? []).map((r: { user_id: string; used: number }) => [r.user_id, Number(r.used ?? 0)])
    )
    const pendingByUser = new Map<string, number>()
    for (const r of pendingReqs ?? []) {
      if (extractLeaveYear(r.start_date) !== fromYear) continue
      const days = Number(r.days_count ?? 0)
      if (Number.isFinite(days) && days > 0) {
        pendingByUser.set(r.user_id, roundDays((pendingByUser.get(r.user_id) ?? 0) + days))
      }
    }

    let count = 0
    for (const b of balances as Array<{ user_id: string; total: number; used: number }>) {
      const baseTotal = Number(b.total ?? 0)
      const { error } = await supabaseAdmin.from('leave_balances').upsert(
        {
          user_id: b.user_id,
          leave_type: 'annual',
          year: toYear,
          total: baseTotal,
          used: existingUsedMap.get(b.user_id) ?? 0,
        },
        { onConflict: 'user_id,leave_type,year' }
      )

      if (!error) count++
      else console.error(`[cron] Rollover failed for user ${b.user_id}:`, error)
    }

    console.log(
      `[cron/year-end-rollover] Rolled over ${count}/${balances.length} employees from ${fromYear} to ${toYear} (${pendingByUser.size} with pending prior-year requests)`
    )
    return NextResponse.json({ success: true, count, fromYear, toYear })
  } catch (err) {
    console.error('[cron/year-end-rollover] Error:', err)
    return NextResponse.json({ error: 'Internal error' }, { status: 500 })
  }
}
