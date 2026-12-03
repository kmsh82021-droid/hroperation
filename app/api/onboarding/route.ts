import { NextResponse, type NextRequest } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { getSupabase2Admin } from '@/lib/supabase/admin2'

export const dynamic = 'force-dynamic'

async function getAuthContext() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return null

  const { data: roleRows } = await supabaseAdmin
    .from('user_roles')
    .select('role')
    .eq('user_id', user.id)
  const roles = (roleRows ?? []).map((r: { role: string }) => String(r.role).toLowerCase())
  const isAdmin = roles.includes('admin') || roles.includes('director')

  return { user, roles, isAdmin }
}

export async function GET(request: NextRequest) {
  const ctx = await getAuthContext()
  if (!ctx) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const sb2 = getSupabase2Admin()
  if (!sb2) {
    return NextResponse.json({
      completed: true,
      missingTable: true,
      isAdmin: ctx.isAdmin,
      profile: null,
      allProfiles: [],
    })
  }

  const { data: own, error } = await sb2
    .from('employee_onboarding_profiles')
    .select(
      'user_id, phone, work_address, work_lat, work_lng, allowed_radius_m, face_photo_data_url, documents, terms_accepted, terms_accepted_at, is_locked, updated_at'
    )
    .eq('user_id', ctx.user.id)
    .maybeSingle()

  if (error) {
    const missingTable =
      error.code === 'PGRST205' ||
      error.code === '42P01' ||
      String(error.message || '').includes('schema cache')
    if (missingTable) {
      return NextResponse.json({
        completed: true,
        missingTable: true,
        isAdmin: ctx.isAdmin,
        profile: null,
        allProfiles: [],
      })
    }
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  const scope = new URL(request.url).searchParams.get('scope')
  let allProfiles: any[] = []
  if (scope === 'all' && ctx.isAdmin) {
    const [{ data: rows }, { data: users }] = await Promise.all([
      sb2
        .from('employee_onboarding_profiles')
        .select(
          'user_id, phone, work_address, work_lat, work_lng, allowed_radius_m, face_photo_data_url, documents, terms_accepted, terms_accepted_at, is_locked, updated_at'
        )
        .order('updated_at', { ascending: false }),
      supabaseAdmin
        .from('user_profiles')
        .select('id, email, full_name, display_name, is_active')
        .eq('is_active', true)
        .order('full_name'),
    ])
    const byId = new Map((rows ?? []).map((r: any) => [r.user_id, r]))
    allProfiles = (users ?? []).map((u: any) => ({
      user_id: u.id,
      name: u.display_name || u.full_name || u.email,
      email: u.email,
      onboarding: byId.get(u.id) ?? null,
    }))
  }

  // Also fetch the employee's assigned job Terms & Conditions so onboarding displays the exact job T&C
  const emailLower = (ctx.user.email || '').trim().toLowerCase()
  const [jobById, jobByEmail] = await Promise.all([
    sb2
      .from('employee_job_assignments')
      .select('role_title, terms_conditions, leave_clauses, notice_period_days')
      .eq('user_id', ctx.user.id)
      .eq('status', 'active')
      .maybeSingle(),
    emailLower
      ? sb2
          .from('employee_job_assignments')
          .select('role_title, terms_conditions, leave_clauses, notice_period_days')
          .eq('employee_email', emailLower)
          .eq('status', 'active')
          .maybeSingle()
      : Promise.resolve({ data: null }),
  ])
  const jobTerms = jobById.data || jobByEmail.data || null

  return NextResponse.json({
    completed: Boolean(own && own.terms_accepted),
    missingTable: false,
    isAdmin: ctx.isAdmin,
    profile: own ?? null,
    jobTerms,
    allProfiles,
  })
}

export async function POST(request: NextRequest) {
  const ctx = await getAuthContext()
  if (!ctx) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = (await request.json()) as {
    phone?: string
    work_address?: string
    work_lat?: number
    work_lng?: number
    face_descriptor?: number[]
    face_photo_data_url?: string
    documents?: Record<string, { url: string; name: string }>
    terms_accepted?: boolean
  }

  const phone = (body.phone || '').trim()
  const workAddress = (body.work_address || '').trim()
  const workLat = Number(body.work_lat)
  const workLng = Number(body.work_lng)

  if (!phone || phone.length < 7) {
    return NextResponse.json({ error: 'Please enter a valid phone number.' }, { status: 400 })
  }
  if (!workAddress || workAddress.length < 6) {
    return NextResponse.json({ error: 'Please enter your complete work address.' }, { status: 400 })
  }
  if (!Number.isFinite(workLat) || !Number.isFinite(workLng)) {
    return NextResponse.json(
      { error: 'Please capture your GPS work location before submitting.' },
      { status: 400 }
    )
  }
  if (!Array.isArray(body.face_descriptor) || body.face_descriptor.length !== 128) {
    return NextResponse.json(
      { error: 'Please capture a clear Face ID photo before submitting.' },
      { status: 400 }
    )
  }
  if (!body.terms_accepted) {
    return NextResponse.json(
      { error: 'You must accept the Terms & Conditions to complete registration.' },
      { status: 400 }
    )
  }

  const sb2 = getSupabase2Admin()
  if (!sb2) {
    return NextResponse.json({ error: 'Supabase 2 is not configured.' }, { status: 500 })
  }

  // Check lock status (non-admins cannot overwrite once locked)
  const { data: existing } = await sb2
    .from('employee_onboarding_profiles')
    .select('is_locked, allowed_radius_m')
    .eq('user_id', ctx.user.id)
    .maybeSingle()

  if (existing?.is_locked && !ctx.isAdmin) {
    return NextResponse.json(
      {
        error:
          'Your Face ID and Work Location are already locked. Contact Founder / Admin to reset them.',
      },
      { status: 403 }
    )
  }

  const now = new Date().toISOString()
  const { error: upsertErr } = await sb2
    .from('employee_onboarding_profiles')
    .upsert(
      {
        user_id: ctx.user.id,
        phone,
        work_address: workAddress,
        work_lat: workLat,
        work_lng: workLng,
        allowed_radius_m: existing?.allowed_radius_m ?? 500,
        face_descriptor: body.face_descriptor,
        face_photo_data_url: body.face_photo_data_url || null,
        documents: body.documents && typeof body.documents === 'object' ? body.documents : {},
        terms_accepted: true,
        terms_accepted_at: now,
        is_locked: true,
        updated_at: now,
      },
      { onConflict: 'user_id' }
    )

  if (upsertErr) {
    return NextResponse.json({ error: upsertErr.message }, { status: 500 })
  }

  // Sync phone number into user_profiles as well
  await supabaseAdmin
    .from('user_profiles')
    .update({ phone })
    .eq('id', ctx.user.id)

  return NextResponse.json({ success: true })
}

export async function PATCH(request: NextRequest) {
  const ctx = await getAuthContext()
  if (!ctx) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!ctx.isAdmin) {
    return NextResponse.json({ error: 'Admin access required.' }, { status: 403 })
  }

  const body = (await request.json()) as {
    user_id?: string
    action?: 'reset' | 'update_radius'
    allowed_radius_m?: number
  }

  if (!body.user_id || !body.action) {
    return NextResponse.json({ error: 'user_id and action are required.' }, { status: 400 })
  }

  const sb2 = getSupabase2Admin()
  if (!sb2) {
    return NextResponse.json({ error: 'Supabase 2 is not configured.' }, { status: 500 })
  }

  if (body.action === 'reset') {
    const { error } = await sb2
      .from('employee_onboarding_profiles')
      .delete()
      .eq('user_id', body.user_id)
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    return NextResponse.json({ success: true })
  }

  if (body.action === 'update_radius') {
    const radius = Math.min(50000, Math.max(50, Math.round(Number(body.allowed_radius_m) || 500)))
    const { error } = await sb2
      .from('employee_onboarding_profiles')
      .update({ allowed_radius_m: radius, updated_at: new Date().toISOString() })
      .eq('user_id', body.user_id)
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    return NextResponse.json({ success: true, allowed_radius_m: radius })
  }

  return NextResponse.json({ error: 'Unsupported action.' }, { status: 400 })
}
