import { NextResponse, type NextRequest } from 'next/server'
import { revalidatePath } from 'next/cache'
import { writeAuditLog } from '@/lib/audit'
import { isFounderEmail } from '@/lib/rbac'
import { getServerAccessContext } from '@/lib/rbac-server'
import {
  FOUNDER_HIERARCHY_LEVEL,
  type HierarchyNode,
  isFounderNode,
  isInDownwardSubtree,
} from '@/lib/hierarchy-engine'
import { loadAllHierarchyNodes, setReportingLine } from '@/lib/hierarchy-server'
import {
  getHiringRequisitionByIdFromMongo,
  markHirePlacedInMongo,
} from '@/lib/requisitions-mongo'

export const dynamic = 'force-dynamic'

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const caller = await getServerAccessContext()
  if (!caller) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const { id } = await context.params
  const req = await getHiringRequisitionByIdFromMongo(id)
  if (!req) {
    return NextResponse.json({ error: 'Hiring requisition not found.' }, { status: 404 })
  }

  const body = (await request.json().catch(() => ({}))) as {
    hired_user_id?: string
    manager_id?: string
  }

  const hiredUserId = String(body.hired_user_id || '').trim()
  const managerId = String(body.manager_id || '').trim()
  if (!hiredUserId || !managerId) {
    return NextResponse.json(
      { error: 'Both hired_user_id and manager_id are required.' },
      { status: 400 }
    )
  }

  const hireEntry = req.hires.find((h) => h.hired_user_id === hiredUserId)
  if (!hireEntry) {
    return NextResponse.json(
      { error: 'Hired employee is not linked to this requisition.' },
      { status: 404 }
    )
  }

  const { nodesByUser, profilesByUser } = await loadAllHierarchyNodes()
  const callerNode: HierarchyNode = nodesByUser.get(caller.userId) ?? {
    userId: caller.userId,
    departmentId: caller.departmentId ?? null,
    hierarchyLevel: isFounderEmail(caller.email) ? FOUNDER_HIERARCHY_LEVEL : 0,
    reportsToUserId: null,
    isFounder: isFounderEmail(caller.email),
  }

  const callerIsFounder = isFounderNode(callerNode)
  const isRequester = req.requested_by_user_id === caller.userId
  const isAncestorOfRequester = isInDownwardSubtree(
    nodesByUser,
    caller.userId,
    req.requested_by_user_id
  )

  const canPlaceHires =
    callerIsFounder ||
    (callerNode.hierarchyLevel >= 1 &&
      callerNode.departmentId === req.department_id &&
      callerNode.hierarchyLevel > req.target_hierarchy_level &&
      (isRequester || isAncestorOfRequester))

  if (!canPlaceHires) {
    return NextResponse.json(
      {
        error:
          'Only the requesting L_i manager (or an ancestor manager above them / Founder) can assign this hire’s reporting manager.',
      },
      { status: 403 }
    )
  }

  const placementRes = await setReportingLine({
    actorId: caller.userId,
    actorEmail: caller.email,
    actorAccessLevel: caller.access.accessLevel,
    targetUserId: hiredUserId,
    proposedManagerId: managerId,
    enforceLHierarchyRules: true,
    allowUnplacedInSameDept: true,
  })

  if (!placementRes.ok) {
    return NextResponse.json(
      { error: placementRes.error || 'Reporting manager assignment rejected.' },
      { status: placementRes.status ?? 403 }
    )
  }

  const mgrProfile = profilesByUser.get(managerId)
  const assignedManagerName =
    mgrProfile?.display_name || mgrProfile?.full_name || mgrProfile?.email || 'Assigned Manager'

  const placed = await markHirePlacedInMongo({
    requisitionId: id,
    hiredUserId,
    assignedManagerId: managerId,
    assignedManagerName,
    placedByUserId: caller.userId,
  })

  await writeAuditLog({
    actorId: caller.userId,
    actorEmail: caller.email,
    action: 'user_updated',
    entityTable: 'hr_hiring_requisition_hires',
    entityId: hiredUserId,
    beforeData: {
      requisition_id: id,
      assigned_manager_id: hireEntry.assigned_manager_id,
      placement_status: hireEntry.placement_status,
    },
    afterData: {
      requisition_id: id,
      assigned_manager_id: managerId,
      assigned_manager_name: assignedManagerName,
      placement_status: 'placed',
      requisition_status: placed.newStatus,
    },
  }).catch(() => {})

  try {
    revalidatePath('/requisitions')
  } catch {
    // Non-fatal
  }

  return NextResponse.json({
    success: true,
    hiredUserId,
    assignedManagerId: managerId,
    assignedManagerName,
    requisitionStatus: placed.newStatus,
  })
}
