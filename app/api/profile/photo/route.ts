import { NextResponse } from 'next/server'
import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { getSupabase2Admin } from '@/lib/supabase/admin2'
import { findSanityPassportPhotoByEmail, uploadPassportPhotoToSanity } from '@/lib/sanity'
import { detectSafeImageMime } from '@/lib/security-utils'

export const dynamic = 'force-dynamic'

const MAX_PHOTO_BYTES = 3 * 1024 * 1024 // 3 MB

export async function GET() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  // Live SB1 schema: avatar_url is stored in auth.users.user_metadata (user_profiles has no avatar_url column)
  const [{ data: profile }, authUserRes] = await Promise.all([
    supabaseAdmin.from('user_profiles').select('id, email').eq('id', user.id).maybeSingle(),
    supabaseAdmin.auth.admin.getUserById(user.id).catch(() => ({ data: { user: null }, error: new Error('lookup_failed') })),
  ])

  const fetchedAuthUser = authUserRes?.data?.user ?? null
  const prevMeta = (fetchedAuthUser?.user_metadata ?? user.user_metadata ?? {}) as Record<string, unknown>
  let avatarUrl =
    typeof prevMeta.avatar_url === 'string' && prevMeta.avatar_url.trim()
      ? prevMeta.avatar_url
      : null

  // If user has no profile picture yet, auto-sync their passport photo uploaded during /careers application!
  const lookupEmail = profile?.email || user.email || ''
  if (!avatarUrl && lookupEmail) {
    try {
      const passportUrl = await findSanityPassportPhotoByEmail(lookupEmail)
      if (passportUrl) {
        avatarUrl = passportUrl
        // Only write metadata if we loaded fresh authoritative user_metadata (avoid clobbering newer keys)
        if (fetchedAuthUser) {
          await supabaseAdmin.auth.admin
            .updateUserById(user.id, {
              user_metadata: { ...prevMeta, avatar_url: passportUrl },
            })
            .catch(() => {})
        }
      }
    } catch (err) {
      console.error('[profile/photo] Sanity passport lookup failed:', err)
    }
  }

  return NextResponse.json({ avatarUrl })
}

export async function POST(request: Request) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  let formData: FormData
  try {
    formData = await request.formData()
  } catch {
    return NextResponse.json({ error: 'Invalid multipart form payload.' }, { status: 400 })
  }

  const entry = formData.get('photo')
  if (!(entry instanceof File) || entry.size === 0) {
    return NextResponse.json({ error: 'Please select a photo to upload.' }, { status: 400 })
  }
  const photo = entry

  if (photo.size > MAX_PHOTO_BYTES) {
    return NextResponse.json({ error: 'Photo must be under 3 MB.' }, { status: 400 })
  }

  const buffer = Buffer.from(await photo.arrayBuffer())
  // Verify actual image magic bytes (never trust empty or spoofed Content-Type headers)
  const detectedMime = detectSafeImageMime(buffer)
  if (!detectedMime) {
    return NextResponse.json(
      { error: 'Please upload a valid JPG, PNG, or WebP passport photo.' },
      { status: 400 }
    )
  }

  try {
    // Load authoritative auth user metadata BEFORE uploading so we never clobber concurrent metadata updates
    const { data: existingAuth, error: existingErr } = await supabaseAdmin.auth.admin.getUserById(user.id)
    if (existingErr || !existingAuth?.user) {
      return NextResponse.json(
        { error: existingErr?.message || 'Unable to load user metadata.' },
        { status: 500 }
      )
    }

    const { url } = await uploadPassportPhotoToSanity({
      buffer,
      filename: photo.name || 'passport-photo.jpg',
      mimeType: detectedMime,
      email: user.email || user.id,
    })

    const prevMeta = (existingAuth.user.user_metadata ?? {}) as Record<string, unknown>

    const { error: updErr } = await supabaseAdmin.auth.admin.updateUserById(user.id, {
      user_metadata: { ...prevMeta, avatar_url: url },
    })

    if (updErr) {
      return NextResponse.json({ error: updErr.message }, { status: 500 })
    }

    // Also replace the onboarding image in SB2 so Onboarding & KYC shows the updated photo
    // while keeping existing Face ID biometric descriptor intact.
    const sb2 = getSupabase2Admin()
    if (sb2) {
      try {
        await sb2
          .from('employee_onboarding_profiles')
          .update({
            face_photo_data_url: url,
            updated_at: new Date().toISOString(),
          })
          .eq('user_id', user.id)
      } catch {
        // Non-fatal if user has no onboarding row yet
      }
    }

    revalidatePath('/', 'layout')
    revalidatePath('/settings')
    revalidatePath('/directory')
    revalidatePath(`/directory/${user.id}`)
    revalidatePath('/hierarchy')

    return NextResponse.json({ success: true, avatarUrl: url })
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to upload profile photo.' },
      { status: 500 }
    )
  }
}
