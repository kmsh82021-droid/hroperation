import { NextResponse, type NextRequest } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { getSupabase2Admin } from '@/lib/supabase/admin2'

export const dynamic = 'force-dynamic'

/**
 * Strictly Founder / Admin only — HRBPs & regular employees cannot add/delete open roles.
 * Stored in Supabase 2 (wspinrmafrhwpgaegqni) -> public.career_roles
 * Rendered live on https://zivicnexus.com/careers
 */
async function requireStrictAdmin() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return { ok: false as const, status: 401, error: 'Unauthorized' }
  }

  const { data: roleRows } = await supabaseAdmin
    .from('user_roles')
    .select('role')
    .eq('user_id', user.id)

  const roles = (roleRows || []).map((r: { role: string }) => String(r.role).toLowerCase())
  if (!roles.includes('admin')) {
    return { ok: false as const, status: 403, error: 'Only Founder / Admin can manage open roles.' }
  }

  return { ok: true as const, user }
}

export async function GET() {
  const guard = await requireStrictAdmin()
  if (!guard.ok) {
    return NextResponse.json({ error: guard.error }, { status: guard.status })
  }

  const sb2 = getSupabase2Admin()
  if (!sb2) {
    return NextResponse.json({ error: 'Supabase 2 is not configured.' }, { status: 500 })
  }

  const { data, error } = await sb2
    .from('career_roles')
    .select('*')
    .order('created_at', { ascending: true })

  if (error) {
    const missingTable =
      error.code === 'PGRST205' ||
      error.code === '42P01' ||
      String(error.message || '').includes('schema cache')
    return NextResponse.json(
      {
        error: missingTable
          ? 'career_roles table not created yet in Supabase 2 (wspinrmafrhwpgaegqni). Run supabase/migrations/20261203_supabase2_career_roles.sql in Supabase 2 SQL Editor.'
          : error.message,
      },
      { status: 500 }
    )
  }

  const roles = (data || []).map((r: any) => ({
    recordId: r.id,
    title: r.title,
    track: r.track === 'Full-Time' ? 'Full-Time' : 'Internship',
    department: r.department || 'Operations',
    location: r.location || 'Lucknow',
    duration: r.duration || (r.track === 'Full-Time' ? 'Full-Time' : '3 – 6 Months'),
    compensation: r.compensation || '',
    monthly_salary: Number(r.monthly_salary) || 0,
    daily_target_hours: Number(r.daily_target_hours) || 9,
    working_days_per_month: Number(r.working_days_per_month) || 26,
    notice_period_days: r.notice_period_days != null ? Number(r.notice_period_days) : 15,
    work_timings: r.work_timings || '',
    highlights: r.highlights || '',
    terms_conditions: r.terms_conditions || '',
    leaves_per_week: r.leaves_per_week ?? null,
    leaves_per_month: r.leaves_per_month ?? null,
    leaves_per_year: r.leaves_per_year ?? null,
    leaves_total: r.leaves_total ?? null,
    casual_leaves: r.casual_leaves != null ? Number(r.casual_leaves) : 6,
    holiday_leaves: r.holiday_leaves != null ? Number(r.holiday_leaves) : 10,
    medical_leaves: r.medical_leaves != null ? Number(r.medical_leaves) : 6,
    leave_clauses: r.leave_clauses || '',
    status: r.status === 'Not recruiting' ? 'Not recruiting' : 'Recruiting',
  }))

  return NextResponse.json({ roles })
}

