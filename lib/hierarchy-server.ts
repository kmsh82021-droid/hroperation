import { revalidatePath } from 'next/cache'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { getMongoDb } from '@/lib/mongodb'
import { writeAuditLog } from '@/lib/audit'
import { bustCacheTags, CACHE_TAGS } from '@/lib/vercel-cache'
import { isFounderEmail, type AccessLevel } from '@/lib/rbac'
import {
  getDepartmentHeadMap,
  persistUserAccessControl,
  resolveTargetUserAccess,
} from '@/lib/rbac-server'
import {
  FOUNDER_HIERARCHY_LEVEL,
  type HierarchyNode,
  canAssignReportingManager,
  canDemoteToLevel,
  canPromoteToLevel,
  inferInitialLevelsBottomUp,
  isFounderNode,
  wouldCreateReportingCycle,
} from '@/lib/hierarchy-engine'

export interface OrgHierarchyDoc {
  user_id: string
  department_id: string | null
  hierarchy_level: number
  reports_to_user_id: string | null
  assigned_hr_user_id?: string | null
  promoted_by_user_id: string | null
  promoted_at: string | null
  updated_at: string
}

let indexesReady = false

async function ensureHierarchyIndexes() {
  if (indexesReady) return
  const db = await getMongoDb()
  await Promise.all([
    db.collection('hr_org_hierarchy_nodes').createIndex({ user_id: 1 }, { unique: true }),
    db.collection('hr_org_hierarchy_nodes').createIndex({ department_id: 1, hierarchy_level: -1 }),
    db.collection('hr_org_hierarchy_nodes').createIndex({ reports_to_user_id: 1 }),
  ])
  indexesReady = true
}

export function revalidateHierarchyPaths() {
  bustCacheTags(CACHE_TAGS.ORG_HIERARCHY, CACHE_TAGS.STAFF_RBAC)
  try {
    revalidatePath('/')
    revalidatePath('/settings')
    revalidatePath('/hierarchy')
    revalidatePath('/directory')
    revalidatePath('/admin/org')
    revalidatePath('/admin/users')
  } catch {
    // Non-fatal outside request context
  }
}

/**
 * Single source of truth writer for `user_approvers` in Supabase 1:
 * Enforces STRICTLY ONE `priority = 1` row (Direct Reporting Manager) per employee,
 * preserving direct-report isolation across tasks, inspect, resignations, and profile changes.
 */
export async function syncDirectManagerToApprovers(
  userId: string,
  managerId: string | null
): Promise<{ ok: boolean; error?: string }> {
  if (managerId && managerId === userId) {
    return { ok: false, error: 'An employee cannot report to themselves.' }
  }

  const { error: delErr } = await supabaseAdmin
    .from('user_approvers')
    .delete()
    .eq('user_id', userId)

  if (delErr) {
    return { ok: false, error: delErr.message }
  }

  if (managerId) {
    const { error: insErr } = await supabaseAdmin.from('user_approvers').insert({
      user_id: userId,
      approver_id: managerId,
      priority: 1,
    })
    if (insErr) {
      return { ok: false, error: insErr.message }
    }
  }

  return { ok: true }
}

/**
 * Loads all org hierarchy nodes across the company, auto-bootstrapping any missing
 * users from SB1 (`user_profiles` + `user_approvers`) and D1 (`org_department_heads`),
 * and healing `department_id` drift from `user_profiles`.
 */
