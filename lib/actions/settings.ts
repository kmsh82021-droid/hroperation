'use server'

import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { revalidatePath } from 'next/cache'
import { writeAuditLog } from '@/lib/audit'
import { getServerAccessContext } from '@/lib/rbac-server'
import { canManageOrg } from '@/lib/rbac'

// Step 1: generate a signed upload URL — browser uploads directly to Supabase
export async function getAvatarUploadUrl(contentType: string): Promise<{ success: boolean; signedUrl?: string; path?: string; publicUrl?: string; error?: string }> {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return { success: false, error: 'Not authenticated' }

    const ext = contentType === 'image/png' ? 'png' : contentType === 'image/webp' ? 'webp' : 'jpg'
    const path = `${user.id}/avatar.${ext}`

    const { data, error } = await supabaseAdmin.storage
      .from('avatars')
      .createSignedUploadUrl(path, { upsert: true })

    if (error) return { success: false, error: error.message }

    const { data: { publicUrl } } = supabaseAdmin.storage.from('avatars').getPublicUrl(path)

    return { success: true, signedUrl: data.signedUrl, path, publicUrl }
  } catch (err: any) {
    return { success: false, error: err?.message ?? 'Failed to prepare upload' }
  }
}

// Step 2: save the public URL to auth.users.user_metadata (user_profiles has no avatar_url column)
export async function saveAvatarUrl(publicUrl: string): Promise<{ success: boolean; url?: string; error?: string }> {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return { success: false, error: 'Not authenticated' }

    const urlWithCacheBuster = `${publicUrl}?t=${Date.now()}`
    const { data: existingAuth } = await supabaseAdmin.auth.admin.getUserById(user.id)
    const prevMeta = (existingAuth?.user?.user_metadata ?? {}) as Record<string, unknown>

    const { error } = await supabaseAdmin.auth.admin.updateUserById(user.id, {
      user_metadata: { ...prevMeta, avatar_url: urlWithCacheBuster },
    })
    if (error) return { success: false, error: error.message }

    revalidatePath('/settings')
    revalidatePath('/directory')
    revalidatePath('/hierarchy')

    return { success: true, url: urlWithCacheBuster }
  } catch (err: any) {
    return { success: false, error: err?.message ?? 'Failed to save photo' }
  }
}

export async function updateProfile(formData: FormData): Promise<{ success: boolean; error?: string }> {
  const ctx = await getServerAccessContext()
  if (!ctx) return { success: false, error: 'Not authenticated' }

  const fullName = String(formData.get('full_name') ?? '').trim()
  const displayName = String(formData.get('display_name') ?? '').trim() || null
  const phone = String(formData.get('phone') ?? '').trim() || null
  const jobTitle = String(formData.get('job_title') ?? '').trim() || null
  let gender = String(formData.get('gender') ?? '').trim() || null
  let departmentId = String(formData.get('department_id') ?? '').trim() || null
  const rawBirthday = String(formData.get('birthday') ?? '').trim()

  if (departmentId === 'none') departmentId = null
  if (gender === 'none') gender = 'prefer_not_to_say'
  if (!fullName) return { success: false, error: 'Full name is required' }

  // Get previous gender before updating
  const { data: prevProfile } = await supabaseAdmin
    .from('user_profiles')
    .select('gender')
    .eq('id', ctx.userId)
    .maybeSingle()

  // SECURITY: Regular employees cannot self-edit their own designation or department
  const canEditOrgFields = canManageOrg(ctx.access.accessLevel)
  const updatePayload: Record<string, unknown> = {
    full_name: fullName,
    display_name: displayName,
    phone,
    gender,
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(rawBirthday)) {
    updatePayload.birthday = rawBirthday
  }
  if (canEditOrgFields) {
    if (formData.has('job_title')) updatePayload.designation = jobTitle
    if (formData.has('department_id')) updatePayload.department_id = departmentId
  }

  const { error } = await (supabaseAdmin as any)
    .from('user_profiles')
    .update(updatePayload)
    .eq('id', ctx.userId)

  if (error) return { success: false, error: error.message }

  // Handle maternity leave based on gender change
  const currentYear = new Date().getFullYear()
  const wasFemaleBefore = prevProfile?.gender === 'female'
  const isNowFemale = gender === 'female'

  if (!wasFemaleBefore && isNowFemale) {
    await supabaseAdmin
      .from('leave_balances')
      .upsert(
        { user_id: ctx.userId, leave_type: 'maternity', total: 260, year: currentYear },
        { onConflict: 'user_id,leave_type,year', ignoreDuplicates: true }
      )
  } else if (wasFemaleBefore && !isNowFemale) {
    await supabaseAdmin
      .from('leave_balances')
      .delete()
      .eq('user_id', ctx.userId)
      .eq('leave_type', 'maternity')
  }

  revalidatePath('/settings')
  revalidatePath('/leave')
  revalidatePath('/directory')
  return { success: true }
}

