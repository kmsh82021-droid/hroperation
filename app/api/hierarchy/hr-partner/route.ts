import { NextResponse, type NextRequest } from 'next/server'
import { getServerAccessContext } from '@/lib/rbac-server'
import { setAssignedHrPartner } from '@/lib/hierarchy-server'

export const dynamic = 'force-dynamic'

export async function PATCH(request: NextRequest) {
  const caller = await getServerAccessContext()
  if (!caller) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const body = (await request.json().catch(() => ({}))) as {
    targetUserId?: string
    hrUserId?: string | null
  }

  const targetUserId = String(body.targetUserId || '').trim()
  const hrUserId = body.hrUserId ? String(body.hrUserId).trim() : null

  if (!targetUserId) {
    return NextResponse.json({ error: 'targetUserId is required.' }, { status: 400 })
  }

  const res = await setAssignedHrPartner({
    actorId: caller.userId,
    actorEmail: caller.email,
    actorAccessLevel: caller.access.accessLevel,
    targetUserId,
    hrUserId,
  })

  if (!res.ok) {
    return NextResponse.json(
      { error: res.error || 'Failed to update Assigned HR Partner.' },
      { status: res.status ?? 403 }
    )
  }

  return NextResponse.json({ success: true, targetUserId, hrUserId })
}
