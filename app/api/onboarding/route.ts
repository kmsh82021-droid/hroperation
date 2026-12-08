import { NextResponse, type NextRequest } from 'next/server'
import { revalidatePath } from 'next/cache'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { getSupabase2Admin } from '@/lib/supabase/admin2'
import { sendEmail } from '@/lib/email'
import {
  acknowledgeEmployeeItAssetsInD1,
  upsertPendingAddressApprovalInD1,
} from '@/lib/it-assets-d1'
import { writeAuditLog } from '@/lib/audit'
import { uploadPassportPhotoToSanity } from '@/lib/sanity'
import { detectSafeImageMime } from '@/lib/security-utils'
import {
  getServerAccessContext,
  listAllStaffAccessMap,
  resolveTargetUserAccess,
} from '@/lib/rbac-server'
import {
  canManageOrg,
  canResetTargetFaceId,
  canViewTargetKyc,
} from '@/lib/rbac'

export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  const caller = await getServerAccessContext()
  if (!caller) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const isOnboardingAdmin = canManageOrg(caller.access.accessLevel)

  const sb2 = getSupabase2Admin()
  if (!sb2) {
    return NextResponse.json({
      completed: true,
      missingTable: true,
      isAdmin: isOnboardingAdmin,
      profile: null,
      allProfiles: [],
    })
  }

  const { data: own, error } = await sb2
    .from('employee_onboarding_profiles')
    .select(
      'user_id, phone, work_address, work_lat, work_lng, allowed_radius_m, face_photo_data_url, documents, terms_accepted, terms_accepted_at, is_locked, updated_at'
    )
    .eq('user_id', caller.userId)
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
        isAdmin: isOnboardingAdmin,
        profile: null,
        allProfiles: [],
      })
    }
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  const scope = new URL(request.url).searchParams.get('scope')
  let allProfiles: any[] = []
  if (scope === 'all' && isOnboardingAdmin) {
    const [{ data: rows }, { data: users }, staffAccess] = await Promise.all([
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
      listAllStaffAccessMap(),
    ])
    const byId = new Map((rows ?? []).map((r: any) => [r.user_id, r]))
    allProfiles = (users ?? [])
      .map((u: any) => {
        const targetLevel = staffAccess.accessByUserId.get(u.id)?.accessLevel ?? 'employee'
        const vis = canViewTargetKyc({
          actor: caller.access,
          targetLevel,
          isSelf: u.id === caller.userId,
        })
        if (vis === 'none') return null
        const rawOb = byId.get(u.id) ?? null
        let safeOnboarding = rawOb
        if (rawOb && vis === 'status_only') {
          const maskedDocs: Record<string, any> = {}
          if (rawOb.documents && typeof rawOb.documents === 'object') {
            for (const [docType, val] of Object.entries(rawOb.documents as Record<string, any>)) {
              if (!val || typeof val !== 'object') continue
              maskedDocs[docType] = {
                verified: Boolean(val.verified),
                purged_at: val.purged_at ?? null,
                masked_id: docType === 'pan' || docType === 'aadhaar' ? (val.masked_id ?? null) : null,
                url: null,
                name: val.verified ? 'Verified' : val.purged_at ? 'Purged' : 'Uploaded (Restricted)',
              }
            }
          }
          safeOnboarding = {
            ...rawOb,
            face_photo_data_url: null,
            work_address: null,
            work_lat: null,
            work_lng: null,
            documents: maskedDocs,
          }
        }
        return {
          user_id: u.id,
          name: u.display_name || u.full_name || u.email,
          email: u.email,
          onboarding: safeOnboarding,
        }
      })
      .filter(Boolean)
  }

  const emailLower = caller.email
  const [jobById, jobByEmail] = await Promise.all([
    sb2
      .from('employee_job_assignments')
      .select('role_title, terms_conditions, leave_clauses, notice_period_days')
      .eq('user_id', caller.userId)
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
    isAdmin: isOnboardingAdmin,
    profile: own ?? null,
    jobTerms,
    allProfiles,
  })
}

