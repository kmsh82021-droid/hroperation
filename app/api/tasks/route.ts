import { NextResponse, type NextRequest } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { getSupabase2Admin } from '@/lib/supabase/admin2'
import { getServerAccessContext } from '@/lib/rbac-server'

async function getTaskAuthContext() {
  const caller = await getServerAccessContext()
  if (!caller) return null

  const { data: approverRows } = await supabaseAdmin
    .from('user_approvers')
    .select('user_id, approver_id')

  const directReporteeIds = new Set<string>()
  const approversByUserId = new Map<string, Set<string>>()
  for (const row of approverRows ?? []) {
    const uid = String((row as any).user_id)
    const aid = String((row as any).approver_id)
    if (!approversByUserId.has(uid)) approversByUserId.set(uid, new Set())
    approversByUserId.get(uid)!.add(aid)
    if (aid === caller.userId) directReporteeIds.add(uid)
  }

  const level = caller.access.accessLevel
  const isGlobalExec = ['founder', 'admin', 'director'].includes(level)
  const canManage =
    isGlobalExec || level === 'hr_admin' || level === 'manager' || directReporteeIds.size > 0

  return {
    userId: caller.userId,
    email: caller.email,
    name: caller.displayName,
    accessLevel: level,
    isGlobalExec,
    canManage,
    directReporteeIds,
    approversByUserId,
  }
}

function canApproveForEmployee(
  ctx: NonNullable<Awaited<ReturnType<typeof getTaskAuthContext>>>,
  assigneeId: string
): boolean {
  const approvers = ctx.approversByUserId.get(assigneeId)
  if (approvers && approvers.size > 0) {
    // Strict: ONLY the employee's direct reporting manager(s) can approve
    return approvers.has(ctx.userId)
  }
  // Fallback only if no direct manager is assigned yet in user_approvers
  return ctx.isGlobalExec
}

export async function GET(request: NextRequest) {
  const ctx = await getTaskAuthContext()
  if (!ctx) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const sb2 = getSupabase2Admin()
  if (!sb2) {
    return NextResponse.json(
      { error: 'Supabase 2 (SUPABASE_2_URL / SUPABASE_2_SERVICE_ROLE_KEY) is not configured.' },
      { status: 500 }
    )
  }

  const url = new URL(request.url)
  const scope = url.searchParams.get('scope') || (ctx.canManage ? 'all' : 'mine')

  let query = sb2
    .from('employee_tasks')
    .select('*')
    .order('due_date', { ascending: true })
    .order('created_at', { ascending: false })

  if (scope === 'mine' || !ctx.canManage) {
    query = query.eq('assigned_to', ctx.userId)
  } else if (!ctx.isGlobalExec) {
    // Non-executive managers/HR Admins can ONLY see their own tasks + their direct reportees
    // (never tasks from other departments or other managers' teams)
    const allowedIds = Array.from(new Set([ctx.userId, ...ctx.directReporteeIds]))
    query = query.in('assigned_to', allowedIds)
  }

  const { data: tasks, error } = await query.limit(300)
  if (error) {
    return NextResponse.json(
      {
        error:
          error.code === 'PGRST205'
            ? 'employee_tasks table not created yet in Supabase 2. Run supabase/migrations/20261202_supabase2_employee_tasks.sql in Supabase 2 SQL Editor.'
            : error.message,
      },
      { status: 500 }
    )
  }

  let employees: Array<{ id: string; name: string; email: string }> = []
  if (ctx.canManage) {
    const { data: profiles } = await supabaseAdmin
      .from('user_profiles')
      .select('id, email, full_name, display_name, is_active')
      .eq('is_active', true)
      .order('full_name', { ascending: true })

    const visibleProfiles = ctx.isGlobalExec
      ? profiles ?? []
      : (profiles ?? []).filter(
          (p) => p.id === ctx.userId || ctx.directReporteeIds.has(p.id)
        )

    employees = visibleProfiles.map((p) => ({
      id: p.id,
      name: p.display_name || p.full_name || p.email,
      email: p.email,
    }))
  }

  const enrichedTasks = (tasks ?? []).map((t: any) => ({
    ...t,
    can_approve: canApproveForEmployee(ctx, t.assigned_to),
  }))

  return NextResponse.json({
    tasks: enrichedTasks,
    employees,
    canManage: ctx.canManage,
    currentUserId: ctx.userId,
  })
}

