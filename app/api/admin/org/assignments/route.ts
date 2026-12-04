import { NextResponse, type NextRequest } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase/admin'
import {
  getServerAccessContext,
  persistUserAccessControl,
  resolveTargetUserAccess,
} from '@/lib/rbac-server'
import {
  type AccessLevel,
  canGrantAccessLevel,
  canManageOrg,
  deriveAccessLevelFromDbRoles,
  isFounderEmail,
  isValidAccessLevel,
} from '@/lib/rbac'

export const dynamic = 'force-dynamic'

export async function PATCH(request: NextRequest) {
  const caller = await getServerAccessContext()
  if (!caller) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  if (!canManageOrg(caller.access.accessLevel)) {
    return NextResponse.json({ error: 'Admin / HR Admin access required.' }, { status: 403 })
  }

  const body = (await request.json()) as {
    user_id?: string
    department_id?: string | null
    manager_id?: string | null
    role?: string
  }

  if (!body.user_id) {
    return NextResponse.json({ error: 'user_id is required.' }, { status: 400 })
  }

  const { data: targetProf } = await supabaseAdmin
    .from('user_profiles')
    .select('id, email')
    .eq('id', body.user_id)
    .maybeSingle()

  if (!targetProf) {
    return NextResponse.json({ error: 'User not found.' }, { status: 404 })
  }

  const targetEmail = (targetProf.email || '').trim().toLowerCase()
  const target = await resolveTargetUserAccess(body.user_id, targetEmail)

  if ((target.access.accessLevel === 'founder' || isFounderEmail(targetEmail)) && caller.access.accessLevel !== 'founder') {
    return NextResponse.json({ error: 'Only the Founder can modify Founder assignments.' }, { status: 403 })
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
      return NextResponse.json({ error: delErr.message }, { status: 500 })
    }

    if (body.manager_id) {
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

  // 3. Update Access Level / Role (strictly routed through central RBAC engine — no assigned_by!)
  if (body.role) {
    const desiredLevel: AccessLevel = isValidAccessLevel(body.role)
      ? body.role
      : deriveAccessLevelFromDbRoles([body.role], targetEmail)

    const grantCheck = canGrantAccessLevel({
      actorLevel: caller.access.accessLevel,
      targetCurrentLevel: target.access.accessLevel,
      desiredLevel,
      isSelf: body.user_id === caller.userId,
      targetEmail,
    })
    if (!grantCheck.allowed) {
      return NextResponse.json({ error: grantCheck.reason ?? 'Forbidden.' }, { status: 403 })
    }

    const persistRes = await persistUserAccessControl({
      targetUserId: body.user_id,
      targetEmail,
      accessLevel: desiredLevel,
      actorId: caller.userId,
      actorEmail: caller.email,
      beforeSummary: {
        access_level: target.access.accessLevel,
        db_roles: target.dbRoles,
      },
    })
    if (!persistRes.ok) {
      return NextResponse.json({ error: persistRes.error }, { status: 500 })
    }
  }

  return NextResponse.json({ success: true })
}