export async function loadAllHierarchyNodes(): Promise<{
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
}> {
  const [{ data: profiles }, { data: approverRows }, deptHeadMap] = await Promise.all([
    supabaseAdmin
      .from('user_profiles')
      .select('id, email, full_name, display_name, designation, department_id, is_active'),
    supabaseAdmin
      .from('user_approvers')
      .select('user_id, approver_id, priority')
      .order('priority', { ascending: true }),
    getDepartmentHeadMap().catch(() => new Map<string, string>()),
  ])

  const profilesByUser = new Map<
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
  >()
  for (const p of profiles ?? []) {
    profilesByUser.set(p.id, {
      id: p.id,
      email: (p.email || '').trim().toLowerCase(),
      full_name: p.full_name || '',
      display_name: p.display_name ?? null,
      designation: p.designation ?? null,
      department_id: p.department_id ?? null,
      is_active: Boolean(p.is_active),
    })
  }

  // Primary manager from SB1 user_approvers (lowest priority number, typically 1)
  const sb1ManagerByUser = new Map<string, string>()
  for (const row of approverRows ?? []) {
    const uid = String((row as any).user_id)
    const aid = String((row as any).approver_id)
    if (uid && aid && uid !== aid && !sb1ManagerByUser.has(uid)) {
      sb1ManagerByUser.set(uid, aid)
    }
  }

  const headUserIds = new Set<string>(Array.from(deptHeadMap.values()).filter(Boolean))

  let mongoDocs: OrgHierarchyDoc[] = []
  let mongoAvailable = false
  try {
    await ensureHierarchyIndexes()
    const db = await getMongoDb()
    mongoDocs = await db
      .collection<OrgHierarchyDoc>('hr_org_hierarchy_nodes')
      .find({}, { projection: { _id: 0 } })
      .toArray()
    mongoAvailable = true
  } catch {
    mongoAvailable = false
  }

  const docByUser = new Map<string, OrgHierarchyDoc>(mongoDocs.map((d) => [d.user_id, d]))

  // Infer initial bottom-up levels for any users not yet stored in MongoDB
  const inferred = inferInitialLevelsBottomUp({
    users: Array.from(profilesByUser.values()).map((p) => {
      const existing = docByUser.get(p.id)
      const founder = isFounderEmail(p.email)
      return {
        userId: p.id,
        departmentId: founder ? null : p.department_id,
        reportsToUserId: founder
          ? null
          : existing?.reports_to_user_id ?? sb1ManagerByUser.get(p.id) ?? null,
        isFounder: founder,
        isDeptHead: headUserIds.has(p.id),
      }
    }),
  })

  const nodesByUser = new Map<string, HierarchyNode>()
  const toUpsert: OrgHierarchyDoc[] = []
  const nowIso = new Date().toISOString()

  for (const p of profilesByUser.values()) {
    const founder = isFounderEmail(p.email)
    const existing = docByUser.get(p.id)
    const effectiveDeptId = founder ? null : p.department_id
    const effectiveReportsTo = founder
      ? null
      : existing
      ? existing.reports_to_user_id ?? sb1ManagerByUser.get(p.id) ?? null
      : sb1ManagerByUser.get(p.id) ?? null
    const effectiveLevel = founder
      ? FOUNDER_HIERARCHY_LEVEL
      : existing
      ? existing.hierarchy_level
      : inferred.get(p.id) ?? 0

    nodesByUser.set(p.id, {
      userId: p.id,
      departmentId: effectiveDeptId,
      hierarchyLevel: effectiveLevel,
      reportsToUserId: effectiveReportsTo,
      isFounder: founder,
    })

    if (
      mongoAvailable &&
      (!existing ||
        existing.department_id !== effectiveDeptId ||
        existing.reports_to_user_id !== effectiveReportsTo ||
        (founder && existing.hierarchy_level !== FOUNDER_HIERARCHY_LEVEL))
    ) {
      toUpsert.push({
        user_id: p.id,
        department_id: effectiveDeptId,
        hierarchy_level: effectiveLevel,
        reports_to_user_id: effectiveReportsTo,
        promoted_by_user_id: existing?.promoted_by_user_id ?? null,
        promoted_at: existing?.promoted_at ?? null,
        updated_at: nowIso,
      })
    }
  }

  if (mongoAvailable && toUpsert.length > 0) {
    try {
      const db = await getMongoDb()
      const col = db.collection<OrgHierarchyDoc>('hr_org_hierarchy_nodes')
      await col.bulkWrite(
        toUpsert.map((doc) => ({
          updateOne: {
            filter: { user_id: doc.user_id },
            update: { $set: doc },
            upsert: true,
          },
        }))
      )
    } catch {
      // Non-fatal
    }
  }

  return { nodesByUser, profilesByUser }
}

export interface AssignedHrSnapshot {
  id: string
  name: string
  email: string
  designation: string | null
  isFallbackFounder: boolean
}