export async function POST(request: NextRequest) {
  const ctx = await getTaskAuthContext()
  if (!ctx) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!ctx.canManage) {
    return NextResponse.json({ error: 'Only Founder / Admin / Managers can assign tasks.' }, { status: 403 })
  }

  const sb2 = getSupabase2Admin()
  if (!sb2) {
    return NextResponse.json({ error: 'Supabase 2 is not configured.' }, { status: 500 })
  }

  const body = (await request.json()) as {
    title?: string
    description?: string
    assigned_to?: string
    period_type?: 'daily' | 'weekly' | 'custom'
    priority?: 'low' | 'medium' | 'high' | 'urgent'
    weight?: number
    start_date?: string
    due_date?: string
  }

  const title = body.title?.trim()
  if (!title || !body.assigned_to || !body.start_date || !body.due_date) {
    return NextResponse.json(
      { error: 'Title, assignee, start date, and close date are required.' },
      { status: 400 }
    )
  }

  if (
    !ctx.isGlobalExec &&
    body.assigned_to !== ctx.userId &&
    !ctx.directReporteeIds.has(body.assigned_to)
  ) {
    return NextResponse.json(
      { error: 'You can only assign tasks to your direct reportees.' },
      { status: 403 }
    )
  }

  const rawWeight = Number(body.weight)
  const weight = Number.isFinite(rawWeight) ? Math.min(10, Math.max(1, Math.round(rawWeight))) : 5

  const { data: assignee } = await supabaseAdmin
    .from('user_profiles')
    .select('id, email, full_name, display_name')
    .eq('id', body.assigned_to)
    .maybeSingle()

  if (!assignee) {
    return NextResponse.json({ error: 'Selected employee not found.' }, { status: 404 })
  }

  const { data, error } = await sb2
    .from('employee_tasks')
    .insert({
      title,
      description: body.description?.trim() || null,
      assigned_to: assignee.id,
      assigned_to_name: assignee.display_name || assignee.full_name || assignee.email,
      assigned_to_email: assignee.email,
      assigned_by: ctx.userId,
      assigned_by_name: ctx.name,
      period_type: body.period_type || 'daily',
      priority: body.priority || 'medium',
      weight,
      start_date: body.start_date,
      due_date: body.due_date,
      status: 'assigned',
    })
    .select()
    .single()

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  return NextResponse.json({ success: true, task: data })
}

export async function PATCH(request: NextRequest) {
  const ctx = await getTaskAuthContext()
  if (!ctx) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const sb2 = getSupabase2Admin()
  if (!sb2) {
    return NextResponse.json({ error: 'Supabase 2 is not configured.' }, { status: 500 })
  }

  const body = (await request.json()) as {
    id?: string
    action?: 'start' | 'submit' | 'approve' | 'send_back'
    submission_note?: string
    proof_url?: string
    review_note?: string
  }

  if (!body.id || !body.action) {
    return NextResponse.json({ error: 'id and action are required.' }, { status: 400 })
  }

  const { data: existing, error: fetchErr } = await sb2
    .from('employee_tasks')
    .select('*')
    .eq('id', body.id)
    .maybeSingle()

  if (fetchErr || !existing) {
    return NextResponse.json({ error: 'Task not found.' }, { status: 404 })
  }

  const now = new Date().toISOString()

  if (body.action === 'start') {
    if (existing.assigned_to !== ctx.userId) {
      return NextResponse.json(
        { error: 'Only the assigned employee can start this task.' },
        { status: 403 }
      )
    }
    const { data, error } = await sb2
      .from('employee_tasks')
      .update({ status: 'in_progress', updated_at: now })
      .eq('id', body.id)
      .select()
      .single()
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    return NextResponse.json({ success: true, task: data })
  }

  if (body.action === 'submit') {
    if (existing.assigned_to !== ctx.userId) {
      return NextResponse.json(
        { error: 'Only the assigned employee can submit this task for approval.' },
        { status: 403 }
      )
    }
    const { data, error } = await sb2
      .from('employee_tasks')
      .update({
        status: 'submitted',
        submission_note: body.submission_note?.trim() || null,
        proof_url: body.proof_url?.trim() || null,
        submitted_at: now,
        updated_at: now,
      })
      .eq('id', body.id)
      .select()
      .single()
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    return NextResponse.json({ success: true, task: data })
  }

  if (body.action === 'approve') {
    if (!canApproveForEmployee(ctx, existing.assigned_to)) {
      return NextResponse.json(
        { error: "Only the employee's direct reporting manager can approve this task." },
        { status: 403 }
      )
    }
    const { data, error } = await sb2
      .from('employee_tasks')
      .update({
        status: 'completed',
        review_note: body.review_note?.trim() || null,
        approved_by: ctx.userId,
        approved_at: now,
        completed_at: now,
        updated_at: now,
      })
      .eq('id', body.id)
      .select()
      .single()
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    return NextResponse.json({ success: true, task: data })
  }

  if (body.action === 'send_back') {
    if (!canApproveForEmployee(ctx, existing.assigned_to)) {
      return NextResponse.json(
        { error: "Only the employee's direct reporting manager can send back this task." },
        { status: 403 }
      )
    }
    const { data, error } = await sb2
      .from('employee_tasks')
      .update({
        status: 'in_progress',
        review_note: body.review_note?.trim() || 'Please revise and re-submit.',
        updated_at: now,
      })
      .eq('id', body.id)
      .select()
      .single()
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    return NextResponse.json({ success: true, task: data })
  }

  return NextResponse.json({ error: 'Unsupported action.' }, { status: 400 })
}

export async function DELETE(request: NextRequest) {
  const ctx = await getTaskAuthContext()
  if (!ctx) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!ctx.canManage) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  const sb2 = getSupabase2Admin()
  if (!sb2) return NextResponse.json({ error: 'Supabase 2 is not configured.' }, { status: 500 })

  const id = new URL(request.url).searchParams.get('id')?.trim()
  if (!id) return NextResponse.json({ error: 'Missing task id' }, { status: 400 })

  const { data: existing } = await sb2
    .from('employee_tasks')
    .select('assigned_to, assigned_by')
    .eq('id', id)
    .maybeSingle()

  if (
    existing &&
    !ctx.isGlobalExec &&
    existing.assigned_by !== ctx.userId &&
    !ctx.directReporteeIds.has(existing.assigned_to)
  ) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const { error } = await sb2.from('employee_tasks').delete().eq('id', id)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ success: true })
}
