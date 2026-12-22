'use server'

import { supabaseAdmin } from '@/lib/supabase/admin'
import { writeAuditLog } from '@/lib/audit'
import { revalidatePath } from 'next/cache'
import {
  getServerAccessContext,
  persistUserAccessControl,
  resolveTargetUserAccess,
  setDepartmentHeadInD1,
} from '@/lib/rbac-server'
import {
  type AccessLevel,
  VALID_DB_ROLES,
  canEditAttendance,
  canGrantAccessLevel,
  canManageLeaveAllowances,
  canManageOrg,
  canToggleTargetActive,
  deriveAccessLevelFromDbRoles,
  isFounderEmail,
  isValidAccessLevel,
} from '@/lib/rbac'
import {
  deleteMonthlyAttendanceDay,
  listAttendanceDaysForUsers,
  parseCompositeAttendanceId,
  upsertMonthlyAttendanceDay,
} from '@/lib/attendance-monthly-mongo'

// ── Departments ──────────────────────────────────────────────

export async function createDepartment(formData: FormData): Promise<void> {
  const ctx = await getServerAccessContext()
  if (!ctx || !canManageOrg(ctx.access.accessLevel)) return

  const name = String(formData.get('name') ?? '').trim()
  const description = String(formData.get('description') ?? '').trim() || null
  if (!name) return

  const { data, error } = await supabaseAdmin
    .from('departments')
    .insert({ name, description })
    .select()
    .single()

  if (!error && data) {
    await writeAuditLog({
      actorId: ctx.userId,
      actorEmail: ctx.email,
      action: 'department_created',
      entityTable: 'departments',
      entityId: data.id,
      afterData: { name },
    })
  }

  revalidatePath('/admin/org')
  revalidatePath('/admin/users')
  revalidatePath('/hierarchy')
}

export async function deleteDepartment(deptId: string): Promise<void> {
  const ctx = await getServerAccessContext()
  if (!ctx || !canManageOrg(ctx.access.accessLevel)) return

  await supabaseAdmin.from('departments').delete().eq('id', deptId)
  await setDepartmentHeadInD1(deptId, null, ctx.userId)

  await writeAuditLog({
    actorId: ctx.userId,
    actorEmail: ctx.email,
    action: 'department_deleted',
    entityTable: 'departments',
    entityId: deptId,
    afterData: { deleted: true },
  })

  revalidatePath('/admin/org')
  revalidatePath('/admin/users')
  revalidatePath('/hierarchy')
}

export async function updateDepartmentHead(deptId: string, headId: string | null): Promise<{ error?: string }> {
  const ctx = await getServerAccessContext()
  if (!ctx || !canManageOrg(ctx.access.accessLevel)) return { error: 'Not authorized' }

  // Persist in Cloudflare D1 org_department_heads (sb1.departments has no head_user_id column)
  const res = await setDepartmentHeadInD1(deptId, headId || null, ctx.userId)
  if (!res.ok) return { error: res.error ?? 'Failed to save department head' }

  await writeAuditLog({
    actorId: ctx.userId,
    actorEmail: ctx.email,
    action: 'department_updated',
    entityTable: 'org_department_heads',
    entityId: deptId,
    afterData: { head_user_id: headId },
  })

  revalidatePath('/admin/org')
  revalidatePath('/hierarchy')
  return {}
}

// ── Locations ────────────────────────────────────────────────

export async function createLocation(formData: FormData): Promise<void> {
  const ctx = await getServerAccessContext()
  if (!ctx || !canManageOrg(ctx.access.accessLevel)) return

  const name = String(formData.get('name') ?? '').trim()
  const address = String(formData.get('address') ?? '').trim() || null
  const city = String(formData.get('city') ?? '').trim() || null
  if (!name) return

  const { data, error } = await supabaseAdmin
    .from('locations')
    .insert({ name, address, city })
    .select()
    .single()

  if (!error && data) {
    await writeAuditLog({
      actorId: ctx.userId,
      actorEmail: ctx.email,
      action: 'location_created',
      entityTable: 'locations',
      entityId: data.id,
      afterData: { name },
    })
  }

  revalidatePath('/admin/org')
  revalidatePath('/admin/users')
}