export async function setApprovers(approverIds: string[], targetUserId?: string): Promise<{ success: boolean; error?: string }> {
  const ctx = await getServerAccessContext()
  if (!ctx) return { success: false, error: 'Not authenticated' }

  // SECURITY: Employees must NOT be able to pick their own approvers (separation of duties)
  if (!canManageOrg(ctx.access.accessLevel)) {
    return {
      success: false,
      error: 'Reporting managers & leave approvers are managed by HR Admin / Leadership only.',
    }
  }

  const subjectId = targetUserId?.trim() || ctx.userId
  if (approverIds.length > 3) return { success: false, error: 'Maximum 3 approvers allowed' }
  if (approverIds.includes(subjectId)) {
    return { success: false, error: 'A user cannot be assigned as their own leave approver.' }
  }

  await supabaseAdmin.from('user_approvers').delete().eq('user_id', subjectId)

  if (approverIds.length > 0) {
    const inserts = approverIds.map((approverId, idx) => ({
      user_id: subjectId,
      approver_id: approverId,
      priority: idx + 1,
    }))
    const { error } = await supabaseAdmin.from('user_approvers').insert(inserts)
    if (error) return { success: false, error: error.message }
  }

  await writeAuditLog({
    actorId: ctx.userId,
    actorEmail: ctx.email,
    action: 'approver_updated',
    entityTable: 'user_approvers',
    entityId: subjectId,
    afterData: { approver_ids: approverIds },
  })

  revalidatePath('/settings')
  revalidatePath('/hierarchy')
  revalidatePath('/admin/org')
  return { success: true }
}

export async function updateKioskPin(pin: string): Promise<{ success: boolean; error?: string }> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { success: false, error: 'Not authenticated' }

  if (!/^\d{4,6}$/.test(pin)) return { success: false, error: 'PIN must be 4–6 digits' }

  const { data: existingAuth } = await supabaseAdmin.auth.admin.getUserById(user.id)
  const prevMeta = (existingAuth?.user?.user_metadata ?? {}) as Record<string, unknown>
  const { error } = await supabaseAdmin.auth.admin.updateUserById(user.id, {
    user_metadata: { ...prevMeta, kiosk_pin: pin },
  })

  if (error) return { success: false, error: error.message }

  await writeAuditLog({
    actorId: user.id,
    actorEmail: user.email ?? '',
    action: 'kiosk_pin_updated',
    entityTable: 'auth.users',
    entityId: user.id,
  })

  revalidatePath('/settings')
  return { success: true }
}

export async function clearKioskPin(): Promise<{ success: boolean; error?: string }> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { success: false, error: 'Not authenticated' }

  const { data: existingAuth } = await supabaseAdmin.auth.admin.getUserById(user.id)
  const prevMeta = (existingAuth?.user?.user_metadata ?? {}) as Record<string, unknown>
  const { error } = await supabaseAdmin.auth.admin.updateUserById(user.id, {
    user_metadata: { ...prevMeta, kiosk_pin: null },
  })

  if (error) return { success: false, error: error.message }

  revalidatePath('/settings')
  return { success: true }
}

// ── Profile extras: bio, hobbies, social links, cover photo ─────────────────

interface ProfileExtras {
  bio: string | null
  hobbies: string[]
  linkedin_url: string | null
  instagram_url: string | null
  twitter_url: string | null
  facebook_url: string | null
  discord_url: string | null
  teams_url: string | null
  website_url: string | null
  cover_photo_url: string | null
  cover_position: number | null
}

const EXTRAS_BUCKET = 'profile-extras'
const EXTRAS_PATH = (userId: string) => `${userId}/extras.json`

async function ensureExtrasBucket() {
  const { error } = await supabaseAdmin.storage.createBucket(EXTRAS_BUCKET, {
    public: false,
    fileSizeLimit: 102400,
  })
  if (error && !error.message.includes('already exists') && !error.message.includes('duplicate')) {
    console.error('Bucket creation error:', error.message)
  }
}

