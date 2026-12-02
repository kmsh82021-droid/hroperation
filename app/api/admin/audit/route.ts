import { NextResponse, type NextRequest } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { clearAllAuditLogs, deleteAuditLog } from '@/lib/audit'

async function requireStrictAdmin() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) return { ok: false as const, status: 401, error: 'Unauthorized' }

  const { data: roleRows } = await supabaseAdmin
    .from('user_roles')
    .select('role')
    .eq('user_id', user.id)

  const roles = (roleRows || []).map((r: { role: string }) => String(r.role).toLowerCase())
  if (!roles.includes('admin')) {
    return { ok: false as const, status: 403, error: 'Admin access required.' }
  }

  return { ok: true as const }
}

export async function DELETE(request: NextRequest) {
  const guard = await requireStrictAdmin()
  if (!guard.ok) {
    return NextResponse.json({ error: guard.error }, { status: guard.status })
  }

  const url = new URL(request.url)
  const id = url.searchParams.get('id')?.trim()
  const clearAll = url.searchParams.get('all') === 'true'

  try {
    if (clearAll) {
      await clearAllAuditLogs()
      return NextResponse.json({ success: true })
    }
    if (!id) {
      return NextResponse.json({ error: 'Missing id or all=true' }, { status: 400 })
    }
    await deleteAuditLog(id)
    return NextResponse.json({ success: true })
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to delete audit log' },
      { status: 500 }
    )
  }
}
