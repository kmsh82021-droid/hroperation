// ============================================================
// Supabase Client — Server (Server Components, Route Handlers, Server Actions)
// Reads cookies for session. NEVER expose service role to client.
// ============================================================

import { createServerClient } from '@supabase/ssr'
import { cookies } from 'next/headers'
import type { Database } from '@/types/database'

export async function createClient() {
    const cookieStore = await cookies()

    return createServerClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
        cookies: {
            getAll() {
                return cookieStore.getAll()
            },
            setAll(cookiesToSet) {
                try {
                    const isProd = process.env.NODE_ENV === 'production'
                    cookiesToSet.forEach(({ name, value, options }) =>
                        cookieStore.set(name, value, {
                            ...options,
                            ...(isProd ? { sameSite: 'none' as const, secure: true } : {}),
                        })
                    )
                } catch {
                    // setAll is called from Server Component — safe to ignore
                }
            },
        },
    }
    )
}