export async function POST(request: NextRequest) {
  const guard = await requireStrictAdmin()
  if (!guard.ok) {
    return NextResponse.json({ error: guard.error }, { status: guard.status })
  }

  const sb2 = getSupabase2Admin()
  if (!sb2) {
    return NextResponse.json({ error: 'Supabase 2 is not configured.' }, { status: 500 })
  }

  const body = (await request.json()) as {
    title?: string
    track?: 'Internship' | 'Full-Time'
    department?: string
    location?: string
    duration?: string
    compensation?: string
    monthly_salary?: number | null
    daily_target_hours?: number | null
    working_days_per_month?: number | null
    notice_period_days?: number | null
    work_timings?: string
    highlights?: string
    terms_conditions?: string
    leaves_per_week?: number | null
    leaves_per_month?: number | null
    leaves_per_year?: number | null
    leaves_total?: number | null
    casual_leaves?: number | null
    holiday_leaves?: number | null
    medical_leaves?: number | null
    leave_clauses?: string
  }

  const title = body.title?.trim()
  if (!title) {
    return NextResponse.json({ error: 'Role title is required.' }, { status: 400 })
  }

  const toNumOrNull = (v: unknown) => {
    if (v === '' || v === null || v === undefined) return null
    const n = Number(v)
    return Number.isFinite(n) && n >= 0 ? n : null
  }

  const track = body.track === 'Full-Time' ? 'Full-Time' : 'Internship'
  const { data, error } = await sb2
    .from('career_roles')
    .insert({
      title,
      track,
      department: body.department?.trim() || 'Operations',
      location: body.location?.trim() || 'Lucknow / Hybrid',
      duration: body.duration?.trim() || (track === 'Full-Time' ? 'Full-Time' : '3 – 6 Months'),
      compensation: body.compensation?.trim() || '',
      monthly_salary: toNumOrNull(body.monthly_salary) ?? 0,
      daily_target_hours: toNumOrNull(body.daily_target_hours) ?? 9,
      working_days_per_month: Math.max(1, Math.round(toNumOrNull(body.working_days_per_month) ?? 26)),
      notice_period_days: Math.max(0, Math.round(toNumOrNull(body.notice_period_days) ?? (track === 'Full-Time' ? 30 : 15))),
      work_timings: body.work_timings?.trim() || 'Mon–Sat, 10:00 AM – 6:30 PM IST',
      highlights: body.highlights?.trim() || '',
      terms_conditions: body.terms_conditions?.trim() || '',
      leaves_per_week: toNumOrNull(body.leaves_per_week),
      leaves_per_month: toNumOrNull(body.leaves_per_month),
      leaves_per_year: toNumOrNull(body.leaves_per_year),
      casual_leaves: toNumOrNull(body.casual_leaves) ?? 0,
      holiday_leaves: toNumOrNull(body.holiday_leaves) ?? 0,
      medical_leaves: toNumOrNull(body.medical_leaves) ?? 0,
      leaves_total:
        toNumOrNull(body.leaves_total) ??
        (toNumOrNull(body.casual_leaves) ?? 0) +
          (toNumOrNull(body.holiday_leaves) ?? 0) +
          (toNumOrNull(body.medical_leaves) ?? 0),
      leave_clauses: body.leave_clauses?.trim() || '',
      status: 'Recruiting',
    })
    .select('id')
    .single()

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  return NextResponse.json({ success: true, recordId: data?.id })
}

