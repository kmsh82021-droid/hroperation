import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { getServerAccessContext } from '@/lib/rbac-server'
import { isFounderEmail } from '@/lib/rbac'
import { getMongoDb } from '@/lib/mongodb'
import { getIstDateString } from '@/lib/payroll'
import { addUtcDays } from '@/lib/absconding-engine'
import {
  MAX_CREDITED_DAILY_HOURS,
  MIN_FULL_DAY_HOURS,
} from '@/lib/indian-festive-holidays'
import { loadAllHierarchyNodes } from '@/lib/hierarchy-server'
import {
  listAttendanceDaysForUser,
  upsertMonthlyAttendanceDay,
} from '@/lib/attendance-monthly-mongo'
import {
  evaluateEmployeeClockOutGate,
  getNextScheduledWorkDate,
} from '@/lib/efficiency-engine'
import type { SubTaskDoc } from '@/app/api/subtasks/route'

export const dynamic = 'force-dynamic'

export async function POST() {
  const caller = await getServerAccessContext()
  if (!caller) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const todayIst = getIstDateString()
  // Support IST date, UTC date, and yesterday IST (for cross-midnight flexible shifts like 3:00 PM -> 12:00 AM)
  const yesterdayIst = addUtcDays(todayIst, -1)
  const todayUtc = new Date().toISOString().slice(0, 10)

  const candidateDates = Array.from(new Set([todayIst, yesterdayIst, todayUtc])).sort()
  const [attRows, { data: schedRow }, { data: approverRow }, hierarchyState] =
    await Promise.all([
      listAttendanceDaysForUser(caller.userId, {
        startDate: candidateDates[0],
        endDate: candidateDates[candidateDates.length - 1],
        order: 'desc',
      }),
      supabaseAdmin
        .from('work_schedules')
        .select('work_days')
        .eq('user_id', caller.userId)
        .maybeSingle(),
      supabaseAdmin
        .from('user_approvers')
        .select('approver_id')
        .eq('user_id', caller.userId)
        .limit(1)
        .maybeSingle(),
      loadAllHierarchyNodes(),
    ])

  const nowMs = Date.now()
  const activeRec = attRows.find((r) => {
    if (!r.clock_in || r.clock_out) return false
    if (r.work_date === todayIst || r.work_date === todayUtc) return true
    // Allow cross-midnight clock-out if yesterday's flexible shift started within the last 18 hours
    const inMs = new Date(r.clock_in).getTime()
    return Number.isFinite(inMs) && nowMs - inMs <= 18 * 3_600_000
  })
  if (!activeRec) {
    return NextResponse.json(
      { error: 'No open clock-in record found for today.' },
      { status: 400 }
    )
  }

  const callerNode = hierarchyState.nodesByUser.get(caller.userId)
  const tomorrowWorkDate = getNextScheduledWorkDate(
    activeRec.work_date || todayIst,
    (schedRow as { work_days?: string[] } | null)?.work_days ?? null
  )

  const db = await getMongoDb()
  const tomorrowTasks = await db
    .collection<SubTaskDoc>('hr_sub_tasks')
    .find(
      { user_id: caller.userId, target_date: tomorrowWorkDate },
      { projection: { _id: 0, title: 1, plan_approval_status: 1, rejection_reason: 1 } }
    )
    .toArray()

  const gate = evaluateEmployeeClockOutGate({
    hierarchyLevel: callerNode?.hierarchyLevel ?? 0,
    accessLevel: caller.access.accessLevel,
    isFounder: isFounderEmail(caller.email),
    hasManager: Boolean((approverRow as { approver_id?: string } | null)?.approver_id),
    todayWorkDate: activeRec.work_date || todayIst,
    tomorrowWorkDate,
    tomorrowTasks: tomorrowTasks.map((t) => ({
      title: t.title,
      plan_approval_status: t.plan_approval_status || 'pending',
      rejection_reason: t.rejection_reason ?? null,
    })),
  })

  if (!gate.allowed) {
    return NextResponse.json(
      {
        error: gate.reason,
        needsTomorrowTasks: true,
        tomorrowWorkDate,
      },
      { status: 403 }
    )
  }

  const now = new Date()
  const nowIso = now.toISOString()
  let totalHours = 0
  if (activeRec.clock_in) {
    const inMs = new Date(activeRec.clock_in).getTime()
    let workedMs = now.getTime() - inMs
    if (activeRec.break_start && activeRec.break_end) {
      workedMs -=
        new Date(activeRec.break_end).getTime() - new Date(activeRec.break_start).getTime()
    }
    totalHours = Math.max(0, workedMs / 3_600_000)
  }

  // Cap credited daily hours at 9.0h; < 8.5h does not qualify as a full day
  const creditedHours = Math.min(MAX_CREDITED_DAILY_HOURS, totalHours)
  const attendanceStatus = creditedHours >= MIN_FULL_DAY_HOURS ? 'present' : 'half_day'

  try {
    await upsertMonthlyAttendanceDay({
      user_id: caller.userId,
      work_date: activeRec.work_date,
      clock_out: nowIso,
      status: attendanceStatus,
      total_hours: Number(creditedHours.toFixed(2)),
    })
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to save clock-out' },
      { status: 500 }
    )
  }

  return NextResponse.json({
    success: true,
    clock_out: nowIso,
    total_hours: Number(creditedHours.toFixed(2)),
    raw_hours: Number(totalHours.toFixed(2)),
    is_full_day: creditedHours >= MIN_FULL_DAY_HOURS,
  })
}
