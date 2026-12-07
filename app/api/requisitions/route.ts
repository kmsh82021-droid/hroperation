import { NextResponse, type NextRequest } from 'next/server'
import { revalidatePath } from 'next/cache'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { writeAuditLog } from '@/lib/audit'
import { canUpdateApplicantStage, isFounderEmail } from '@/lib/rbac'
import { getServerAccessContext } from '@/lib/rbac-server'
import {
  FOUNDER_HIERARCHY_LEVEL,
  MAX_DEPT_HIERARCHY_LEVEL,
  type HierarchyNode,
  canAssignReportingManager,
  canCreateRequisitionForLevel,
  formatHierarchyShortBadge,
  isFounderNode,
  isInDownwardSubtree,
} from '@/lib/hierarchy-engine'
import { loadAllHierarchyNodes } from '@/lib/hierarchy-server'
import {
  createHiringRequisitionInMongo,
  listHiringRequisitionsFromMongo,
} from '@/lib/requisitions-mongo'

export const dynamic = 'force-dynamic'

function getEligibleManagersForActor(params: {
  actorNode: HierarchyNode
  departmentId: string
  targetHierarchyLevel: number
  nodesByUser: Map<string, HierarchyNode>
  profilesByUser: Map<
    string,
    {
      id: string
      email: string
      full_name: string
      display_name: string | null
      designation: string | null
      department_id: string | null
      is_active: boolean
    }
  >
}): Array<{ id: string; name: string; badge: string; hierarchyLevel: number }> {
  const { actorNode, departmentId, targetHierarchyLevel, nodesByUser, profilesByUser } = params
  const dummyTarget: HierarchyNode = {
    userId: '__pending_hire__',
    departmentId,
    hierarchyLevel: targetHierarchyLevel,
    reportsToUserId: null,
  }

  const options: Array<{ id: string; name: string; badge: string; hierarchyLevel: number }> = []
  for (const candidate of nodesByUser.values()) {
    const profile = profilesByUser.get(candidate.userId)
    if (!profile || !profile.is_active) continue

    const check = canAssignReportingManager({
      actor: actorNode,
      target: dummyTarget,
      proposedManager: candidate,
      allNodes: nodesByUser,
      allowUnplacedInSameDept: true,
    })
    if (!check.allowed) continue

    options.push({
      id: candidate.userId,
      name: profile.display_name || profile.full_name || profile.email,
      badge: formatHierarchyShortBadge(candidate.hierarchyLevel, isFounderNode(candidate)),
      hierarchyLevel: candidate.hierarchyLevel,
    })
  }

  options.sort((a, b) => b.hierarchyLevel - a.hierarchyLevel || a.name.localeCompare(b.name))
  return options
}