export async function deleteLocation(locationId: string): Promise<void> {
  const ctx = await getServerAccessContext()
  if (!ctx || !canManageOrg(ctx.access.accessLevel)) return

  await supabaseAdmin.from('locations').delete().eq('id', locationId)

  await writeAuditLog({
    actorId: ctx.userId,
    actorEmail: ctx.email,
    action: 'location_deleted',
    entityTable: 'locations',
    entityId: locationId,
    afterData: { deleted: true },
  })

  revalidatePath('/admin/org')
  revalidatePath('/admin/users')
}

// ── User Roles (Legacy form actions backed by RBAC engine) ───

export async function assignRole(formData: FormData): Promise<void> {
  const ctx = await getServerAccessContext()
  if (!ctx) return

  const userId = String(formData.get('userId') ?? '').trim()
  const role = String(formData.get('role') ?? '').trim().toLowerCase()
  if (!userId || !(VALID_DB_ROLES as readonly string[]).includes(role)) return

  const { data: targetProf } = await supabaseAdmin
    .from('user_profiles')
    .select('email')
    .eq('id', userId)
    .maybeSingle()

  const targetEmail = (targetProf?.email ?? '').toLowerCase()
  const target = await resolveTargetUserAccess(userId, targetEmail)
  const desiredLevel = deriveAccessLevelFromDbRoles([role], targetEmail)

  const check = canGrantAccessLevel({
    actorLevel: ctx.access.accessLevel,
    targetCurrentLevel: target.access.accessLevel,
    desiredLevel,
    isSelf: userId === ctx.userId,
    targetEmail,
  })
  if (!check.allowed) return

  await persistUserAccessControl({
    targetUserId: userId,
    targetEmail,
    accessLevel: desiredLevel,
    actorId: ctx.userId,
    actorEmail: ctx.email,
    beforeSummary: {
      access_level: target.access.accessLevel,
      db_roles: target.dbRoles,
    },
  })

  revalidatePath('/admin/users')
  revalidatePath('/directory')
  revalidatePath('/hierarchy')
}

export async function removeRole(userId: string, role: string): Promise<void> {
  const ctx = await getServerAccessContext()
  if (!ctx) return
  if (role === 'employee') return

  const { data: targetProf } = await supabaseAdmin
    .from('user_profiles')
    .select('email')
    .eq('id', userId)
    .maybeSingle()

  const targetEmail = (targetProf?.email ?? '').toLowerCase()
  const target = await resolveTargetUserAccess(userId, targetEmail)

  const check = canGrantAccessLevel({
    actorLevel: ctx.access.accessLevel,
    targetCurrentLevel: target.access.accessLevel,
    desiredLevel: 'employee',
    isSelf: userId === ctx.userId,
    targetEmail,
  })
  if (!check.allowed) return

  await persistUserAccessControl({
    targetUserId: userId,
    targetEmail,
    accessLevel: 'employee',
    actorId: ctx.userId,
    actorEmail: ctx.email,
    beforeSummary: {
      access_level: target.access.accessLevel,
      db_roles: target.dbRoles,
    },
  })

  revalidatePath('/admin/users')
  revalidatePath('/directory')
  revalidatePath('/hierarchy')
}

// ── Leave Balance Management ─────────────────────────────────

export async function setLeaveBalance(formData: FormData): Promise<{ error?: string }> {
  const ctx = await getServerAccessContext()
  if (!ctx || !canManageLeaveAllowances(ctx.access.accessLevel)) return { error: 'Not authorized' }

  const userId = String(formData.get('user_id') ?? '').trim()
  const leaveType = String(formData.get('leave_type') ?? '').trim()
  const total = Number(formData.get('total') ?? 0)
  const year = Number(formData.get('year') ?? new Date().getFullYear())

  if (!userId || !leaveType || isNaN(total) || total < 0) return { error: 'Invalid values' }

  const { error } = await supabaseAdmin
    .from('leave_balances')
    .upsert(
      {
        user_id: userId,
        leave_type: leaveType as any,
        total,
        year,
      },
      { onConflict: 'user_id,leave_type,year' }
    )

  if (error) return { error: error.message }

  await writeAuditLog({
    actorId: ctx.userId,
    actorEmail: ctx.email,
    action: 'user_updated',
    entityTable: 'leave_balances',
    entityId: userId,
    afterData: { leave_type: leaveType, total, year },
  })

  revalidatePath('/admin/leave')
  return {}
}

