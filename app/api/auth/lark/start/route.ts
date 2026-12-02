import { NextResponse, type NextRequest } from 'next/server'
import { randomBytes } from 'node:crypto'

export async function GET(request: NextRequest) {
  const appId = process.env.LARK_APP_ID?.trim()
  if (!appId) {
    const loginUrl = new URL('/login', request.url)
    loginUrl.searchParams.set('error', 'Lark SSO is not configured on this server.')
    return NextResponse.redirect(loginUrl)
  }

  const origin = new URL(request.url).origin
  const redirectUri = `${origin}/api/auth/lark/callback`
  const state = randomBytes(24).toString('hex')

  const authorizeUrl = new URL('https://open.larksuite.com/open-apis/authen/v1/authorize')
  authorizeUrl.searchParams.set('app_id', appId)
  authorizeUrl.searchParams.set('redirect_uri', redirectUri)
  authorizeUrl.searchParams.set('state', state)

  const response = NextResponse.redirect(authorizeUrl.toString())
  response.cookies.set('lark_oauth_state', state, {
    httpOnly: true,
    sameSite: 'lax',
    secure: origin.startsWith('https://'),
    path: '/',
    maxAge: 600,
  })
  return response
}
