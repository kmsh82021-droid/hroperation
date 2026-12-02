// ============================================================
// Supabase 2 Admin Client — Server-side only (wspinrmafrhwpgaegqni)
// Dedicated to employee_tasks & monthly performance analytics
// so Supabase 1 stays lean. NEVER import in client components.
// ============================================================

import { createClient, type SupabaseClient } from '@supabase/supabase-js'

let _sb2: SupabaseClient | null = null

export function getSupabase2Admin(): SupabaseClient | null {
  const url = process.env.SUPABASE_2_URL?.trim()
  const key = process.env.SUPABASE_2_SERVICE_ROLE_KEY?.trim()
  if (!url || !key) return null
  if (!_sb2) {
    _sb2 = createClient(url, key, {
      auth: { autoRefreshToken: false, persistSession: false },
    })
  }
  return _sb2
}