export async function setLeaveUsed(formData: FormData): Promise<{ error?: string }> {
  const ctx = await getServerAccessContext()
  if (!ctx || !canManageLeaveAllowances(ctx.access.accessLevel)) return { error: 'Not authorized' }

  const userId = String(formData.get('user_id') ?? '').trim()
  const leaveType = String(formData.get('leave_type') ?? '').trim()
  const used = Number(formData.get('used') ?? 0)
  const year = Number(formData.get('year') ?? new Date().getFullYear())

  if (!userId || !leaveType || isNaN(used) || used < 0) return { error: 'Invalid values' }

  const { data: existing } = await supabaseAdmin
    .from('leave_balances')
    .select('id')
    .eq('user_id', userId)
    .eq('leave_type', leaveType as any)
    .eq('year', year)
    .maybeSingle()

  if (!existing) {
    return { error: 'No balance row exists yet — set the Contracted amount first to create the row.' }
  }

  const { error } = await supabaseAdmin
    .from('leave_balances')
    .update({ used })
    .eq('user_id', userId)
    .eq('leave_type', leaveType as any)
    .eq('year', year)

  if (error) return { error: error.message }

  await writeAuditLog({
    actorId: ctx.userId,
    actorEmail: ctx.email,
    action: 'user_updated',
    entityTable: 'leave_balances',
    entityId: userId,
    afterData: { leave_type: leaveType, used, year },
  })

  revalidatePath('/admin/leave')
  return {}
}

export async function setMaxCarryForward(userId: string, days: number): Promise<{ error?: string }> {
  const ctx = await getServerAccessContext()
  if (!ctx || !canManageLeaveAllowances(ctx.access.accessLevel)) return { error: 'Not authorized' }

  if (isNaN(days) || days < 0 || days > 30) return { error: 'Must be 0–30 days' }

  // Store in auth.users.user_metadata (user_profiles has no max_carry_forward column)
  const { data: authUser } = await supabaseAdmin.auth.admin.getUserById(userId)
  const prevMeta = (authUser?.user?.user_metadata ?? {}) as Record<string, unknown>
  const { error } = await supabaseAdmin.auth.admin.updateUserById(userId, {
    user_metadata: { ...prevMeta, max_carry_forward: days },
  })

  if (error) return { error: error.message }

  revalidatePath('/admin/leave')
  return {}
}

export async function setCarryForward(userId: string, days: number): Promise<{ error?: string }> {
  const ctx = await getServerAccessContext()
  if (!ctx || !canManageLeaveAllowances(ctx.access.accessLevel)) return { error: 'Not authorized' }

  if (isNaN(days) || days < 0 || days > 30) return { error: 'Must be 0–30 days' }

  const { data: authUser } = await supabaseAdmin.auth.admin.getUserById(userId)
  const prevMeta = (authUser?.user?.user_metadata ?? {}) as Record<string, unknown>
  const { error } = await supabaseAdmin.auth.admin.updateUserById(userId, {
    user_metadata: { ...prevMeta, carry_forward_days: days },
  })

  if (error) return { error: error.message }

  revalidatePath('/admin/leave')
  return {}
}

// ── Create User ──────────────────────────────────────────────

