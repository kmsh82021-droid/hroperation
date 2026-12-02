import { NextResponse, type NextRequest } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { writeAuditLog } from '@/lib/audit'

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

async function findOrCreateSupabaseUser(email: string, fullName: string, avatarUrl?: string) {
  // 1. Check existing profile by email first (fast path)
  const { data: existingProfile } = await supabaseAdmin
    .from('user_profiles')
    .select('id, is_active')
    .eq('email', email)
    .maybeSingle()

  if (existingProfile) {
    if (existingProfile.is_active === false) {
      throw new Error('Your staff account is inactive. Please contact HR.')
    }
    return existingProfile.id
  }

  // 2. Check existing Auth user (in case profile wasn't created yet)
  const { data: usersList } = await supabaseAdmin.auth.admin.listUsers({ perPage: 1000 })
  const existingAuthUser = usersList?.users?.find(
    (u) => u.email?.toLowerCase() === email.toLowerCase()
  )

  let userId = existingAuthUser?.id

  if (!userId) {
    const { data: created, error: createErr } = await supabaseAdmin.auth.admin.createUser({
      email,
      email_confirm: true,
      user_metadata: {
        full_name: fullName,
        avatar_url: avatarUrl ?? null,
        provider: 'lark',
      },
    })
    if (createErr || !created.user) {
      throw new Error(createErr?.message || 'Failed to provision staff account')
    }
    userId = created.user.id
  }

  // 3. Ensure user_profiles row exists
  const { data: profileCheck } = await supabaseAdmin
    .from('user_profiles')
    .select('id')
    .eq('id', userId)
    .maybeSingle()

  if (!profileCheck) {
    await supabaseAdmin.from('user_profiles').insert({
      id: userId,
      email,
      full_name: fullName,
      display_name: fullName,
      avatar_url: avatarUrl ?? null,
      is_active: true,
      is_email_verified: true,
    })
  }

  // 4. Ensure standard leave balances exist for the current year
  const currentYear = new Date().getFullYear()
  const { data: balances } = await supabaseAdmin
    .from('leave_balances')
    .select('leave_type')
    .eq('user_id', userId)
    .eq('year', currentYear)

  if (!balances || balances.length === 0) {
    await supabaseAdmin.from('leave_balances').insert([
      { user_id: userId, leave_type: 'annual' as never, total: 25, year: currentYear },
      { user_id: userId, leave_type: 'sick' as never, total: 10, year: currentYear },
      { user_id: userId, leave_type: 'unpaid' as never, total: 365, year: currentYear },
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

    const email = (larkUser.enterprise_email || larkUser.email || '').trim().toLowerCase()
    if (!email) {
      return redirectToLoginWithError(
        origin,
        'Your Lark account does not have a business email assigned yet. Contact HR.'
      )
    }

    const fullName =
      larkUser.name ||
      larkUser.en_name ||
      email
        .split('@')[0]
        .split('.')
        .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
        .join(' ')

    const userId = await findOrCreateSupabaseUser(email, fullName, larkUser.avatar_url)

    // Create a server-side Supabase session via one-time magiclink token_hash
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

    const rawReturnTo = request.cookies.get('lark_oauth_return_to')?.value
    let redirectTarget = `${origin}/`
    if (rawReturnTo) {
      try {
        const parsed = new URL(rawReturnTo)
        if (
          (parsed.origin === 'https://zivicnexus.com' ||
            parsed.origin === 'https://www.zivicnexus.com') &&
          parsed.pathname.startsWith('/company')
        ) {
          redirectTarget = `${parsed.origin}${parsed.pathname}`
        }
      } catch {}
    }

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
