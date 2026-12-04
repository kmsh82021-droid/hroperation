import { NextResponse, type NextRequest } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { writeAuditLog } from '@/lib/audit'
import {
  type AccessLevel,
  isFounderEmail,
  resolveInitialAccessFromLark,
} from '@/lib/rbac'
import {
  persistUserAccessControl,
  readD1StaffAccess,
} from '@/lib/rbac-server'

const LARK_API_BASE = 'https://open.larksuite.com/open-apis'

function redirectToLoginWithError(origin: string, message: string) {
  const url = new URL('/login', origin)
  url.searchParams.set('error', message)
  const res = NextResponse.redirect(url)
  res.cookies.delete('lark_oauth_state')
  return res
}

async function getLarkAppAccessToken(): Promise<string> {
  const res = await fetch(`${LARK_API_BASE}/auth/v3/app_access_token/internal`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      app_id: process.env.LARK_APP_ID,
      app_secret: process.env.LARK_APP_SECRET,
    }),
    cache: 'no-store',
  })
  const data = (await res.json()) as {
    code: number
    msg?: string
    app_access_token?: string
  }
  if (!res.ok || data.code !== 0 || !data.app_access_token) {
    throw new Error(data.msg || 'Failed to obtain Lark app token')
  }
  return data.app_access_token
}

async function exchangeCodeForUserAccessToken(appAccessToken: string, code: string): Promise<string> {
  const res = await fetch(`${LARK_API_BASE}/authen/v1/oidc/access_token`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${appAccessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      grant_type: 'authorization_code',
      code,
    }),
    cache: 'no-store',
  })
  const data = (await res.json()) as {
    code: number
    msg?: string
    data?: { access_token?: string }
  }
  if (!res.ok || data.code !== 0 || !data.data?.access_token) {
    throw new Error(data.msg || 'Failed to exchange Lark authorization code')
  }
  return data.data.access_token
}

async function fetchLarkUserInfo(userAccessToken: string) {
  const res = await fetch(`${LARK_API_BASE}/authen/v1/user_info`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${userAccessToken}` },
    cache: 'no-store',
  })
  const data = (await res.json()) as {
    code: number
    msg?: string
    data?: {
      name?: string
      en_name?: string
      email?: string
      enterprise_email?: string
      avatar_url?: string
      open_id?: string
      user_id?: string
    }
  }
  if (!res.ok || data.code !== 0 || !data.data) {
    throw new Error(data.msg || 'Failed to fetch Lark user info')
  }
  return data.data
}

async function fetchLarkContactDetail(userAccessToken: string, openId?: string) {
  if (!openId) return null
  try {
    const res = await fetch(
      `${LARK_API_BASE}/contact/v3/users/${encodeURIComponent(openId)}?user_id_type=open_id`,
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${userAccessToken}` },
        cache: 'no-store',
      }
    )
    const data = (await res.json()) as {
      code: number
      data?: {
        user?: {
          name?: string
          en_name?: string
          job_title?: string
          mobile?: string
          avatar?: { avatar_origin?: string; avatar_240?: string }
        }
      }
    }
    if (!res.ok || data.code !== 0) return null
    return data.data?.user ?? null
  } catch {
    return null
  }
}

/**
 * Seeds initial RBAC access tier ONLY for brand-new or unconfigured accounts.
 * CRITICAL SECURITY INVARIANT:
 * - Never overwrites manually customized access levels (`hr_access_customized`).
 * - HR titles map to `hr_admin` / `hr_executive` (`hr` DB role), NEVER `admin`.
 */