export async function PATCH(request: NextRequest) {
  const guard = await requireStrictAdmin()
  if (!guard.ok) {
    return NextResponse.json({ error: guard.error }, { status: guard.status })
  }

  const sb2 = getSupabase2Admin()
  if (!sb2) {
    return NextResponse.json({ error: 'Supabase 2 is not configured.' }, { status: 500 })
  }

  const body = (await request.json()) as {
    recordId?: string
    status?: 'Recruiting' | 'Not recruiting'
    title?: string
    track?: 'Internship' | 'Full-Time'
    department?: string
    location?: string
    duration?: string
    compensation?: string
    monthly_salary?: number | null
    daily_target_hours?: number | null
    working_days_per_month?: number | null
    notice_period_days?: number | null
    work_timings?: string
    highlights?: string
    terms_conditions?: string
    leaves_per_week?: number | null
    leaves_per_month?: number | null
    leaves_per_year?: number | null
    leaves_total?: number | null
    casual_leaves?: number | null
    holiday_leaves?: number | null
    medical_leaves?: number | null
    leave_clauses?: string
  }

  if (!body.recordId) {
    return NextResponse.json({ error: 'recordId is required.' }, { status: 400 })
  }

  const toNumOrNull = (v: unknown) => {
    if (v === '' || v === null || v === undefined) return null
    const n = Number(v)
    return Number.isFinite(n) && n >= 0 ? n : null
  }

  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() }
  if (body.status) patch.status = body.status
  if (body.title !== undefined) patch.title = body.title.trim()
  if (body.track) patch.track = body.track
  if (body.department !== undefined) patch.department = body.department.trim()
  if (body.location !== undefined) patch.location = body.location.trim()
  if (body.duration !== undefined) patch.duration = body.duration.trim()
  if (body.compensation !== undefined) patch.compensation = body.compensation.trim()
  if (body.monthly_salary !== undefined) patch.monthly_salary = toNumOrNull(body.monthly_salary) ?? 0
  if (body.daily_target_hours !== undefined) patch.daily_target_hours = toNumOrNull(body.daily_target_hours) ?? 9
  if (body.working_days_per_month !== undefined) {
    patch.working_days_per_month = Math.max(1, Math.round(toNumOrNull(body.working_days_per_month) ?? 26))
  }
  if (body.notice_period_days !== undefined) {
    patch.notice_period_days = Math.max(0, Math.round(toNumOrNull(body.notice_period_days) ?? 0))
  }
  if (body.work_timings !== undefined) patch.work_timings = body.work_timings.trim()
  if (body.highlights !== undefined) patch.highlights = body.highlights.trim()
  if (body.terms_conditions !== undefined) patch.terms_conditions = body.terms_conditions.trim()
  if (body.leaves_per_week !== undefined) patch.leaves_per_week = toNumOrNull(body.leaves_per_week)
  if (body.leaves_per_month !== undefined) patch.leaves_per_month = toNumOrNull(body.leaves_per_month)
  if (body.leaves_per_year !== undefined) patch.leaves_per_year = toNumOrNull(body.leaves_per_year)
  if (body.casual_leaves !== undefined) patch.casual_leaves = toNumOrNull(body.casual_leaves) ?? 0
  if (body.holiday_leaves !== undefined) patch.holiday_leaves = toNumOrNull(body.holiday_leaves) ?? 0
  if (body.medical_leaves !== undefined) patch.medical_leaves = toNumOrNull(body.medical_leaves) ?? 0
  if (body.leaves_total !== undefined) {
    patch.leaves_total = toNumOrNull(body.leaves_total)
  } else if (
    body.casual_leaves !== undefined ||
    body.holiday_leaves !== undefined ||
    body.medical_leaves !== undefined
  ) {
    patch.leaves_total =
      (toNumOrNull(body.casual_leaves) ?? 0) +
      (toNumOrNull(body.holiday_leaves) ?? 0) +
      (toNumOrNull(body.medical_leaves) ?? 0)
  }
  if (body.leave_clauses !== undefined) patch.leave_clauses = body.leave_clauses.trim()

  const { error } = await sb2
    .from('career_roles')
    .update(patch)
    .eq('id', body.recordId)

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  return NextResponse.json({ success: true })
}

export async function DELETE(request: NextRequest) {
  const guard = await requireStrictAdmin()
  if (!guard.ok) {
    return NextResponse.json({ error: guard.error }, { status: guard.status })
  }

  const sb2 = getSupabase2Admin()
  if (!sb2) {
    return NextResponse.json({ error: 'Supabase 2 is not configured.' }, { status: 500 })
  }

  const recordId = new URL(request.url).searchParams.get('recordId')?.trim()
  if (!recordId) {
    return NextResponse.json({ error: 'recordId is required.' }, { status: 400 })
  }

  const { error } = await sb2.from('career_roles').delete().eq('id', recordId)
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  return NextResponse.json({ success: true })
}