export async function POST(request: NextRequest) {
  const caller = await getServerAccessContext()
  if (!caller) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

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

  const { data: existing } = await sb2
    .from('employee_onboarding_profiles')
    .select('is_locked, allowed_radius_m')
    .eq('user_id', caller.userId)
    .maybeSingle()

  if (existing?.is_locked && !['founder', 'admin'].includes(caller.access.accessLevel)) {
    return NextResponse.json(
      {
        error:
          'Your Face ID and Work Location are already locked. Contact Founder / HR Admin to reset them.',
      },
      { status: 403 }
    )
  }

  let storedPhotoUrl: string | null = body.face_photo_data_url || null
  if (storedPhotoUrl && storedPhotoUrl.startsWith('data:image/')) {
    try {
      const commaIdx = storedPhotoUrl.indexOf(',')
      if (commaIdx !== -1) {
        const b64 = storedPhotoUrl.slice(commaIdx + 1)
        const buffer = Buffer.from(b64, 'base64')
        const detectedMime = detectSafeImageMime(buffer)
        if (detectedMime) {
          const uploaded = await uploadPassportPhotoToSanity({
            buffer,
            filename: 'onboarding-face.jpg',
            mimeType: detectedMime,
            email: caller.email || caller.userId,
          })
          storedPhotoUrl = uploaded.url
        }
      }
    } catch {
      // Non-fatal: keep data URL in onboarding profile if CDN upload fails
    }
  }

  const now = new Date().toISOString()
  const { error: upsertErr } = await sb2
    .from('employee_onboarding_profiles')
    .upsert(
      {
        user_id: caller.userId,
        phone,
        work_address: workAddress,
        work_lat: workLat,
        work_lng: workLng,
        allowed_radius_m: existing?.allowed_radius_m ?? 500,
        face_descriptor: body.face_descriptor,
        face_photo_data_url: storedPhotoUrl,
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

  await supabaseAdmin.from('user_profiles').update({ phone }).eq('id', caller.userId)

  // Acknowledge issued company IT assets (0 or listed) in Cloudflare D1
  await acknowledgeEmployeeItAssetsInD1(caller.userId).catch(() => {})

  // Record onboarding work address for mandatory Manager approval before attendance clock-in
  try {
    const { data: mgrLink } = await supabaseAdmin
      .from('user_approvers')
      .select('approver_id')
      .eq('user_id', caller.userId)
      .order('priority', { ascending: true })
      .limit(1)
      .maybeSingle()

    const managerId = (mgrLink as { approver_id?: string } | null)?.approver_id ?? null
    const autoApproved = caller.access.accessLevel === 'founder'

    await upsertPendingAddressApprovalInD1({
      userId: caller.userId,
      workAddress,
      workLat,
      workLng,
      managerId,
      autoApproved,
      reviewerName: caller.displayName,
    })

    if (!autoApproved && managerId) {
      const { data: mgrProfile } = await supabaseAdmin
        .from('user_profiles')
        .select('email, display_name, full_name')
        .eq('id', managerId)
        .maybeSingle()
      if (mgrProfile?.email) {
        const mgrName = mgrProfile.display_name || mgrProfile.full_name || 'Manager'
        await sendEmail({
          to: mgrProfile.email,
          subject: `[Action Required] Approve Onboarding Work Address for ${caller.displayName}`,
          html: `
            <div style="font-family: Arial, sans-serif; max-width: 580px; margin: 0 auto; padding: 18px; color: #1e293b;">
              <h3 style="margin-top: 0;">Hi ${mgrName},</h3>
              <p><strong>${caller.displayName}</strong> (${caller.email}) has submitted their onboarding work address and Face ID:</p>
              <p style="background: #f8fafc; border-left: 3px solid #f59e0b; padding: 10px 12px;">
                <strong>Work Address:</strong> ${workAddress}<br/>
                <strong>Coordinates:</strong> ${workLat.toFixed(5)}, ${workLng.toFixed(5)}
              </p>
              <p>They cannot mark attendance until you approve their work address.</p>
              <p><a href="https://zivicnexus.com/company/onboarding" style="background: #16a34a; color: #fff; padding: 10px 16px; border-radius: 6px; text-decoration: none; display: inline-block; font-weight: bold;">Approve Work Address in Portal</a></p>
            </div>
          `,
        }).catch(() => {})
      }
    }
  } catch {
    // Non-fatal
  }

  // Also set the onboarding photo as the user's PFP so it is shown to everyone
  if (storedPhotoUrl && storedPhotoUrl.startsWith('http')) {
    try {
      const { data: authRes } = await supabaseAdmin.auth.admin.getUserById(caller.userId)
      if (authRes?.user) {
        const prevMeta = (authRes.user.user_metadata ?? {}) as Record<string, unknown>
        await supabaseAdmin.auth.admin.updateUserById(caller.userId, {
          user_metadata: { ...prevMeta, avatar_url: storedPhotoUrl },
        })
      }
    } catch {
      // Non-fatal
    }
  }

  revalidatePath('/', 'layout')
  revalidatePath('/directory')
  revalidatePath('/hierarchy')
  revalidatePath('/settings')

  return NextResponse.json({ success: true })
}

export async function PATCH(request: NextRequest) {
  const caller = await getServerAccessContext()
  if (!caller) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = (await request.json()) as {
    user_id?: string
    action?: 'reset' | 'update_radius'
    allowed_radius_m?: number
  }

  if (!body.user_id || !body.action) {
    return NextResponse.json({ error: 'user_id and action are required.' }, { status: 400 })
  }

  const target = await resolveTargetUserAccess(body.user_id)
  if (!canResetTargetFaceId({ actor: caller.access, targetLevel: target.access.accessLevel })) {
    return NextResponse.json(
      { error: 'Not authorized to reset Face ID or onboarding settings for this user.' },
      { status: 403 }
    )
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

    await writeAuditLog({
      actorId: caller.userId,
      actorEmail: caller.email,
      action: 'face_id_reset',
      entityTable: 'employee_onboarding_profiles',
      entityId: body.user_id,
    })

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
