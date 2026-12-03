import { NextResponse, type NextRequest } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/supabase/admin'

export const dynamic = 'force-dynamic'

export async function PATCH(request: NextRequest) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const { data: callerRoles } = await supabaseAdmin
    .from('user_roles')
    .select('role')
    .eq('user_id', user.id)
  const isAdmin = (callerRoles ?? []).some((r: { role: string }) =>
    ['admin', 'director'].includes(String(r.role).toLowerCase())
  )
  if (!isAdmin) {
    return NextResponse.json({ error: 'Admin access required.' }, { status: 403 })
  }

  const body = (await request.json()) as {
    user_id?: string
    department_id?: string | null
    manager_id?: string | null
    role?: 'employee' | 'manager' | 'director' | 'admin'
  }

  if (!body.user_id) {
    return NextResponse.json({ error: 'user_id is required.' }, { status: 400 })
  }

  // 1. Update Department
  if (body.department_id !== undefined) {
    const { error: deptErr } = await supabaseAdmin
      .from('user_profiles')
      .update({ department_id: body.department_id || null })
      .eq('id', body.user_id)
    if (deptErr) {
      return NextResponse.json({ error: deptErr.message }, { status: 500 })
    }
  }

  // 2. Update Direct Reporting Manager (priority 1 in user_approvers)
  if (body.manager_id !== undefined) {
    if (body.manager_id && body.manager_id === body.user_id) {
      return NextResponse.json(
        { error: 'An employee cannot be their own direct manager.' },
        { status: 400 }
      )
    }

    const { error: delErr } = await supabaseAdmin
      .from('user_approvers')
      .delete()
      .eq('user_id', body.user_id)
      .eq('priority', 1)

    if (delErr) {
      const missingTable =
        delErr.code === 'PGRST205' ||
        delErr.code === '42P01' ||
        String(delErr.message || '').includes('schema cache')
      return NextResponse.json(
        {
          error: missingTable
            ? 'user_approvers table not created yet in Supabase 1. Run supabase/migrations/20261203_fix_missing_core_tables.sql in Supabase 1 SQL Editor.'
            : delErr.message,
        },
        { status: 500 }
      )
    }

    if (body.manager_id) {
      // Remove any duplicate mapping of the same approver at another priority first
      await supabaseAdmin
        .from('user_approvers')
        .delete()
        .eq('user_id', body.user_id)
        .eq('approver_id', body.manager_id)

      const { error: insErr } = await supabaseAdmin.from('user_approvers').insert({
        user_id: body.user_id,
        approver_id: body.manager_id,
        priority: 1,
      })
      if (insErr) {
        return NextResponse.json({ error: insErr.message }, { status: 500 })
      }
    }
  }

  // 3. Update Primary Role (optional)
  if (body.role) {
    const validRoles = new Set(['employee', 'manager', 'director', 'admin'])
    if (!validRoles.has(body.role)) {
      return NextResponse.json({ error: 'Invalid role.' }, { status: 400 })
    }
    if (body.user_id === user.id && body.role !== 'admin') {
      return NextResponse.json(
        { error: 'You cannot remove your own Admin role.' },
        { status: 400 }
      )
    }

    // Remove hierarchy roles before setting the chosen one, keeping non-hierarchy roles intact
    await (supabaseAdmin as any)
      .from('user_roles')
      .delete()
      .eq('user_id', body.user_id)
      .in('role', ['employee', 'manager', 'director', 'admin'])

    const rolesToInsert =
      body.role === 'employee'
        ? [{ user_id: body.user_id, role: 'employee', assigned_by: user.id }]
        : [
            { user_id: body.user_id, role: 'employee', assigned_by: user.id },
            { user_id: body.user_id, role: body.role, assigned_by: user.id },
          ]

    const { error: roleErr } = await (supabaseAdmin as any)
      .from('user_roles')
      .upsert(rolesToInsert, { onConflict: 'user_id,role' })

    if (roleErr) {
      return NextResponse.json({ error: roleErr.message }, { status: 500 })
    }
  }

  return NextResponse.json({ success: true })
}