export async function loadAssignedHrMap(): Promise<Map<string, string | null>> {
  const map = new Map<string, string | null>()
  try {
    await ensureHierarchyIndexes()
    const db = await getMongoDb()
    const docs = await db
      .collection<OrgHierarchyDoc>('hr_org_hierarchy_nodes')
      .find({}, { projection: { _id: 0, user_id: 1, assigned_hr_user_id: 1 } })
      .toArray()
    for (const d of docs) {
      map.set(d.user_id, d.assigned_hr_user_id ?? null)
    }
  } catch {
    // Non-fatal
  }
  return map
}

export async function resolveAssignedHrPartner(
  targetUserId: string
): Promise<AssignedHrSnapshot | null> {
  const [{ profilesByUser }, hrMap] = await Promise.all([
    loadAllHierarchyNodes(),
    loadAssignedHrMap(),
  ])
  const explicitHrId = hrMap.get(targetUserId) ?? null
  const explicitProfile = explicitHrId ? profilesByUser.get(explicitHrId) : null
  if (explicitHrId && explicitProfile && explicitProfile.is_active) {
    return {
      id: explicitHrId,
      name: explicitProfile.display_name || explicitProfile.full_name || explicitProfile.email,
      email: explicitProfile.email,
      designation: explicitProfile.designation,
      isFallbackFounder: false,
    }
  }

  for (const p of profilesByUser.values()) {
    if (p.is_active && isFounderEmail(p.email)) {
      return {
        id: p.id,
        name: p.display_name || p.full_name || p.email,
        email: p.email,
        designation: p.designation || 'Founder / HR',
        isFallbackFounder: true,
      }
    }
  }
  return null
}

export async function setAssignedHrPartner(params: {
  actorId: string
  actorEmail: string
  actorAccessLevel: AccessLevel
  targetUserId: string
  hrUserId: string | null
}): Promise<{ ok: boolean; error?: string; status?: number }> {
  const { actorId, actorEmail, actorAccessLevel, targetUserId, hrUserId } = params
  const { profilesByUser } = await loadAllHierarchyNodes()

  // Only Founder, Admin, Director, HR Admin, HR Executive, or Human Resources department members can assign HR partners
  const actorProfile = profilesByUser.get(actorId)
  let actorInHrDept = false
  if (actorProfile?.department_id) {
    const { data: deptRow } = await supabaseAdmin
      .from('departments')
      .select('name')
      .eq('id', actorProfile.department_id)
      .maybeSingle()
    if (deptRow?.name && /human\s*resources|\bhr\b/i.test(deptRow.name)) {
      actorInHrDept = true
    }
  }

  const canAssignHr =
    ['founder', 'admin', 'director', 'hr_admin', 'hr_executive'].includes(actorAccessLevel) ||
    isFounderEmail(actorEmail) ||
    actorInHrDept

  if (!canAssignHr) {
    return {
      ok: false,
      error: 'Only Founder or HR Department staff can assign HR Partners to employees.',
      status: 403,
    }
  }

  if (!profilesByUser.has(targetUserId)) {
    return { ok: false, error: 'Target employee not found.', status: 404 }
  }
  if (hrUserId && !profilesByUser.has(hrUserId)) {
    return { ok: false, error: 'Selected HR Partner not found.', status: 404 }
  }
  if (hrUserId && hrUserId === targetUserId && !isFounderEmail(actorEmail)) {
    return { ok: false, error: 'An employee cannot be their own HR Partner.', status: 400 }
  }

  const nowIso = new Date().toISOString()
  await ensureHierarchyIndexes()
  const db = await getMongoDb()
  await db.collection<OrgHierarchyDoc>('hr_org_hierarchy_nodes').updateOne(
    { user_id: targetUserId },
    {
      $set: {
        assigned_hr_user_id: hrUserId,
        updated_at: nowIso,
      },
      $setOnInsert: {
        user_id: targetUserId,
        department_id: profilesByUser.get(targetUserId)?.department_id ?? null,
        hierarchy_level: 0,
        reports_to_user_id: null,
        promoted_by_user_id: null,
        promoted_at: null,
      },
    },
    { upsert: true }
  )

  await writeAuditLog({
    actorId,
    actorEmail,
    action: 'user_updated',
    entityTable: 'hr_org_hierarchy_nodes',
    entityId: targetUserId,
    afterData: { assigned_hr_user_id: hrUserId },
  }).catch(() => {})

  revalidateHierarchyPaths()
  try {
    revalidatePath('/absconding')
  } catch {
    // Non-fatal
  }
  return { ok: true }
}

