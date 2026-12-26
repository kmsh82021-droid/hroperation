import { NextResponse, type NextRequest } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { getSupabase2Admin } from '@/lib/supabase/admin2'
import { getMongoDb } from '@/lib/mongodb'
import { getServerAccessContext, listAllStaffAccessMap } from '@/lib/rbac-server'
import { isFounderEmail } from '@/lib/rbac'
import { loadAllHierarchyNodes } from '@/lib/hierarchy-server'
import {
  computeUserEfficiency,
  getCompletedAttendanceDates,
  isSubjectToDailyTaskRules,
} from '@/lib/efficiency-engine'
import { formatHierarchyShortBadge } from '@/lib/hierarchy-engine'
import type { SubTaskDoc } from '@/app/api/subtasks/route'
import { listAttendanceDaysForUser, listAttendanceDaysForUsers } from '@/lib/attendance-monthly-mongo'

export async function GET(request: NextRequest) {
  const caller = await getServerAccessContext()
  if (!caller) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const user = caller.user
  const selfOnly = caller.access.accessLevel === 'intern'

  const sb2 = getSupabase2Admin()
  if (!sb2) {
    return NextResponse.json({ error: 'Supabase 2 is not configured.' }, { status: 500 })
  }

  const now = new Date()
  const defaultMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
  const monthParam = new URL(request.url).searchParams.get('month')?.trim() || defaultMonth
  const [yearStr, monthStr] = monthParam.split('-')
  const year = Number(yearStr) || now.getFullYear()
  const month = Number(monthStr) || now.getMonth() + 1

  const monthStart = `${year}-${String(month).padStart(2, '0')}-01`
  const lastDay = new Date(year, month, 0).getDate()
  const monthEnd = `${year}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`
  const todayStr = now.toISOString().split('T')[0]

  const db = await getMongoDb()

  const profilesQuery = supabaseAdmin
    .from('user_profiles')
    .select('id, email, full_name, display_name, is_active')
    .eq('is_active', true)
  const tasksQuery = sb2
    .from('employee_tasks')
    .select('*')
    .lte('start_date', monthEnd)
    .gte('due_date', monthStart)

  const [
    { data: profiles },
    { data: tasks, error: tasksErr },
    { data: attRows },
    subTasksArr,
    hierarchyState,
    staffAccess,
  ] = await Promise.all([
    selfOnly ? profilesQuery.eq('id', user.id) : profilesQuery,
    selfOnly ? tasksQuery.eq('assigned_to', user.id) : tasksQuery,
    (selfOnly
      ? listAttendanceDaysForUser(user.id, { startDate: monthStart, endDate: monthEnd, order: 'asc' })
      : listAttendanceDaysForUsers({ startDate: monthStart, endDate: monthEnd, order: 'asc' })
    ).then((data) => ({ data })),
    db
      .collection<SubTaskDoc>('hr_sub_tasks')
      .find(
        selfOnly
          ? { user_id: user.id, target_date: { $gte: monthStart, $lte: monthEnd } }
          : { target_date: { $gte: monthStart, $lte: monthEnd } },
        { projection: { _id: 0 } }
      )
      .toArray()
      .catch(() => [] as SubTaskDoc[]),
    loadAllHierarchyNodes(),
    listAllStaffAccessMap(),
  ])

  if (tasksErr) {
    return NextResponse.json(
      {
        error:
          tasksErr.code === 'PGRST205'
            ? 'employee_tasks table not created yet in Supabase 2.'
            : tasksErr.message,
      },
      { status: 500 }
    )
  }

  const allTasks = (tasks || []) as any[]
  const allAtt = (attRows || []) as Array<{
    user_id: string
    work_date: string
    clock_in: string | null
    clock_out: string | null
  }>

  const attByUser = new Map<string, typeof allAtt>()
  for (const a of allAtt) {
    if (!attByUser.has(a.user_id)) attByUser.set(a.user_id, [])
    attByUser.get(a.user_id)!.push(a)
  }

  const tasksByUser = new Map<string, any[]>()
  for (const t of allTasks) {
    if (!tasksByUser.has(t.assigned_to)) tasksByUser.set(t.assigned_to, [])
    tasksByUser.get(t.assigned_to)!.push(t)
  }

  const subByUser = new Map<string, SubTaskDoc[]>()
  for (const s of subTasksArr) {
    if (!subByUser.has(s.user_id)) subByUser.set(s.user_id, [])
    subByUser.get(s.user_id)!.push(s)
  }

  const leaderboard = (profiles || []).map((p: any) => {
    const userTasks = tasksByUser.get(p.id) ?? []
    const userAtt = attByUser.get(p.id) ?? []
    const userSub = subByUser.get(p.id) ?? []
    const node = hierarchyState.nodesByUser.get(p.id)
    const hLevel = node?.hierarchyLevel ?? 0
    const isFounder = isFounderEmail(p.email) || Boolean(node?.isFounder)
    const accLevel = staffAccess.accessByUserId.get(p.id)?.accessLevel ?? 'employee'

    const eff = computeUserEfficiency({
      hierarchyLevel: hLevel,
      accessLevel: accLevel,
      isFounder,
      attendanceRows: userAtt,
      assignedTasks: userTasks,
      dailySubTasks: userSub.map((s) => ({
        id: s.id,
        target_date: s.target_date || s.created_at.slice(0, 10),
        plan_approval_status: s.plan_approval_status || 'approved',
        completion_verified: s.completion_verified ?? null,
      })),
    })

    const completed = userTasks.filter((t) => t.status === 'completed').length
    const pendingReview = userTasks.filter((t) => t.status === 'submitted').length
    const missed = userTasks.filter(
      (t) => t.status !== 'completed' && t.status !== 'submitted' && t.due_date < todayStr
    ).length
    const inProgress = Math.max(0, userTasks.length - completed - pendingReview - missed)

    return {
      userId: p.id,
      name: p.display_name || p.full_name || p.email.split('@')[0],
      email: p.email,
      hierarchyBadge: formatHierarchyShortBadge(hLevel, isFounder),
      usesDailySubtasks: isSubjectToDailyTaskRules({
        hierarchyLevel: hLevel,
        accessLevel: accLevel,
        isFounder,
      }),
      presentDaysCount: eff.presentDaysCount,
      hasAttendanceToCalculate: eff.hasAttendanceToCalculate,
      assigned: userTasks.length,
      completed,
      assignedWeight: eff.assignedTaskPointsPossible,
      completedWeight: eff.assignedTaskPointsEarned,
      assignedTaskEfficiency: eff.assignedTaskEfficiency,
      dailyTasksTotal: eff.dailyTasksTotalOnPresentDays,
      dailyTasksApproved: eff.dailyTasksApprovedCompleted,
      dailyTaskEfficiency: eff.dailyTaskEfficiency,
      pendingReview,
      inProgress,
      missed,
      efficiency: eff.overallEfficiency ?? 0,
      efficiencyStatus: eff.hasAttendanceToCalculate ? 'calculated' : 'no_attendance',
    }
  })

  leaderboard.sort(
    (a, b) =>
      Number(b.hasAttendanceToCalculate) - Number(a.hasAttendanceToCalculate) ||
      b.efficiency - a.efficiency ||
      b.completedWeight - a.completedWeight ||
      a.name.localeCompare(b.name)
  )

  // Daily series strictly across days where at least 1 employee had completed attendance (clock_in && clock_out)
  const presentUsersByDate = new Map<string, Set<string>>()
  for (const [uid, rows] of attByUser.entries()) {
    for (const d of getCompletedAttendanceDates(rows)) {
      if (!presentUsersByDate.has(d)) presentUsersByDate.set(d, new Set())
      presentUsersByDate.get(d)!.add(uid)
    }
  }

  const dailySeries: Array<{
    day: string
    assigned: number
    completed: number
    assignedWeight: number
    completedWeight: number
    efficiency: number
  }> = []

  let cumAssignedWeight = 0
  let cumCompletedWeight = 0

  for (let d = 1; d <= lastDay; d++) {
    const dateKey = `${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`
    const presentSet = presentUsersByDate.get(dateKey) ?? new Set<string>()
    const dayTasks = allTasks.filter(
      (t) => presentSet.has(t.assigned_to) && (t.start_date || t.due_date) <= dateKey && t.due_date >= dateKey
    )
    const dayCompletedTasks = dayTasks.filter((t) => t.status === 'completed')
    const getW = (t: any) => {
      const w = Number(t.weight)
      return Number.isFinite(w) && w >= 1 && w <= 10 ? w : 5
    }
    const dayAssignedW = dayTasks.reduce((s, t) => s + getW(t), 0)
    const dayCompletedW = dayCompletedTasks.reduce((s, t) => s + getW(t), 0)
    cumAssignedWeight += dayAssignedW
    cumCompletedWeight += dayCompletedW

    if (dateKey <= todayStr) {
      dailySeries.push({
        day: `${d}`,
        assigned: dayTasks.length,
        completed: dayCompletedTasks.length,
        assignedWeight: dayAssignedW,
        completedWeight: dayCompletedW,
        efficiency:
          cumAssignedWeight > 0 ? Math.round((cumCompletedWeight / cumAssignedWeight) * 100) : 0,
      })
    }
  }

  const eligibleRows = leaderboard.filter((r) => r.hasAttendanceToCalculate && r.efficiency > 0)
  const teamEfficiency =
    eligibleRows.length > 0
      ? Math.round(
          (eligibleRows.reduce((s, r) => s + r.efficiency, 0) / eligibleRows.length) * 10
        ) / 10
      : 0

  return NextResponse.json({
    month: `${year}-${String(month).padStart(2, '0')}`,
    selfOnly,
    summary: {
      totalAssigned: allTasks.length,
      totalCompleted: allTasks.filter((t) => t.status === 'completed').length,
      totalAssignedWeight: leaderboard.reduce((s, r) => s + r.assignedWeight, 0),
      totalCompletedWeight: leaderboard.reduce((s, r) => s + r.completedWeight, 0),
      teamEfficiency,
      pendingReview: allTasks.filter((t) => t.status === 'submitted').length,
    },
    leaderboard,
    dailySeries,
  })
}
