import { NextResponse, type NextRequest } from 'next/server'
import { getServerAccessContext } from '@/lib/rbac-server'
import { updateMemberHierarchyLevel } from '@/lib/hierarchy-server'

export const dynamic = 'force-dynamic'

export async function POST(request: NextRequest) {
  const caller = await getServerAccessContext()
  if (!caller) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const body = (await request.json().catch(() => ({}))) as {
    targetUserId?: string
    desiredLevel?: number
  }

  const targetUserId = String(body.targetUserId || '').trim()
  const desiredLevel = Number(body.desiredLevel)

  if (!targetUserId || !Number.isInteger(desiredLevel) || desiredLevel < 0) {
    return NextResponse.json(
      { error: 'Valid targetUserId and integer desiredLevel (>= 0) are required.' },
      { status: 400 }
    )
  }

  const res = await updateMemberHierarchyLevel({
    actorId: caller.userId,
    actorEmail: caller.email,
    targetUserId,
    desiredLevel,
  })

  if (!res.ok) {
    return NextResponse.json(
      { error: res.error || 'Hierarchy level update failed.' },
      { status: res.status ?? 403 }
    )
  }

  return NextResponse.json({
    success: true,
    targetUserId,
    newLevel: res.newLevel,
    reportsToUserId: res.reportsToUserId ?? null,
  })
}