async function seedInitialAccessIfUnconfigured(userId: string, email: string, jobTitle?: string) {
  const [{ data: authRes }, d1Rec] = await Promise.all([
    supabaseAdmin.auth.admin.getUserById(userId),
    readD1StaffAccess(userId, email),
  ])
  const appMeta = (authRes?.user?.app_metadata ?? {}) as Record<string, unknown>
  const alreadyCustomized = Boolean(appMeta.hr_access_customized || d1Rec?.is_customized)

  if (alreadyCustomized && !isFounderEmail(email)) {
    return // Respect manually assigned portal access tier!
  }

  // If Founder, ensure founder metadata is seeded; if brand-new user, seed initial tier from Lark title
  const desiredLevel: AccessLevel = resolveInitialAccessFromLark(email, jobTitle)
  if (appMeta.hr_access_level === desiredLevel && d1Rec?.access_level === desiredLevel) {
    return
  }

  await persistUserAccessControl({
    targetUserId: userId,
    targetEmail: email,
    accessLevel: desiredLevel,
    isCustomized: false,
    actorId: userId,
    actorEmail: 'lark-sso@system',
  })
}

async function findOrCreateSupabaseUser(params: {
  email: string
  fullName: string
  avatarUrl?: string
  jobTitle?: string
  phone?: string
}) {
  const { email, fullName, avatarUrl, jobTitle, phone } = params

  // 1. Check existing profile by email
  const { data: existingProfile } = await supabaseAdmin
    .from('user_profiles')
    .select('id, is_active, designation')
    .ilike('email', email)
    .maybeSingle()

  if (existingProfile) {
    if (existingProfile.is_active === false) {
      throw new Error('Your staff account is inactive. Please contact HR.')
    }

    // Update live SB1 columns only (never avatar_url or is_email_verified!)
    await (supabaseAdmin as any)
      .from('user_profiles')
      .update({
        full_name: fullName,
        display_name: fullName,
        ...(phone ? { phone } : {}),
        ...(jobTitle && !existingProfile.designation ? { designation: jobTitle } : {}),
      })
      .eq('id', existingProfile.id)

    // Store avatarUrl in auth.users.user_metadata
    if (avatarUrl) {
      const { data: existingAuth } = await supabaseAdmin.auth.admin.getUserById(existingProfile.id)
      const prevMeta = (existingAuth?.user?.user_metadata ?? {}) as Record<string, unknown>
      await supabaseAdmin.auth.admin.updateUserById(existingProfile.id, {
        user_metadata: { ...prevMeta, avatar_url: avatarUrl, full_name: fullName },
      })
    }

    await seedInitialAccessIfUnconfigured(existingProfile.id, email, jobTitle)
    return existingProfile.id
  }

  // 2. Check existing Auth user
  const { data: usersList } = await supabaseAdmin.auth.admin.listUsers({ perPage: 1000 })
  const existingAuthUser = usersList?.users?.find(
    u => u.email?.toLowerCase() === email.toLowerCase()
  )

  let userId = existingAuthUser?.id

  if (!userId) {
    const { data: created, error: createErr } = await supabaseAdmin.auth.admin.createUser({
      email,
      email_confirm: true,
      user_metadata: {
        full_name: fullName,
        avatar_url: avatarUrl ?? null,
        job_title: jobTitle ?? null,
        provider: 'lark',
      },
    })
    if (createErr || !created.user) {
      throw new Error(createErr?.message || 'Failed to provision staff account')
    }
    userId = created.user.id
  } else if (avatarUrl) {
    const prevMeta = (existingAuthUser?.user_metadata ?? {}) as Record<string, unknown>
    await supabaseAdmin.auth.admin.updateUserById(userId, {
      user_metadata: { ...prevMeta, avatar_url: avatarUrl, full_name: fullName },
    })
  }

  // 3. Ensure user_profiles row exists strictly using live SB1 columns
  const { data: profileCheck } = await supabaseAdmin
    .from('user_profiles')
    .select('id')
    .eq('id', userId)
    .maybeSingle()

  if (!profileCheck) {
    await (supabaseAdmin as any).from('user_profiles').insert({
      id: userId,
      email,
      full_name: fullName,
      display_name: fullName,
      designation: jobTitle ?? null,
      phone: phone ?? null,
      is_active: true,
    })
  } else {
    await (supabaseAdmin as any)
      .from('user_profiles')
      .update({
        full_name: fullName,
        display_name: fullName,
        ...(phone ? { phone } : {}),
      })
      .eq('id', userId)
  }

  // 4. Seed initial RBAC access tier (only if unconfigured; never overwrites customized access)
  await seedInitialAccessIfUnconfigured(userId, email, jobTitle)

  // 5. Ensure standard leave balances exist for the current year
  const currentYear = new Date().getFullYear()
  const { data: balances } = await supabaseAdmin
    .from('leave_balances')
    .select('leave_type')
    .eq('user_id', userId)
    .eq('year', currentYear)

  if (!balances || balances.length === 0) {
    await (supabaseAdmin as any).from('leave_balances').insert([
      { user_id: userId, leave_type: 'annual', total: 25, used: 0, year: currentYear },
      { user_id: userId, leave_type: 'sick', total: 10, used: 0, year: currentYear },
      { user_id: userId, leave_type: 'unpaid', total: 365, used: 0, year: currentYear },
    ])
  }

  return userId
}

