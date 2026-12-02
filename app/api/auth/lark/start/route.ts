import { NextResponse, type NextRequest } from 'next/server'
import { randomBytes } from 'node:crypto'

const ALLOWED_RETURN_ORIGINS = new Set([
  'https://zivicnexus.com',
  'https://www.zivicnexus.com',
])

function sanitizeReturnTo(raw: string | null): string | null {
  if (!raw) return null
  try {
    const parsed = new URL(raw)
    if (ALLOWED_RETURN_ORIGINS.has(parsed.origin) && parsed.pathname.startsWith('/company')) {
      return `${parsed.origin}${parsed.pathname}`
    }
  } catch {}
  return null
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
  const state = randomBytes(24).toString('hex')
  const safeReturnTo = sanitizeReturnTo(reqUrl.searchParams.get('returnTo'))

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

  if (safeReturnTo) {
    response.cookies.set('lark_oauth_return_to', safeReturnTo, {
      httpOnly: true,
      sameSite: 'lax',
      secure: isHttps,
      path: '/',
      maxAge: 600,
    })
  } else {
    response.cookies.delete('lark_oauth_return_to')
  }

  return response
}
