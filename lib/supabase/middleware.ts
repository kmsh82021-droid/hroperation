// ============================================================
// Supabase Middleware — Refreshes auth sessions on every request
// Required for SSR auth to work correctly with Next.js App Router
// ============================================================

import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'

export async function updateSession(request: NextRequest) {
    const pathname = request.nextUrl.pathname
    // Public /careers routes must bypass Supabase Auth checks completely (0 auth latency + Googlebot SEO friendly)
    if (pathname === '/careers' || pathname.startsWith('/careers/')) {
        return NextResponse.next({ request })
    }

    let supabaseResponse = NextResponse.next({ request })

    const supabase = createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
        cookies: {
            getAll() {
                return request.cookies.getAll()
            },
            setAll(cookiesToSet) {
                cookiesToSet.forEach(({ name, value }) =>
                    request.cookies.set(name, value)
                )
                supabaseResponse = NextResponse.next({ request })
                const isHttps = request.nextUrl.protocol === 'https:'
                cookiesToSet.forEach(({ name, value, options }) =>
                    supabaseResponse.cookies.set(name, value, {
                        ...options,
                        ...(isHttps ? { sameSite: 'none' as const, secure: true } : {}),
                    })
                )
            },
        },
    }
    )

    // Refresh the session (extends expiry if still valid)
    const { data: { user } } = await supabase.auth.getUser()

    // Protected routes — redirect to login if unauthenticated
    const protectedPaths = ['/dashboard', '/attendance', '/payroll', '/tasks', '/performance', '/hierarchy', '/onboarding', '/leave', '/calendar', '/visitors',
        '/reception', '/directory', '/diary', '/feedback', '/complaints', '/admin',
        '/settings', '/timesheets', '/corrections', '/manager',
        '/office', '/polls', '/notice-board', '/announcements', '/expenses',
        '/analytics', '/notifications', '/help']

    const isProtected = request.nextUrl.pathname === '/' ||
        protectedPaths.some(p => request.nextUrl.pathname.startsWith(p))

    if (isProtected && !user) {
        const url = request.nextUrl.clone()
        url.pathname = '/login'
        return NextResponse.redirect(url)
    }

    // If user is authenticated and tries to access auth pages, redirect to dashboard
    const authPages = ['/login', '/signup', '/forgot-password']
    const isAuthPage = authPages.some(p =>
        request.nextUrl.pathname.startsWith(p)
    )

    if (isAuthPage && user) {
        const url = request.nextUrl.clone()
        url.pathname = '/'
        return NextResponse.redirect(url)
    }

    return supabaseResponse
}
