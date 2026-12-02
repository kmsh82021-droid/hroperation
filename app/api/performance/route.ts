import { NextResponse, type NextRequest } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { getSupabase2Admin } from '@/lib/supabase/admin2'

export async function GET(request: NextRequest) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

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

  const [{ data: profiles }, { data: tasks, error: tasksErr }] = await Promise.all([
    supabaseAdmin
      .from('user_profiles')
      .select('id, email, full_name, display_name, is_active')
      .eq('is_active', true),
    sb2
      .from('employee_tasks')
      .select('id, assigned_to, assigned_to_name, assigned_to_email, status, start_date, due_date, completed_at')
      .gte('due_date', monthStart)
      .lte('due_date', monthEnd),
  ])

  if (tasksErr) {
    return NextResponse.json(
      {
        error:
          tasksErr.code === 'PGRST205'
            ? 'employee_tasks table not created yet in Supabase 2. Run supabase/migrations/20261202_supabase2_employee_tasks.sql in Supabase 2 SQL Editor.'
            : tasksErr.message,
      },
      { status: 500 }
    )
  }

  const allTasks = tasks || []
  const byUser = new Map<
    string,
    {
      userId: string
      name: string
      email: string
      assigned: number
      completed: number
      pendingReview: number
      inProgress: number
      missed: number
      efficiency: number
    }
  >()

  for (const p of profiles || []) {
    byUser.set(p.id, {
      userId: p.id,
      name: p.display_name || p.full_name || p.email.split('@')[0],
      email: p.email,
      assigned: 0,
      completed: 0,
      pendingReview: 0,
      inProgress: 0,
      missed: 0,
      efficiency: 0,
    })
  }

  for (const t of allTasks) {
    if (!byUser.has(t.assigned_to)) {
      byUser.set(t.assigned_to, {
        userId: t.assigned_to,
        name: t.assigned_to_name || t.assigned_to_email?.split('@')[0] || 'Employee',
        email: t.assigned_to_email || '',
        assigned: 0,
        completed: 0,
        pendingReview: 0,
        inProgress: 0,
        missed: 0,
        efficiency: 0,
      })
    }

    const row = byUser.get(t.assigned_to)!
    row.assigned += 1
    if (t.status === 'completed') {
      row.completed += 1
    } else if (t.status === 'submitted') {
      row.pendingReview += 1
    } else if (t.due_date < todayStr) {
      row.missed += 1
    } else {
      row.inProgress += 1
    }
  }

  const leaderboard = Array.from(byUser.values())
    .map((r) => ({
      ...r,
      efficiency: r.assigned > 0 ? Math.round((r.completed / r.assigned) * 1000) / 10 : 0,
    }))
    .sort((a, b) => b.efficiency - a.efficiency || b.completed - a.completed || a.name.localeCompare(b.name))

  // Daily trend series for the month (assigned due that day vs completed)
  const dailySeries: Array<{ day: string; assigned: number; completed: number; efficiency: number }> = []
  let cumAssigned = 0
  let cumCompleted = 0
  for (let d = 1; d <= lastDay; d++) {
    const dateKey = `${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`
    const dayTasks = allTasks.filter((t) => t.due_date === dateKey)
    const dayCompleted = dayTasks.filter((t) => t.status === 'completed').length
    cumAssigned += dayTasks.length
    cumCompleted += dayCompleted
    if (dateKey <= todayStr || dayTasks.length > 0) {
      dailySeries.push({
        day: `${d}`,
        assigned: dayTasks.length,
        completed: dayCompleted,
        efficiency: cumAssigned > 0 ? Math.round((cumCompleted / cumAssigned) * 100) : 0,
      })
    }
  }

  const totalAssigned = allTasks.length
  const totalCompleted = allTasks.filter((t) => t.status === 'completed').length
  const teamEfficiency =
    totalAssigned > 0 ? Math.round((totalCompleted / totalAssigned) * 1000) / 10 : 0

  return NextResponse.json({
    month: `${year}-${String(month).padStart(2, '0')}`,
    summary: {
      totalAssigned,
      totalCompleted,
      teamEfficiency,
      pendingReview: allTasks.filter((t) => t.status === 'submitted').length,
    },
    leaderboard,
    dailySeries,
  })
}