export async function createUser(data: {
  full_name: string
  email: string
  password: string
  kiosk_pin?: string
  display_name?: string
  job_title?: string
  phone?: string
  department_id?: string
  is_active: boolean
  roles: string[]
  access_level?: AccessLevel
  leave_annual?: number
  leave_sick?: number
  leave_maternity?: number
  max_carry_forward?: number
}): Promise<{ success: boolean; error?: string }> {
  const ctx = await getServerAccessContext()
  if (!ctx || !canManageOrg(ctx.access.accessLevel)) {
    return { success: false, error: 'Not authorized' }
  }

  const emailLower = data.email.trim().toLowerCase()
  const desiredLevel: AccessLevel =
    data.access_level && isValidAccessLevel(data.access_level)
      ? data.access_level
      : deriveAccessLevelFromDbRoles(data.roles, emailLower)

  const grantCheck = canGrantAccessLevel({
    actorLevel: ctx.access.accessLevel,
    targetCurrentLevel: 'employee',
    desiredLevel,
    isSelf: false,
    targetEmail: emailLower,
  })
  if (!grantCheck.allowed) {
    return { success: false, error: grantCheck.reason ?? 'Not permitted to grant this access tier.' }
  }

  // 1. Create auth user
  const { data: authData, error: authError } = await supabaseAdmin.auth.admin.createUser({
    email: emailLower,
    password: data.password,
    email_confirm: true,
    user_metadata: {
      full_name: data.full_name.trim(),
      ...(data.kiosk_pin?.trim() ? { kiosk_pin: data.kiosk_pin.trim() } : {}),
      ...(data.max_carry_forward !== undefined ? { max_carry_forward: data.max_carry_forward } : {}),
    },
  })
  if (authError || !authData.user) {
    return { success: false, error: authError?.message ?? 'Failed to create auth user' }
  }

  const userId = authData.user.id

  // 2. Insert profile strictly using live SB1 columns
  const profileInsert: Record<string, any> = {
    id: userId,
    full_name: data.full_name.trim(),
    email: emailLower,
    is_active: data.is_active,
  }
  if (data.display_name?.trim()) profileInsert.display_name = data.display_name.trim()
  if (data.job_title?.trim()) profileInsert.designation = data.job_title.trim()
  if (data.phone?.trim()) profileInsert.phone = data.phone.trim()
  if (data.department_id?.trim()) profileInsert.department_id = data.department_id.trim()

  const { error: profileError } = await (supabaseAdmin as any)
    .from('user_profiles')
    .upsert(profileInsert, { onConflict: 'id' })
  if (profileError) {
    await supabaseAdmin.auth.admin.deleteUser(userId)
    return { success: false, error: profileError.message }
  }

  // 3. Persist canonical access tier + constraint-safe user_roles + D1 mirror
  const persistRes = await persistUserAccessControl({
    targetUserId: userId,
    targetEmail: emailLower,
    accessLevel: desiredLevel,
    actorId: ctx.userId,
    actorEmail: ctx.email,
  })
  if (!persistRes.ok) {
    return { success: false, error: persistRes.error }
  }

  // 4. Insert leave balances if provided (strictly live columns: no pending/carried_forward)
  const currentYear = new Date().getFullYear()
  const leaveInserts: any[] = []
  if (data.leave_annual !== undefined && data.leave_annual > 0) {
    leaveInserts.push({ user_id: userId, leave_type: 'annual', total: data.leave_annual, used: 0, year: currentYear })
  }
  if (data.leave_sick !== undefined && data.leave_sick > 0) {
    leaveInserts.push({ user_id: userId, leave_type: 'sick', total: data.leave_sick, used: 0, year: currentYear })
  }
  if (data.leave_maternity !== undefined && data.leave_maternity > 0) {
    leaveInserts.push({ user_id: userId, leave_type: 'maternity', total: data.leave_maternity, used: 0, year: currentYear })
  }
  if (leaveInserts.length > 0) {
    await (supabaseAdmin as any).from('leave_balances').insert(leaveInserts)
  }

  await writeAuditLog({
    actorId: ctx.userId,
    actorEmail: ctx.email,
    action: 'user_created',
    entityTable: 'user_profiles',
    entityId: userId,
    afterData: { full_name: data.full_name, email: emailLower, access_level: desiredLevel },
  })

  revalidatePath('/admin/users')
  revalidatePath('/admin/leave')
  revalidatePath('/directory')
  revalidatePath('/hierarchy')
  return { success: true }
}

// ── Email Templates ──────────────────────────────────────────