export async function GET() {
  const caller = await getServerAccessContext()
  if (!caller) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const isHrOrExec = canUpdateApplicantStage(caller.access.accessLevel)

  const [{ data: deptRows }, hierarchyState] = await Promise.all([
    supabaseAdmin.from('departments').select('id, name').order('name'),
    loadAllHierarchyNodes(),
  ])

  const { nodesByUser, profilesByUser } = hierarchyState
  const departments = (deptRows ?? []) as Array<{ id: string; name: string }>
  const deptNameById = new Map(departments.map((d) => [d.id, d.name]))

  const callerNode: HierarchyNode = nodesByUser.get(caller.userId) ?? {
    userId: caller.userId,
    departmentId: caller.departmentId ?? null,
    hierarchyLevel: isFounderEmail(caller.email) ? FOUNDER_HIERARCHY_LEVEL : 0,
    reportsToUserId: null,
    isFounder: isFounderEmail(caller.email),
  }
  const callerIsFounder = isFounderNode(callerNode)

  const rawRequisitions = await listHiringRequisitionsFromMongo({
    viewerId: caller.userId,
    viewerDepartmentId: callerNode.departmentId,
    isHrOrExec,
  })

  const requisitions = rawRequisitions.map((r) => {
    const isRequester = r.requested_by_user_id === caller.userId
    const isAncestorOfRequester = isInDownwardSubtree(
      nodesByUser,
      caller.userId,
      r.requested_by_user_id
    )
    const canPlaceHires =
      callerIsFounder ||
      (callerNode.hierarchyLevel >= 1 &&
        callerNode.departmentId === r.department_id &&
        callerNode.hierarchyLevel > r.target_hierarchy_level &&
        (isRequester || isAncestorOfRequester))

    const eligiblePlacementManagers = canPlaceHires
      ? getEligibleManagersForActor({
          actorNode: callerNode,
          departmentId: r.department_id,
          targetHierarchyLevel: r.target_hierarchy_level,
          nodesByUser,
          profilesByUser,
        })
      : []

    return {
      ...r,
      target_level_badge: formatHierarchyShortBadge(r.target_hierarchy_level, false),
      requester_level_badge: formatHierarchyShortBadge(
        r.requester_level,
        r.requester_level >= FOUNDER_HIERARCHY_LEVEL
      ),
      canUpdateStatus: isHrOrExec,
      canCancel:
        !['fulfilled', 'rejected', 'cancelled'].includes(r.status) &&
        (isRequester || isHrOrExec),
      canPlaceHires,
      eligiblePlacementManagers,
    }
  })

  // Managers inside caller's scope who can be suggested as reporting manager on a new requisition
  const formAssignableManagers: Array<{
    id: string
    name: string
    badge: string
    departmentId: string | null
    hierarchyLevel: number
  }> = []

  for (const candidate of nodesByUser.values()) {
    const profile = profilesByUser.get(candidate.userId)
    if (!profile || !profile.is_active) continue
    if (isFounderNode(candidate)) {
      if (callerIsFounder) {
        formAssignableManagers.push({
          id: candidate.userId,
          name: profile.display_name || profile.full_name || profile.email,
          badge: 'Founder',
          departmentId: null,
          hierarchyLevel: FOUNDER_HIERARCHY_LEVEL,
        })
      }
      continue
    }
    if (candidate.hierarchyLevel < 1) continue

    if (callerIsFounder) {
      formAssignableManagers.push({
        id: candidate.userId,
        name: profile.display_name || profile.full_name || profile.email,
        badge: formatHierarchyShortBadge(candidate.hierarchyLevel),
        departmentId: candidate.departmentId,
        hierarchyLevel: candidate.hierarchyLevel,
      })
    } else if (
      callerNode.hierarchyLevel >= 1 &&
      callerNode.departmentId &&
      candidate.departmentId === callerNode.departmentId &&
      candidate.hierarchyLevel <= callerNode.hierarchyLevel &&
      (candidate.userId === caller.userId ||
        isInDownwardSubtree(nodesByUser, caller.userId, candidate.userId))
    ) {
      formAssignableManagers.push({
        id: candidate.userId,
        name: profile.display_name || profile.full_name || profile.email,
        badge: formatHierarchyShortBadge(candidate.hierarchyLevel),
        departmentId: candidate.departmentId,
        hierarchyLevel: candidate.hierarchyLevel,
      })
    }
  }
  formAssignableManagers.sort(
    (a, b) => b.hierarchyLevel - a.hierarchyLevel || a.name.localeCompare(b.name)
  )

  const linkableStaff = isHrOrExec
    ? Array.from(profilesByUser.values())
        .filter((p) => p.is_active && !nodesByUser.get(p.id)?.isFounder)
        .map((p) => ({
          id: p.id,
          name: p.display_name || p.full_name || p.email,
          email: p.email,
          departmentId: p.department_id,
        }))
        .sort((a, b) => a.name.localeCompare(b.name))
    : []

  return NextResponse.json({
    viewer: {
      userId: caller.userId,
      displayName: caller.displayName,
      departmentId: callerNode.departmentId,
      departmentName: callerNode.departmentId ? deptNameById.get(callerNode.departmentId) ?? null : null,
      hierarchyLevel: callerNode.hierarchyLevel,
      hierarchyBadge: formatHierarchyShortBadge(callerNode.hierarchyLevel, callerIsFounder),
      isFounder: callerIsFounder,
      isHrOrExec,
      canSubmitRequisition: callerIsFounder || callerNode.hierarchyLevel >= 1,
      maxRequestableLevel: callerIsFounder
        ? MAX_DEPT_HIERARCHY_LEVEL
        : Math.max(-1, callerNode.hierarchyLevel - 1),
    },
    departments,
    formAssignableManagers,
    linkableStaff,
    requisitions,
  })
}