export async function getProfileExtras(userId: string): Promise<ProfileExtras> {
  try {
    const { data, error } = await supabaseAdmin.storage.from(EXTRAS_BUCKET).download(EXTRAS_PATH(userId))
    if (error || !data) {
      return { bio: null, hobbies: [], linkedin_url: null, instagram_url: null, twitter_url: null, facebook_url: null, discord_url: null, teams_url: null, website_url: null, cover_photo_url: null, cover_position: null }
    }
    const text = await data.text()
    const parsed = JSON.parse(text)
    return {
      bio: parsed.bio ?? null,
      hobbies: Array.isArray(parsed.hobbies) ? parsed.hobbies : [],
      linkedin_url: parsed.linkedin_url ?? null,
      instagram_url: parsed.instagram_url ?? null,
      twitter_url: parsed.twitter_url ?? null,
      facebook_url: parsed.facebook_url ?? null,
      discord_url: parsed.discord_url ?? null,
      teams_url: parsed.teams_url ?? null,
      website_url: parsed.website_url ?? null,
      cover_photo_url: parsed.cover_photo_url ?? null,
      cover_position: parsed.cover_position ?? null,
    }
  } catch {
    return { bio: null, hobbies: [], linkedin_url: null, instagram_url: null, twitter_url: null, facebook_url: null, discord_url: null, teams_url: null, website_url: null, cover_photo_url: null, cover_position: null }
  }
}

async function writeExtras(userId: string, extras: ProfileExtras): Promise<string | null> {
  await ensureExtrasBucket()
  const buffer = Buffer.from(JSON.stringify(extras), 'utf-8')
  const { error } = await supabaseAdmin.storage
    .from(EXTRAS_BUCKET)
    .upload(EXTRAS_PATH(userId), buffer, { upsert: true, contentType: 'text/plain' })
  return error ? error.message : null
}

export async function updateProfileExtras(data: {
  bio: string | null
  hobbies: string[]
  linkedin_url: string | null
  instagram_url: string | null
  twitter_url: string | null
  facebook_url: string | null
  discord_url: string | null
  teams_url: string | null
  website_url: string | null
}): Promise<{ success: boolean; error?: string }> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { success: false, error: 'Not authenticated' }

  const existing = await getProfileExtras(user.id)
  const err = await writeExtras(user.id, { ...data, cover_photo_url: existing.cover_photo_url, cover_position: existing.cover_position })
  if (err) return { success: false, error: err }

  revalidatePath('/settings')
  revalidatePath('/directory')
  revalidatePath(`/directory/${user.id}`)
  return { success: true }
}

export async function updateJoinedAt(dateStr: string): Promise<{ success: boolean; error?: string }> {
  const ctx = await getServerAccessContext()
  if (!ctx) return { success: false, error: 'Not authenticated' }
  if (!canManageOrg(ctx.access.accessLevel)) {
    return { success: false, error: 'Joining date can only be updated by HR Admin / Leadership.' }
  }

  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return { success: false, error: 'Invalid date format' }

  const { error } = await (supabaseAdmin as any)
    .from('user_profiles')
    .update({ joining_date: dateStr })
    .eq('id', ctx.userId)

  if (error) return { success: false, error: error.message }

  revalidatePath('/settings')
  revalidatePath('/directory')
  revalidatePath(`/directory/${ctx.userId}`)
  return { success: true }
}

export async function saveCoverPosition(position: number): Promise<{ success: boolean; error?: string }> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { success: false, error: 'Not authenticated' }

  const existing = await getProfileExtras(user.id)
  const err = await writeExtras(user.id, { ...existing, cover_position: Math.round(position) })
  if (err) return { success: false, error: err }

  revalidatePath(`/directory/${user.id}`)
  return { success: true }
}

export async function getCoverUploadUrl(contentType: string, userId: string): Promise<{ success: boolean; signedUrl?: string; path?: string; publicUrl?: string; error?: string }> {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user || user.id !== userId) return { success: false, error: 'Not authenticated' }

    const ext = contentType === 'image/png' ? 'png' : contentType === 'image/webp' ? 'webp' : 'jpg'
    const path = `${user.id}/cover.${ext}`

    const { data, error } = await supabaseAdmin.storage.from('avatars').createSignedUploadUrl(path, { upsert: true })
    if (error) return { success: false, error: error.message }

    const { data: { publicUrl } } = supabaseAdmin.storage.from('avatars').getPublicUrl(path)
    return { success: true, signedUrl: data.signedUrl, path, publicUrl }
  } catch (err: any) {
    return { success: false, error: err?.message ?? 'Failed to prepare upload' }
  }
}

export async function saveCoverUrl(publicUrl: string): Promise<{ success: boolean; url?: string; error?: string }> {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return { success: false, error: 'Not authenticated' }

    const urlWithCacheBuster = `${publicUrl}?t=${Date.now()}`
    const existing = await getProfileExtras(user.id)
    const err = await writeExtras(user.id, { ...existing, cover_photo_url: urlWithCacheBuster })
    if (err) return { success: false, error: err }

    revalidatePath('/settings')
    revalidatePath(`/directory/${user.id}`)
    return { success: true, url: urlWithCacheBuster }
  } catch (err: any) {
    return { success: false, error: err?.message ?? 'Failed to save cover photo' }
  }
}