export async function updateTemplate(id: string, data: { subject: string; html_body: string }): Promise<{ error?: string }> {
  const ctx = await getServerAccessContext()
  if (!ctx || !['founder', 'admin', 'director'].includes(ctx.access.accessLevel)) {
    return { error: 'Not authorized' }
  }

  const { error } = await (supabaseAdmin as any)
    .from('email_templates')
    .update({
      subject: data.subject,
      html_body: data.html_body,
      updated_by: ctx.userId,
    })
    .eq('id', id)

  if (error) return { error: error.message }

  await writeAuditLog({
    actorId: ctx.userId,
    actorEmail: ctx.email,
    action: 'user_updated',
    entityTable: 'email_templates',
    entityId: id,
    afterData: data,
  })

  revalidatePath('/admin/templates')
  return {}
}

export async function toggleUserActive(userId: string, isActive: boolean): Promise<void> {
  const ctx = await getServerAccessContext()
  if (!ctx) return

  const { data: targetProf } = await supabaseAdmin
    .from('user_profiles')
    .select('email, is_active')
    .eq('id', userId)
    .maybeSingle()

  const targetEmail = (targetProf?.email ?? '').toLowerCase()
  const target = await resolveTargetUserAccess(userId, targetEmail)

  const check = canToggleTargetActive({
    actorLevel: ctx.access.accessLevel,
    targetCurrentLevel: target.access.accessLevel,
    isSelf: userId === ctx.userId,
    targetEmail,
  })
  if (!check.allowed) return

  await supabaseAdmin
    .from('user_profiles')
    .update({ is_active: isActive })
    .eq('id', userId)

  await writeAuditLog({
    actorId: ctx.userId,
    actorEmail: ctx.email,
    action: 'user_updated',
    entityTable: 'user_profiles',
    entityId: userId,
    beforeData: { is_active: targetProf?.is_active ?? null },
    afterData: { is_active: isActive },
  })

  revalidatePath('/admin/users')
  revalidatePath('/admin/leave')
  revalidatePath('/directory')
  revalidatePath('/hierarchy')
}

export async function updateUserProfile(
  userId: string,
  data: {
    full_name?: string
    display_name?: string
    job_title?: string
    phone?: string
    department_id?: string | null
    exclude_from_reminders?: boolean
  }
): Promise<{ success: boolean; error?: string }> {
  const ctx = await getServerAccessContext()
  if (!ctx || !canManageOrg(ctx.access.accessLevel)) {
    return { success: false, error: 'Unauthorized' }
  }

  const { data: targetProf } = await supabaseAdmin
    .from('user_profiles')
    .select('email')
    .eq('id', userId)
    .maybeSingle()
  const targetEmail = (targetProf?.email ?? '').toLowerCase()
  const target = await resolveTargetUserAccess(userId, targetEmail)

  if (target.access.accessLevel === 'founder' && ctx.access.accessLevel !== 'founder') {
    return { success: false, error: 'Only the Founder can modify Founder profile settings.' }
  }

  const updatePayload: Record<string, unknown> = {}
  if (data.full_name !== undefined) updatePayload.full_name = data.full_name
  if (data.display_name !== undefined) updatePayload.display_name = data.display_name
  if (data.job_title !== undefined) updatePayload.designation = data.job_title
  if (data.phone !== undefined) updatePayload.phone = data.phone
  if (data.department_id !== undefined) updatePayload.department_id = data.department_id

  const { error } = await (supabaseAdmin as any)
    .from('user_profiles')
    .update(updatePayload)
    .eq('id', userId)

  if (error) return { success: false, error: error.message }

  await writeAuditLog({
    actorId: ctx.userId,
    actorEmail: ctx.email,
    action: 'user_updated',
    entityTable: 'user_profiles',
    entityId: userId,
    afterData: updatePayload as any,
  })

  revalidatePath('/admin/users')
  revalidatePath('/directory')
  revalidatePath('/hierarchy')
  return { success: true }
}

// ── Attendance Admin ─────────────────────────────────────────

