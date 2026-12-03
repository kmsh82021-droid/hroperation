import { NextResponse, type NextRequest } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { getSupabase2Admin } from '@/lib/supabase/admin2'
import { parseSalaryFromText, getIstDateString } from '@/lib/payroll'
import { syncJobAssignmentToSupabase1 } from '@/lib/sync-job-assignment'

export const dynamic = 'force-dynamic'

const ALLOWED_ROLES = new Set(['admin', 'director', 'manager'])

async function requireHiringAdmin() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return { ok: false as const, status: 401, error: 'Unauthorized' }
  }

  const [{ data: roleRows }, { data: profile }] = await Promise.all([
    supabaseAdmin.from('user_roles').select('role').eq('user_id', user.id),
    supabaseAdmin
      .from('user_profiles')
      .select('full_name, display_name, email')
      .eq('id', user.id)
      .maybeSingle(),
  ])

  const roles = (roleRows || []).map((r: { role: string }) => String(r.role).toLowerCase())
  if (!roles.some((r) => ALLOWED_ROLES.has(r))) {
    return { ok: false as const, status: 403, error: 'Restricted to Admin, Director & Manager only.' }
  }

  const displayName =
    profile?.display_name || profile?.full_name || profile?.email || user.email || 'Admin'

  return { ok: true as const, user, roles, displayName }
}

function isMissingTableError(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false
  return (
    err.code === 'PGRST205' ||
    err.code === '42P01' ||
    String(err.message || '').includes('schema cache') ||
    String(err.message || '').includes('does not exist')
  )
}

function toNumOrNull(v: unknown): number | null {
  if (v === '' || v === null || v === undefined) return null
  const n = Number(v)
  return Number.isFinite(n) && n >= 0 ? n : null
}

export async function GET() {
  const guard = await requireHiringAdmin()
  if (!guard.ok) {
    return NextResponse.json({ error: guard.error }, { status: guard.status })
  }

  const sb2 = getSupabase2Admin()
  if (!sb2) {
    return NextResponse.json({ error: 'Supabase 2 is not configured.' }, { status: 500 })
  }

  const [rolesRes, assignmentsRes] = await Promise.all([
    sb2.from('career_roles').select('*').order('created_at', { ascending: true }),
    sb2
      .from('employee_job_assignments')
      .select('*')
      .order('updated_at', { ascending: false }),
  ])

  if (assignmentsRes.error && isMissingTableError(assignmentsRes.error)) {
    return NextResponse.json(
      {
        error:
          'employee_job_assignments table not created yet in Supabase 2 (wspinrmafrhwpgaegqni). Run supabase/migrations/20261203_supabase2_job_assignments_payroll.sql in Supabase 2 SQL Editor.',
        needsMigration: true,
        roles: rolesRes.data || [],
        assignments: [],
      },
      { status: 200 }
    )
  }

  if (assignmentsRes.error) {
    return NextResponse.json({ error: assignmentsRes.error.message }, { status: 500 })
  }

  return NextResponse.json({
    assignments: assignmentsRes.data || [],
    roles: (rolesRes.data || []).map((r: any) => ({
      id: r.id,
      title: r.title,
      track: r.track,
      department: r.department,
      location: r.location,
      duration: r.duration,
      compensation: r.compensation || '',
      monthly_salary: Number(r.monthly_salary) || parseSalaryFromText(r.compensation),
      daily_target_hours: Number(r.daily_target_hours) || 9,
      working_days_per_month: Number(r.working_days_per_month) || 26,
      work_timings: r.work_timings || '',
      notice_period_days:
        r.notice_period_days != null
          ? Number(r.notice_period_days)
          : r.track === 'Full-Time'
          ? 30
          : 15,
      casual_leaves: Number(r.casual_leaves) || 0,
      holiday_leaves: Number(r.holiday_leaves) || 0,
      medical_leaves: Number(r.medical_leaves) || 0,
      leaves_per_week: r.leaves_per_week ?? null,
      leaves_per_month: r.leaves_per_month ?? null,
      leaves_per_year: r.leaves_per_year ?? null,
      leaves_total: r.leaves_total ?? null,
      leave_clauses: r.leave_clauses || '',
      terms_conditions: r.terms_conditions || '',
      status: r.status,
    })),
  })
}