export async function GET(request: NextRequest) {
  const url = new URL(request.url)
  const origin = url.origin
  const code = url.searchParams.get('code')
  const state = url.searchParams.get('state')
  const savedState = request.cookies.get('lark_oauth_state')?.value

  if (!code) {
    return redirectToLoginWithError(origin, 'Lark sign-in was cancelled.')
  }

  if (!state || !savedState || state !== savedState) {
    return redirectToLoginWithError(origin, 'Invalid or expired Lark login session. Please try again.')
  }

  if (!process.env.LARK_APP_ID || !process.env.LARK_APP_SECRET) {
    return redirectToLoginWithError(origin, 'Lark SSO credentials are not configured.')
  }

  try {
    const appAccessToken = await getLarkAppAccessToken()
    const userAccessToken = await exchangeCodeForUserAccessToken(appAccessToken, code)
    const larkUser = await fetchLarkUserInfo(userAccessToken)
    const larkContact = await fetchLarkContactDetail(userAccessToken, larkUser.open_id)

    const email = (larkUser.enterprise_email || larkUser.email || '').trim().toLowerCase()
    if (!email) {
      return redirectToLoginWithError(
        origin,
        'Your Lark account does not have a business email assigned yet. Contact HR.'
      )
    }

    const fullName =
      larkContact?.name ||
      larkContact?.en_name ||
      larkUser.name ||
      larkUser.en_name ||
      email
        .split('@')[0]
        .split('.')
        .map(p => p.charAt(0).toUpperCase() + p.slice(1))
        .join(' ')

    const avatarUrl =
      larkContact?.avatar?.avatar_240 ||
      larkContact?.avatar?.avatar_origin ||
      larkUser.avatar_url

    const userId = await findOrCreateSupabaseUser({
      email,
      fullName,
      avatarUrl,
      jobTitle: larkContact?.job_title,
      phone: larkContact?.mobile,
    })

    const { data: linkData, error: linkErr } = await supabaseAdmin.auth.admin.generateLink({
      type: 'magiclink',
      email,
    })

    const hashedToken = linkData?.properties?.hashed_token
    if (linkErr || !hashedToken) {
      throw new Error(linkErr?.message || 'Could not establish Supabase session')
    }

    const supabase = await createClient()
    const { error: verifyErr } = await supabase.auth.verifyOtp({
      type: 'magiclink',
      token_hash: hashedToken,
    })

    if (verifyErr) {
      throw new Error(verifyErr.message)
    }

    await writeAuditLog({
      actorId: userId,
      actorEmail: email,
      action: 'sso_login',
      entityTable: 'auth.users',
      entityId: userId,
    })

    const redirectTarget = state.endsWith('.zn')
      ? 'https://zivicnexus.com/company'
      : `${origin}/`

    const response = NextResponse.redirect(redirectTarget)
    response.cookies.delete('lark_oauth_state')
    response.cookies.delete('lark_oauth_return_to')
    return response
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Lark sign-in failed'
    console.error('[Lark SSO Callback] Error:', message)
    return redirectToLoginWithError(origin, message)
  }
}