/**
 * Convenience reader for a single user's hierarchy level, direct reporting manager,
 * and mandatory Assigned HR Partner (used by `/settings`, `/directory/[userId]`, and `/api/users/inspect`).
 */
export async function getUserReportingSnapshot(userId: string): Promise<{
  hierarchyLevel: number
  isFounder: boolean
  departmentId: string | null
  manager: {
    id: string
    name: string
    email: string
    designation: string | null
    hierarchyLevel: number
    isFounder: boolean
  } | null
  assignedHr: AssignedHrSnapshot | null
}> {
  const [{ nodesByUser, profilesByUser }, assignedHr] = await Promise.all([
    loadAllHierarchyNodes(),
    resolveAssignedHrPartner(userId),
  ])
  const node = nodesByUser.get(userId)
  if (!node) {
    return { hierarchyLevel: 0, isFounder: false, departmentId: null, manager: null, assignedHr }
  }

  const mgrId = node.reportsToUserId
  const mgrProfile = mgrId ? profilesByUser.get(mgrId) : null
  const mgrNode = mgrId ? nodesByUser.get(mgrId) : null

  return {
    hierarchyLevel: node.hierarchyLevel,
    isFounder: Boolean(node.isFounder),
    departmentId: node.departmentId,
    manager:
      mgrId && mgrProfile
        ? {
            id: mgrId,
            name: mgrProfile.display_name || mgrProfile.full_name || mgrProfile.email,
            email: mgrProfile.email,
            designation: mgrProfile.designation,
            hierarchyLevel: mgrNode?.hierarchyLevel ?? 0,
            isFounder: Boolean(mgrNode?.isFounder),
          }
        : null,
    assignedHr,
  }
}

/**
 * Unified server helper for updating a user's reporting line.
 * - `enforceLHierarchyRules = true` (default for `/api/hierarchy/reporting` and `/api/requisitions/[id]/place`):
 *   strictly enforces `canAssignReportingManager` (`L_i` can only assign to `<= L_i` in own subtree & dept).
 * - `enforceLHierarchyRules = false` (admin override from `/api/users/access` or `/api/admin/org/assignments`
 *   by `Founder / Admin / Director / HR Admin`): still enforces cycle prevention and syncs both
 *   `hr_org_hierarchy_nodes` and `user_approvers (priority = 1)`.
 */