export async function POST(request: NextRequest) {
  const guard = await requireHiringAdmin()
  if (!guard.ok) {
    return NextResponse.json({ error: guard.error }, { status: guard.status })
  }

  const sb2 = getSupabase2Admin()
  if (!sb2) {
    return NextResponse.json({ error: 'Supabase 2 is not configured.' }, { status: 500 })
  }

  const body = (await request.json()) as {
    career_role_id?: string
    user_id?: string | null
    employee_email?: string
    employee_name?: string
    monthly_salary?: number | null
    daily_target_hours?: number | null
    working_days_per_month?: number | null
    leaves_per_week?: number | null
    leaves_per_month?: number | null
    leaves_per_year?: number | null
    leaves_total?: number | null
    joined_date?: string
  }

  if (!body.career_role_id) {
    return NextResponse.json({ error: 'career_role_id is required.' }, { status: 400 })
  }

  // 1. Fetch selected career role template from Supabase 2
  const { data: role, error: roleErr } = await sb2
    .from('career_roles')
    .select('*')
    .eq('id', body.career_role_id)
    .maybeSingle()

  if (roleErr || !role) {
    return NextResponse.json(
      { error: roleErr?.message || 'Selected job role not found.' },
      { status: 404 }
    )
  }

  // 2. Resolve employee profile in Supabase 1 (by user_id or email)
  let resolvedUserId: string | null = body.user_id?.trim() || null
  let resolvedEmail = body.employee_email?.trim().toLowerCase() || ''
  let resolvedName = body.employee_name?.trim() || ''

  if (resolvedUserId) {
    const { data: prof } = await supabaseAdmin
      .from('user_profiles')
      .select('id, email, full_name, display_name')
      .eq('id', resolvedUserId)
      .maybeSingle()
    if (prof) {
      resolvedEmail = (prof.email || resolvedEmail).trim().toLowerCase()
      resolvedName = resolvedName || prof.display_name || prof.full_name || ''
    }
  } else if (resolvedEmail) {
    const { data: prof } = await supabaseAdmin
      .from('user_profiles')
      .select('id, email, full_name, display_name')
      .ilike('email', resolvedEmail)
      .maybeSingle()
    if (prof) {
      resolvedUserId = prof.id
      resolvedEmail = (prof.email || resolvedEmail).trim().toLowerCase()
      resolvedName = resolvedName || prof.display_name || prof.full_name || ''
    }
  }

  if (!resolvedEmail) {
    return NextResponse.json(
      { error: 'Either a valid user_id or employee_email is required.' },
      { status: 400 }
    )
  }

  // 3. Snapshot role terms + any per-employee overrides
  const baseSalary =
    Number(role.monthly_salary) > 0
      ? Number(role.monthly_salary)
      : parseSalaryFromText(role.compensation)
  const monthlySalary = toNumOrNull(body.monthly_salary) ?? baseSalary
  const dailyTargetHours = toNumOrNull(body.daily_target_hours) ?? (Number(role.daily_target_hours) || 9)
  const workingDaysPerMonth = Math.max(
    1,
    Math.round(toNumOrNull(body.working_days_per_month) ?? (Number(role.working_days_per_month) || 26))
  )

  const leavesPerWeek =
    body.leaves_per_week !== undefined ? toNumOrNull(body.leaves_per_week) : (role.leaves_per_week ?? null)
  const leavesPerMonth =
    body.leaves_per_month !== undefined ? toNumOrNull(body.leaves_per_month) : (role.leaves_per_month ?? null)
  const leavesPerYear =
    body.leaves_per_year !== undefined ? toNumOrNull(body.leaves_per_year) : (role.leaves_per_year ?? null)
  const leavesTotal =
    body.leaves_total !== undefined ? toNumOrNull(body.leaves_total) : (role.leaves_total ?? null)

  const joinedDate =
    body.joined_date && /^\d{4}-\d{2}-\d{2}$/.test(body.joined_date)
      ? body.joined_date
      : getIstDateString()

  const payload = {
    user_id: resolvedUserId,
    employee_email: resolvedEmail,
    employee_name: resolvedName || resolvedEmail.split('@')[0],
    career_role_id: role.id,
    role_title: role.title,
    track: role.track || 'Full-Time',
    department: role.department || 'Operations',
    location: role.location || 'Lucknow',
    duration: role.duration || 'Full-Time',
    compensation_label: role.compensation || (monthlySalary > 0 ? `₹${monthlySalary.toLocaleString('en-IN')} / month` : ''),
    monthly_salary: monthlySalary,
    currency: 'INR',
    daily_target_hours: dailyTargetHours > 0 ? dailyTargetHours : 9,
    working_days_per_month: workingDaysPerMonth,
    notice_period_days:
      role.notice_period_days != null
        ? Number(role.notice_period_days)
        : role.track === 'Full-Time'
        ? 30
        : 15,
    work_timings: role.work_timings || 'Mon–Sat, 10:00 AM – 6:30 PM IST',
    leaves_per_week: leavesPerWeek,
    leaves_per_month: leavesPerMonth,
    leaves_per_year: leavesPerYear,
    casual_leaves: Number(role.casual_leaves ?? 0),
    holiday_leaves: Number(role.holiday_leaves ?? 0),
    medical_leaves: Number(role.medical_leaves ?? 0),
    leaves_total:
      leavesTotal ??
      Number(role.casual_leaves ?? 0) +
        Number(role.holiday_leaves ?? 0) +
        Number(role.medical_leaves ?? 0),
    leave_clauses: role.leave_clauses || '',
    terms_conditions: role.terms_conditions || '',
    joined_date: joinedDate,
    status: 'active',
    assigned_by: guard.user.id,
    assigned_by_name: guard.displayName,
    updated_at: new Date().toISOString(),
  }

  const { data: saved, error: saveErr } = await sb2
    .from('employee_job_assignments')
    .upsert(payload, { onConflict: 'employee_email' })
    .select('*')
    .single()

  if (saveErr) {
    return NextResponse.json(
      {
        error: isMissingTableError(saveErr)
          ? 'employee_job_assignments table not created yet in Supabase 2 (wspinrmafrhwpgaegqni). Run supabase/migrations/20261203_supabase2_job_assignments_payroll.sql in Supabase 2 SQL Editor.'
          : saveErr.message,
      },
      { status: 500 }
    )
  }

  // 4. Sync job_title & annual leave balance to Supabase 1 when the employee has a portal account
  let syncedLeaveAllowance = false
  if (resolvedUserId) {
    const syncRes = await syncJobAssignmentToSupabase1(resolvedUserId, {
      role_title: role.title,
      casual_leaves: payload.casual_leaves,
      holiday_leaves: payload.holiday_leaves,
      medical_leaves: payload.medical_leaves,
      leaves_per_year: leavesPerYear,
      leaves_total: payload.leaves_total,
      leaves_per_month: leavesPerMonth,
    })
    syncedLeaveAllowance = syncRes.syncedLeaveAllowance
  }

  return NextResponse.json({
    success: true,
    assignment: saved,
    linkedUserId: resolvedUserId,
    syncedLeaveAllowance,
  })
}

export async function DELETE(request: NextRequest) {
  const guard = await requireHiringAdmin()
  if (!guard.ok) {
    return NextResponse.json({ error: guard.error }, { status: guard.status })
  }

  if (!guard.roles.includes('admin') && !guard.roles.includes('director')) {
    return NextResponse.json(
      { error: 'Only Admin or Director can remove job assignments.' },
      { status: 403 }
    )
  }

  const sb2 = getSupabase2Admin()
  if (!sb2) {
    return NextResponse.json({ error: 'Supabase 2 is not configured.' }, { status: 500 })
  }

  const id = new URL(request.url).searchParams.get('id')?.trim()
  if (!id) {
    return NextResponse.json({ error: 'id is required.' }, { status: 400 })
  }

  const { error } = await sb2.from('employee_job_assignments').delete().eq('id', id)
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  return NextResponse.json({ success: true })
}
