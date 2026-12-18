import { NextResponse, type NextRequest } from 'next/server'
import { randomBytes } from 'node:crypto'

const ALLOWED_RETURN_ORIGINS = new Set([
  'https://company.zivicnexus.com',
  'https://zivicnexus.com',
  'https://www.zivicnexus.com',
])

function isZivicNexusReturn(raw: string | null): boolean {
  if (!raw) return false
  try {
    const parsed = new URL(raw)
    if (parsed.origin === 'https://company.zivicnexus.com') return true
    return ALLOWED_RETURN_ORIGINS.has(parsed.origin) && parsed.pathname.startsWith('/company')
  } catch {
    return false
  }
}

export async function GET(request: NextRequest) {
  const appId = process.env.LARK_APP_ID?.trim()
  const reqUrl = new URL(request.url)

  if (!appId) {
    const loginUrl = new URL('/login', request.url)
    loginUrl.searchParams.set('error', 'Lark SSO is not configured on this server.')
    return NextResponse.redirect(loginUrl)
  }

  const origin = reqUrl.origin
  const redirectUri = `${origin}/api/auth/lark/callback`
  const nonce = randomBytes(24).toString('hex')
  const returnToZivic = isZivicNexusReturn(reqUrl.searchParams.get('returnTo'))
  const state = returnToZivic ? `${nonce}.zn` : nonce

  const authorizeUrl = new URL('https://open.larksuite.com/open-apis/authen/v1/authorize')
  authorizeUrl.searchParams.set('app_id', appId)
  authorizeUrl.searchParams.set('redirect_uri', redirectUri)
  authorizeUrl.searchParams.set('state', state)

  const response = NextResponse.redirect(authorizeUrl.toString())
  const isHttps = origin.startsWith('https://')

  response.cookies.set('lark_oauth_state', state, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isHttps,
    path: '/',
    maxAge: 600,
  })

  return response
}