export async function setReportingLine(params: {
  actorId: string
  actorEmail: string
  actorAccessLevel: AccessLevel
  targetUserId: string
  proposedManagerId: string | null
  enforceLHierarchyRules?: boolean
  allowUnplacedInSameDept?: boolean
}): Promise<{ ok: boolean; error?: string; status?: number }> {
  const {
    actorId,
    actorEmail,
    targetUserId,
    proposedManagerId,
    enforceLHierarchyRules = true,
    allowUnplacedInSameDept = false,
  } = params

  const { nodesByUser } = await loadAllHierarchyNodes()
  const actorNode = nodesByUser.get(actorId) ?? {
    userId: actorId,
    departmentId: null,
    hierarchyLevel: isFounderEmail(actorEmail) ? FOUNDER_HIERARCHY_LEVEL : 0,
    reportsToUserId: null,
    isFounder: isFounderEmail(actorEmail),
  }
  const targetNode = nodesByUser.get(targetUserId)
  if (!targetNode) {
    return { ok: false, error: 'Target employee not found.', status: 404 }
  }
  if (isFounderNode(targetNode)) {
    return {
      ok: false,
      error: 'Founder sits at the root and cannot be assigned a reporting manager.',
      status: 400,
    }
  }

  const proposedMgrNode = proposedManagerId ? nodesByUser.get(proposedManagerId) ?? null : null
  if (proposedManagerId && !proposedMgrNode) {
    return { ok: false, error: 'Selected reporting manager not found.', status: 404 }
  }

  if (wouldCreateReportingCycle(nodesByUser, targetUserId, proposedManagerId)) {
    return {
      ok: false,
      error: 'Invalid reporting line: this assignment creates a reporting cycle.',
      status: 400,
    }
  }

  if (enforceLHierarchyRules) {
    const check = canAssignReportingManager({
      actor: actorNode,
      target: targetNode,
      proposedManager: proposedMgrNode,
      allNodes: nodesByUser,
      allowUnplacedInSameDept,
    })
    if (!check.allowed) {
      return { ok: false, error: check.reason ?? 'Not authorized to set this reporting line.', status: 403 }
    }
  } else {
    // Even for admin overrides, non-Founders cannot assign reporting to someone at a lower/equal L-level
    // if an L-hierarchy is already established in that department, unless proposedMgr is Founder
    if (
      proposedMgrNode &&
      !isFounderNode(proposedMgrNode) &&
      targetNode.hierarchyLevel > 0 &&
      proposedMgrNode.hierarchyLevel <= targetNode.hierarchyLevel
    ) {
      return {
        ok: false,
        error: `Reporting manager (L${proposedMgrNode.hierarchyLevel}) must hold a higher level than L${targetNode.hierarchyLevel}.`,
        status: 400,
      }
    }
  }

  // 1. Sync Supabase 1 `user_approvers` (strictly priority = 1)
  const syncRes = await syncDirectManagerToApprovers(targetUserId, proposedManagerId)
  if (!syncRes.ok) {
    return { ok: false, error: syncRes.error || 'Failed to update user_approvers.', status: 500 }
  }

  // 2. Sync MongoDB `hr_org_hierarchy_nodes`
  const nowIso = new Date().toISOString()
  try {
    await ensureHierarchyIndexes()
    const db = await getMongoDb()
    await db.collection<OrgHierarchyDoc>('hr_org_hierarchy_nodes').updateOne(
      { user_id: targetUserId },
      {
        $set: {
          department_id: targetNode.departmentId,
          reports_to_user_id: proposedManagerId,
          updated_at: nowIso,
        },
        $setOnInsert: {
          user_id: targetUserId,
          hierarchy_level: targetNode.hierarchyLevel,
          promoted_by_user_id: null,
          promoted_at: null,
        },
      },
      { upsert: true }
    )
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Failed to persist hierarchy node.', status: 500 }
  }

  await writeAuditLog({
    actorId,
    actorEmail,
    action: 'approver_updated',
    entityTable: 'hr_org_hierarchy_nodes',
    entityId: targetUserId,
    beforeData: { reports_to_user_id: targetNode.reportsToUserId },
    afterData: { reports_to_user_id: proposedManagerId },
  }).catch(() => {})

  revalidateHierarchyPaths()
  return { ok: true }
}

/**
 * Promotes or demotes a department member's `L` level (`0 = IC`, `1 = L1`, `2 = L2`, ...)
 * enforcing `canPromoteToLevel` (`only L_{i+1} can make L_i`) and `canDemoteToLevel`.
 */
