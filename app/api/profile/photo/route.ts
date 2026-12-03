import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { findSanityPassportPhotoByEmail, uploadPassportPhotoToSanity } from '@/lib/sanity'

export const dynamic = 'force-dynamic'

const ALLOWED_IMAGE_TYPES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp'])
const MAX_PHOTO_BYTES = 3 * 1024 * 1024 // 3 MB

export async function GET() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const { data: profile } = await supabaseAdmin
    .from('user_profiles')
    .select('id, email, avatar_url')
    .eq('id', user.id)
    .maybeSingle()

  let avatarUrl = profile?.avatar_url || null

  // If user has no profile picture yet, auto-sync their passport photo uploaded during /careers application!
  if (!avatarUrl && (profile?.email || user.email)) {
    const passportUrl = await findSanityPassportPhotoByEmail(profile?.email || user.email || '')
    if (passportUrl) {
      avatarUrl = passportUrl
      await supabaseAdmin
        .from('user_profiles')
        .update({ avatar_url: passportUrl })
        .eq('id', user.id)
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

  const formData = await request.formData()
  const photo = formData.get('photo') as File | null

  if (!photo || photo.size === 0) {
    return NextResponse.json({ error: 'Please select a photo to upload.' }, { status: 400 })
  }

  if (photo.size > MAX_PHOTO_BYTES) {
    return NextResponse.json({ error: 'Photo must be under 3 MB.' }, { status: 400 })
  }

  const mimeType = (photo.type || 'image/jpeg').toLowerCase()
  if (!ALLOWED_IMAGE_TYPES.has(mimeType)) {
    return NextResponse.json(
      { error: 'Please upload a JPG, PNG, or WebP passport photo.' },
      { status: 400 }
    )
  }

  try {
    const buffer = Buffer.from(await photo.arrayBuffer())
    const { url } = await uploadPassportPhotoToSanity({
      buffer,
      filename: photo.name || 'passport-photo.jpg',
      mimeType,
      email: user.email || user.id,
    })

    const { error: updErr } = await supabaseAdmin
      .from('user_profiles')
      .update({ avatar_url: url })
      .eq('id', user.id)

    if (updErr) {
      return NextResponse.json({ error: updErr.message }, { status: 500 })
    }

    return NextResponse.json({ success: true, avatarUrl: url })
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to upload profile photo.' },
      { status: 500 }
    )
  }
}