export async function updateAttendanceEntry(
  id: string,
  clockIn: string | null,
  clockOut: string | null,
  status: string,
): Promise<{ error?: string }> {
  const ctx = await getServerAccessContext()
  if (!ctx || !canEditAttendance(ctx.access.accessLevel)) return { error: 'Unauthorized' }

  const parsed = parseCompositeAttendanceId(id)
  if (!parsed) return { error: 'Invalid attendance record ID.' }

  if (parsed.userId === ctx.userId && ctx.access.accessLevel !== 'founder') {
    return { error: 'Separation of duties: you cannot directly edit your own attendance record.' }
  }

  let totalHours: number | null = null
  if (clockIn && clockOut) {
    const diff = (new Date(clockOut).getTime() - new Date(clockIn).getTime()) / 3600000
    totalHours = Math.max(0, Math.round(diff * 100) / 100)
  }

  try {
    await upsertMonthlyAttendanceDay({
      user_id: parsed.userId,
      work_date: parsed.workDate,
      clock_in: clockIn,
      clock_out: clockOut,
      status,
      total_hours: totalHours,
    })
  } catch (err: any) {
    return { error: err?.message || 'Failed to update attendance.' }
  }

  revalidatePath('/timesheets')
  return {}
}

export async function deleteAttendanceEntry(id: string): Promise<{ error?: string }> {
  const ctx = await getServerAccessContext()
  if (!ctx || !canEditAttendance(ctx.access.accessLevel)) return { error: 'Unauthorized' }

  const parsed = parseCompositeAttendanceId(id)
  if (!parsed) return { error: 'Invalid attendance record ID.' }

  if (parsed.userId === ctx.userId && ctx.access.accessLevel !== 'founder') {
    return { error: 'Separation of duties: you cannot delete your own attendance record.' }
  }

  try {
    await deleteMonthlyAttendanceDay(parsed.userId, parsed.workDate)
  } catch (err: any) {
    return { error: err?.message || 'Failed to delete attendance.' }
  }

  revalidatePath('/timesheets')
  return {}
}

export async function getAllEmployeesTimesheetData(weeksBack = 4): Promise<{ error?: string; data?: any[] }> {
  const ctx = await getServerAccessContext()
  if (!ctx || !canManageOrg(ctx.access.accessLevel)) return { error: 'Unauthorized' }

  const since = new Date()
  since.setDate(since.getDate() - weeksBack * 7)
  const startDate = since.toISOString().split('T')[0]
  const endDate = new Date().toISOString().split('T')[0]

  const [rows, { data: profiles }] = await Promise.all([
    listAttendanceDaysForUsers({ startDate, endDate, order: 'desc' }),
    supabaseAdmin.from('user_profiles').select('id, full_name, display_name, email'),
  ])
  const profileMap = new Map((profiles ?? []).map((p: any) => [p.id, p]))
  const data = rows.map((r) => ({
    id: r.id,
    work_date: r.work_date,
    clock_in: r.clock_in,
    clock_out: r.clock_out,
    total_hours: r.total_hours,
    status: r.status,
    user: profileMap.get(r.user_id) ?? null,
  }))
  return { data }
}

export async function deleteUserAccount(userId: string): Promise<{ success: boolean; error?: string }> {
  const ctx = await getServerAccessContext()
  // Hard deletion of user accounts is strictly Founder-only
  if (!ctx || ctx.access.accessLevel !== 'founder') {
    return { success: false, error: 'Only the Founder can permanently delete user accounts.' }
  }
  if (userId === ctx.userId) {
    return { success: false, error: 'You cannot delete your own account.' }
  }

  const { data: targetProf } = await supabaseAdmin
    .from('user_profiles')
    .select('email')
    .eq('id', userId)
    .maybeSingle()
  if (isFounderEmail(targetProf?.email)) {
    return { success: false, error: 'Founder accounts cannot be deleted.' }
  }

  const { error } = await supabaseAdmin.auth.admin.deleteUser(userId)
  if (error) return { success: false, error: error.message }

  await writeAuditLog({
    actorId: ctx.userId,
    actorEmail: ctx.email,
    action: 'user_deleted',
    entityTable: 'user_profiles',
    entityId: userId,
    afterData: { deleted_email: targetProf?.email ?? null },
  })

  revalidatePath('/admin/users')
  revalidatePath('/directory')
  revalidatePath('/hierarchy')
  return { success: true }
}