export async function updateMemberHierarchyLevel(params: {
  actorId: string
  actorEmail: string
  targetUserId: string
  desiredLevel: number
}): Promise<{
  ok: boolean
  error?: string
  status?: number
  newLevel?: number
  reportsToUserId?: string | null
}> {
  const { actorId, actorEmail, targetUserId, desiredLevel } = params
  const { nodesByUser, profilesByUser } = await loadAllHierarchyNodes()

  const actorNode = nodesByUser.get(actorId) ?? {
    userId: actorId,
    departmentId: null,
    hierarchyLevel: isFounderEmail(actorEmail) ? FOUNDER_HIERARCHY_LEVEL : 0,
    reportsToUserId: null,
    isFounder: isFounderEmail(actorEmail),
  }
  const targetNode = nodesByUser.get(targetUserId)
  const targetProfile = profilesByUser.get(targetUserId)
  if (!targetNode || !targetProfile) {
    return { ok: false, error: 'Target employee not found.', status: 404 }
  }

  if (desiredLevel === targetNode.hierarchyLevel) {
    return {
      ok: true,
      newLevel: targetNode.hierarchyLevel,
      reportsToUserId: targetNode.reportsToUserId,
    }
  }

  const isPromotion = desiredLevel > targetNode.hierarchyLevel
  const check = isPromotion
    ? canPromoteToLevel({
        actor: actorNode,
        target: targetNode,
        desiredLevel,
        allNodes: nodesByUser,
      })
    : canDemoteToLevel({
        actor: actorNode,
        target: targetNode,
        desiredLevel,
        allNodes: nodesByUser,
      })

  if (!check.allowed) {
    return { ok: false, error: check.reason ?? 'Level change not permitted.', status: 403 }
  }

  // Determine reporting manager after level change:
  // - When L_{i+1} promotes someone to L_i, that new L_i reports directly to L_{i+1} (actor).
  // - When Founder promotes someone to a level >= their current manager's level, re-parent to Founder.
  let nextReportsTo = targetNode.reportsToUserId
  if (isPromotion) {
    if (!isFounderNode(actorNode)) {
      nextReportsTo = actorNode.userId
    } else {
      const currMgr = nextReportsTo ? nodesByUser.get(nextReportsTo) : null
      if (!currMgr || (!isFounderNode(currMgr) && currMgr.hierarchyLevel <= desiredLevel)) {
        nextReportsTo = actorNode.userId
      }
    }
  }

  const syncRes = await syncDirectManagerToApprovers(targetUserId, nextReportsTo)
  if (!syncRes.ok) {
    return { ok: false, error: syncRes.error || 'Failed to sync reporting line.', status: 500 }
  }

  const nowIso = new Date().toISOString()
  try {
    await ensureHierarchyIndexes()
    const db = await getMongoDb()
    await db.collection<OrgHierarchyDoc>('hr_org_hierarchy_nodes').updateOne(
      { user_id: targetUserId },
      {
        $set: {
          department_id: targetNode.departmentId,
          hierarchy_level: desiredLevel,
          reports_to_user_id: nextReportsTo,
          promoted_by_user_id: actorId,
          promoted_at: nowIso,
          updated_at: nowIso,
        },
      },
      { upsert: true }
    )
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Failed to save hierarchy level.', status: 500 }
  }

  // Auto-upgrade RBAC tier from employee/intern -> manager when promoted to L1+
  if (desiredLevel >= 1) {
    try {
      const targetAccess = await resolveTargetUserAccess(targetUserId, targetProfile.email)
      if (
        targetAccess.access.accessLevel === 'employee' ||
        targetAccess.access.accessLevel === 'intern'
      ) {
        await persistUserAccessControl({
          targetUserId,
          targetEmail: targetProfile.email,
          accessLevel: 'manager',
          actorId,
          actorEmail,
          beforeSummary: { access_level: targetAccess.access.accessLevel },
        })
      }
    } catch {
      // Non-fatal
    }
  }

  await writeAuditLog({
    actorId,
    actorEmail,
    action: 'user_updated',
    entityTable: 'hr_org_hierarchy_nodes',
    entityId: targetUserId,
    beforeData: {
      hierarchy_level: targetNode.hierarchyLevel,
      reports_to_user_id: targetNode.reportsToUserId,
    },
    afterData: {
      hierarchy_level: desiredLevel,
      reports_to_user_id: nextReportsTo,
    },
  }).catch(() => {})

  revalidateHierarchyPaths()
  return { ok: true, newLevel: desiredLevel, reportsToUserId: nextReportsTo }
}

/**
 * Ensures an `hr_org_hierarchy_nodes` entry exists when provisioning a new hire
 * or moving an employee to a new department.
 */
export async function upsertProvisionedHierarchyNode(params: {
  userId: string
  departmentId: string | null
  hierarchyLevel: number
  reportsToUserId: string | null
  actorId?: string | null
}): Promise<void> {
  const { userId, departmentId, hierarchyLevel, reportsToUserId, actorId = null } = params
  await syncDirectManagerToApprovers(userId, reportsToUserId)

  const nowIso = new Date().toISOString()
  try {
    await ensureHierarchyIndexes()
    const db = await getMongoDb()
    await db.collection<OrgHierarchyDoc>('hr_org_hierarchy_nodes').updateOne(
      { user_id: userId },
      {
        $set: {
          department_id: departmentId,
          hierarchy_level: hierarchyLevel,
          reports_to_user_id: reportsToUserId,
          promoted_by_user_id: actorId,
          promoted_at: hierarchyLevel > 0 ? nowIso : null,
          updated_at: nowIso,
        },
      },
      { upsert: true }
    )
  } catch {
    // Non-fatal
  }
  revalidateHierarchyPaths()
}