export async function POST(request: NextRequest) {
  const caller = await getServerAccessContext()
  if (!caller) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const body = (await request.json().catch(() => ({}))) as {
    department_id?: string
    role_title?: string
    track?: 'Full-Time' | 'Internship'
    target_hierarchy_level?: number
    headcount?: number
    suggested_manager_id?: string | null
    skills_required?: string | null
    justification?: string
    urgency?: 'low' | 'normal' | 'high' | 'urgent'
  }

  const [{ data: deptRows }, hierarchyState] = await Promise.all([
    supabaseAdmin.from('departments').select('id, name').order('name'),
    loadAllHierarchyNodes(),
  ])

  const { nodesByUser, profilesByUser } = hierarchyState
  const departments = (deptRows ?? []) as Array<{ id: string; name: string }>
  const deptNameById = new Map(departments.map((d) => [d.id, d.name]))

  const callerNode: HierarchyNode = nodesByUser.get(caller.userId) ?? {
    userId: caller.userId,
    departmentId: caller.departmentId ?? null,
    hierarchyLevel: isFounderEmail(caller.email) ? FOUNDER_HIERARCHY_LEVEL : 0,
    reportsToUserId: null,
    isFounder: isFounderEmail(caller.email),
  }

  const departmentId = String(body.department_id || callerNode.departmentId || '').trim()
  const targetHierarchyLevel = Number(body.target_hierarchy_level ?? 0)
  const roleTitle = String(body.role_title || '').trim()
  const justification = String(body.justification || '').trim()
  const track = body.track === 'Internship' ? 'Internship' : 'Full-Time'
  const headcount = Number(body.headcount ?? 1)
  const urgency =
    body.urgency === 'low' || body.urgency === 'high' || body.urgency === 'urgent'
      ? body.urgency
      : 'normal'

  if (!departmentId || !deptNameById.has(departmentId)) {
    return NextResponse.json({ error: 'Valid department_id is required.' }, { status: 400 })
  }
  if (!roleTitle) {
    return NextResponse.json({ error: 'Role title is required.' }, { status: 400 })
  }
  if (!justification) {
    return NextResponse.json({ error: 'Business justification is required.' }, { status: 400 })
  }
  if (!Number.isInteger(headcount) || headcount < 1 || headcount > 50) {
    return NextResponse.json({ error: 'Headcount must be an integer between 1 and 50.' }, { status: 400 })
  }

  const levelCheck = canCreateRequisitionForLevel({
    actor: callerNode,
    departmentId,
    targetHierarchyLevel,
  })
  if (!levelCheck.allowed) {
    return NextResponse.json(
      { error: levelCheck.reason || 'Not authorized to submit this hiring requisition.' },
      { status: 403 }
    )
  }

  let suggestedManagerId: string | null = body.suggested_manager_id
    ? String(body.suggested_manager_id).trim()
    : null
  let suggestedManagerName: string | null = null

  if (suggestedManagerId) {
    const proposedMgrNode = nodesByUser.get(suggestedManagerId) ?? null
    if (!proposedMgrNode) {
      return NextResponse.json({ error: 'Suggested manager not found.' }, { status: 404 })
    }
    const mgrCheck = canAssignReportingManager({
      actor: callerNode,
      target: {
        userId: '__pending_hire__',
        departmentId,
        hierarchyLevel: targetHierarchyLevel,
        reportsToUserId: null,
      },
      proposedManager: proposedMgrNode,
      allNodes: nodesByUser,
      allowUnplacedInSameDept: true,
    })
    if (!mgrCheck.allowed) {
      return NextResponse.json(
        { error: mgrCheck.reason || 'Invalid suggested reporting manager for your L-level.' },
        { status: 403 }
      )
    }
    const mgrProfile = profilesByUser.get(suggestedManagerId)
    suggestedManagerName = mgrProfile?.display_name || mgrProfile?.full_name || mgrProfile?.email || null
  }

  const created = await createHiringRequisitionInMongo({
    departmentId,
    departmentName: deptNameById.get(departmentId) || 'Department',
    requestedByUserId: caller.userId,
    requestedByName: caller.displayName,
    requesterLevel: callerNode.hierarchyLevel,
    roleTitle,
    track,
    targetHierarchyLevel,
    headcount,
    suggestedManagerId,
    suggestedManagerName,
    skillsRequired: body.skills_required ?? null,
    justification,
    urgency,
  })

  await writeAuditLog({
    actorId: caller.userId,
    actorEmail: caller.email,
    action: 'user_updated',
    entityTable: 'hr_hiring_requisitions',
    entityId: created.id,
    afterData: {
      requisition_code: created.requisition_code,
      department_id: created.department_id,
      role_title: created.role_title,
      target_hierarchy_level: created.target_hierarchy_level,
      headcount: created.headcount,
    },
  }).catch(() => {})

  try {
    revalidatePath('/requisitions')
  } catch {
    // Non-fatal
  }

  return NextResponse.json({ success: true, requisition: created }, { status: 201 })
}
