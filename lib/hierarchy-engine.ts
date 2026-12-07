// ============================================================
// Per-Department Dynamic L1 / L2 / L3 ... / Ln Hierarchy Engine
// Pure, isomorphic module (zero DB/Next.js imports — 100% unit-testable).
//
// Level semantics (per department):
//   0  = IC / Employee (Developer, Tester, Executive, Intern)
//   1  = L1 Manager
//   2  = L2 Manager
//   ...
//   n  = Ln (top-most level of that department, reports to Founder)
//   99 = Founder / Super Admin (global root outside departmental levels)
// ============================================================

export const FOUNDER_HIERARCHY_LEVEL = 99
export const MAX_DEPT_HIERARCHY_LEVEL = 20

export interface HierarchyNode {
  userId: string
  departmentId: string | null
  hierarchyLevel: number
  reportsToUserId: string | null
  isFounder?: boolean
}

export interface ValidationResult {
  allowed: boolean
  reason?: string
}

export function isFounderNode(node: Pick<HierarchyNode, 'isFounder' | 'hierarchyLevel'>): boolean {
  return Boolean(node.isFounder) || node.hierarchyLevel >= FOUNDER_HIERARCHY_LEVEL
}

export function formatHierarchyShortBadge(level: number, isFounder?: boolean): string {
  if (isFounder || level >= FOUNDER_HIERARCHY_LEVEL) return 'Founder'
  if (!Number.isFinite(level) || level <= 0) return 'IC'
  return `L${Math.floor(level)}`
}

export function formatHierarchyLevelLabel(level: number, isFounder?: boolean): string {
  if (isFounder || level >= FOUNDER_HIERARCHY_LEVEL) return 'Founder / Executive Root'
  if (!Number.isFinite(level) || level <= 0) return 'IC (Individual Contributor)'
  return `L${Math.floor(level)} Manager`
}

export function getDepartmentMaxLevel(
  nodes: Iterable<HierarchyNode>,
  departmentId: string | null | undefined
): number {
  if (!departmentId) return 0
  let max = 0
  for (const n of nodes) {
    if (isFounderNode(n)) continue
    if (n.departmentId === departmentId && n.hierarchyLevel > max) {
      max = n.hierarchyLevel
    }
  }
  return max
}

/**
 * Returns true if setting `targetUserId.reportsToUserId = proposedManagerId`
 * creates a self-loop or multi-hop cycle in the reporting graph.
 */
export function wouldCreateReportingCycle(
  allNodes: Map<string, HierarchyNode>,
  targetUserId: string,
  proposedManagerId: string | null | undefined
): boolean {
  if (!proposedManagerId) return false
  if (proposedManagerId === targetUserId) return true

  const visited = new Set<string>([targetUserId])
  let cursor: string | null | undefined = proposedManagerId
  while (cursor) {
    if (visited.has(cursor)) return true
    visited.add(cursor)
    const nextNode = allNodes.get(cursor)
    cursor = nextNode?.reportsToUserId ?? null
  }
  return false
}

/**
 * Returns true if `candidateUserId` is strictly inside `ancestorUserId`'s downward
 * reporting subtree (i.e. walking `reportsToUserId` upward from `candidate` reaches `ancestor`).
 */
export function isInDownwardSubtree(
  allNodes: Map<string, HierarchyNode>,
  ancestorUserId: string,
  candidateUserId: string
): boolean {
  if (!ancestorUserId || !candidateUserId || ancestorUserId === candidateUserId) return false
  const visited = new Set<string>([candidateUserId])
  let cursor = allNodes.get(candidateUserId)?.reportsToUserId ?? null
  while (cursor) {
    if (cursor === ancestorUserId) return true
    if (visited.has(cursor)) return false
    visited.add(cursor)
    cursor = allNodes.get(cursor)?.reportsToUserId ?? null
  }
  return false
}

export function getDirectReportsOf(
  allNodes: Map<string, HierarchyNode>,
  managerUserId: string
): HierarchyNode[] {
  const out: HierarchyNode[] = []
  for (const n of allNodes.values()) {
    if (n.reportsToUserId === managerUserId) out.push(n)
  }
  return out
}

/**
 * Core Promotion Rule:
 * - Founder can promote/set any non-Founder user in a department to `1..20`
 *   (including bootstrapping a department's top-most `L_top` or expanding depth).
 * - Otherwise, ONLY `L_{i+1}` (`actor.hierarchyLevel === desiredLevel + 1`, `>= 2`)
 *   can promote a person strictly inside their own downward subtree in the SAME
 *   department to `L_i` (`desiredLevel`).
 * - `L1` and `IC` (`level <= 1`) can NEVER promote anyone to `L1+`.
 */
export function canPromoteToLevel(params: {
  actor: HierarchyNode
  target: HierarchyNode
  desiredLevel: number
  allNodes: Map<string, HierarchyNode>
}): ValidationResult {
  const { actor, target, desiredLevel, allNodes } = params

  if (!Number.isInteger(desiredLevel) || desiredLevel < 1 || desiredLevel > MAX_DEPT_HIERARCHY_LEVEL) {
    return {
      allowed: false,
      reason: `Target level must be an integer between L1 and L${MAX_DEPT_HIERARCHY_LEVEL}.`,
    }
  }
  if (actor.userId === target.userId) {
    return { allowed: false, reason: 'You cannot promote yourself.' }
  }
  if (isFounderNode(target)) {
    return { allowed: false, reason: 'Founder hierarchy level cannot be modified.' }
  }
  if (!target.departmentId) {
    return {
      allowed: false,
      reason: 'Assign the employee to a department before assigning an L-level.',
    }
  }

  // Founder can bootstrap or expand department levels
  if (isFounderNode(actor)) {
    const conflictingReports = getDirectReportsOf(allNodes, target.userId).filter(
      (r) => !isFounderNode(r) && r.hierarchyLevel >= desiredLevel
    )
    if (conflictingReports.length > 0) {
      return {
        allowed: false,
        reason: `Target already manages direct report(s) at L${conflictingReports[0].hierarchyLevel} or higher. Reassign them first.`,
      }
    }
    return { allowed: true }
  }

  // Non-Founder: strictly L_{i+1} -> L_i within same department & downward subtree
  if (actor.hierarchyLevel < 2) {
    return {
      allowed: false,
      reason: 'Only L2+ managers (or Founder) can promote a team member to L1 or above.',
    }
  }
  if (!actor.departmentId || actor.departmentId !== target.departmentId) {
    return {
      allowed: false,
      reason: 'Managers can only promote members within their own department.',
    }
  }
  if (desiredLevel !== actor.hierarchyLevel - 1) {
    return {
      allowed: false,
      reason: `As L${actor.hierarchyLevel}, you can only create L${actor.hierarchyLevel - 1} (only L_{i+1} can make L_i).`,
    }
  }
  if (target.hierarchyLevel >= desiredLevel) {
    return {
      allowed: false,
      reason: `Target is already L${target.hierarchyLevel} or higher.`,
    }
  }
  if (!isInDownwardSubtree(allNodes, actor.userId, target.userId)) {
    return {
      allowed: false,
      reason: 'You can only promote members who are inside your downward reporting tree.',
    }
  }

  return { allowed: true }
}

/**
 * Demotion / Re-leveling Rule:
 * - Founder or `L_{i+1}` (for a subordinate `L_i` in their subtree & same department)
 *   can lower `target` to `desiredLevel` (`0 <= desiredLevel < target.hierarchyLevel`).
 * - Blocked if `target` still has direct reports with `hierarchyLevel >= desiredLevel`.
 */
export function canDemoteToLevel(params: {
  actor: HierarchyNode
  target: HierarchyNode
  desiredLevel: number
  allNodes: Map<string, HierarchyNode>
}): ValidationResult {
  const { actor, target, desiredLevel, allNodes } = params

  if (!Number.isInteger(desiredLevel) || desiredLevel < 0 || desiredLevel >= target.hierarchyLevel) {
    return { allowed: false, reason: 'Demotion target level must be lower than current level.' }
  }
  if (actor.userId === target.userId) {
    return { allowed: false, reason: 'You cannot change your own hierarchy level.' }
  }
  if (isFounderNode(target)) {
    return { allowed: false, reason: 'Founder hierarchy level cannot be modified.' }
  }

  if (!isFounderNode(actor)) {
    if (!actor.departmentId || actor.departmentId !== target.departmentId) {
      return { allowed: false, reason: 'Cross-department level changes are not permitted.' }
    }
    if (actor.hierarchyLevel !== target.hierarchyLevel + 1) {
      return {
        allowed: false,
        reason: `Only L${target.hierarchyLevel + 1} (or Founder) can demote an L${target.hierarchyLevel}.`,
      }
    }
    if (!isInDownwardSubtree(allNodes, actor.userId, target.userId)) {
      return { allowed: false, reason: 'Target is not in your downward reporting tree.' }
    }
  }

  const conflictingReports = getDirectReportsOf(allNodes, target.userId).filter(
    (r) => !isFounderNode(r) && r.hierarchyLevel >= desiredLevel
  )
  if (conflictingReports.length > 0) {
    return {
      allowed: false,
      reason:
        desiredLevel === 0
          ? 'Reassign all direct reports before moving this manager back to IC.'
          : `Reassign direct reports at L${desiredLevel}+ before lowering this manager's level.`,
    }
  }

  return { allowed: true }
}

/**
 * Reporting-Line Assignment Rule:
 * - Acyclic graph invariant always enforced (no self-loop or multi-hop cycles).
 * - Founder may assign any valid reporting line (Founder root or a manager in the same
 *   department with strictly higher `hierarchyLevel` than `target`).
 * - `L_i` (`actor.hierarchyLevel >= 1`):
 *   - Can NEVER assign reporting to `L_{i+1}` or above (including Founder or actor's manager).
 *   - Can NEVER assign across departments or to a peer `L_i` outside their own subtree.
 *   - `target` must be in the same department, have `target.hierarchyLevel < actor.hierarchyLevel`,
 *     and either already sit in `actor`'s downward subtree OR be a pending-placement hire
 *     (`allowUnplacedInSameDept === true`).
 *   - `proposedManager` must be EITHER `actor` themselves (`L_i`) OR strictly inside `actor`'s
 *     downward subtree in the same department, with `proposedManager.hierarchyLevel > target.hierarchyLevel`
 *     and `proposedManager.hierarchyLevel <= actor.hierarchyLevel`.
 */
export function canAssignReportingManager(params: {
  actor: HierarchyNode
  target: HierarchyNode
  proposedManager: HierarchyNode | null
  allNodes: Map<string, HierarchyNode>
  allowUnplacedInSameDept?: boolean
}): ValidationResult {
  const { actor, target, proposedManager, allNodes, allowUnplacedInSameDept = false } = params

  if (isFounderNode(target)) {
    return { allowed: false, reason: 'Founder sits at the root and does not report to anyone.' }
  }
  if (proposedManager && wouldCreateReportingCycle(allNodes, target.userId, proposedManager.userId)) {
    return {
      allowed: false,
      reason: 'Invalid reporting line: this assignment would create a reporting cycle.',
    }
  }

  // Founder governance
  if (isFounderNode(actor)) {
    if (!proposedManager) {
      return { allowed: true }
    }
    if (isFounderNode(proposedManager)) {
      return { allowed: true }
    }
    if (
      target.departmentId &&
      proposedManager.departmentId &&
      target.departmentId !== proposedManager.departmentId
    ) {
      return {
        allowed: false,
        reason: 'Manager and employee must belong to the same department (or report to Founder).',
      }
    }
    if (proposedManager.hierarchyLevel <= target.hierarchyLevel) {
      return {
        allowed: false,
        reason: `Reporting manager (${formatHierarchyShortBadge(proposedManager.hierarchyLevel)}) must hold a higher level than ${formatHierarchyShortBadge(target.hierarchyLevel)}.`,
      }
    }
    return { allowed: true }
  }

  // L_i manager governance
  if (actor.hierarchyLevel < 1) {
    return {
      allowed: false,
      reason: 'Individual Contributors cannot modify reporting lines.',
    }
  }
  if (!proposedManager) {
    return {
      allowed: false,
      reason: 'A valid reporting manager is required.',
    }
  }
  if (!actor.departmentId || target.departmentId !== actor.departmentId) {
    return {
      allowed: false,
      reason: 'You can only manage reporting lines within your own department.',
    }
  }
  if (isFounderNode(proposedManager) || proposedManager.hierarchyLevel > actor.hierarchyLevel) {
    return {
      allowed: false,
      reason: `As L${actor.hierarchyLevel}, you can never set reporting to L${actor.hierarchyLevel + 1} or above.`,
    }
  }
  if (proposedManager.departmentId !== actor.departmentId) {
    return {
      allowed: false,
      reason: 'Proposed reporting manager must be in your department.',
    }
  }
  if (target.hierarchyLevel >= actor.hierarchyLevel) {
    return {
      allowed: false,
      reason: `As L${actor.hierarchyLevel}, you can only assign reporting for levels below L${actor.hierarchyLevel}.`,
    }
  }

  const targetInSubtree = isInDownwardSubtree(allNodes, actor.userId, target.userId)
  if (!targetInSubtree && !allowUnplacedInSameDept) {
    return {
      allowed: false,
      reason: 'You can only change reporting lines for members in your downward reporting tree.',
    }
  }

  const managerIsSelf = proposedManager.userId === actor.userId
  const managerInSubtree = isInDownwardSubtree(allNodes, actor.userId, proposedManager.userId)
  if (!managerIsSelf && !managerInSubtree) {
    return {
      allowed: false,
      reason: 'You can only assign reporting to yourself or a manager inside your downward reporting tree.',
    }
  }

  if (proposedManager.hierarchyLevel <= target.hierarchyLevel) {
    return {
      allowed: false,
      reason: `Proposed manager (${formatHierarchyShortBadge(proposedManager.hierarchyLevel)}) must be at a higher level than ${formatHierarchyShortBadge(target.hierarchyLevel)}.`,
    }
  }

  return { allowed: true }
}

/**
 * Hiring Requisition Creation Rule:
 * - Founder can raise requisitions for any department and level.
 * - Any `L_i` (`i >= 1`) can raise a hiring requisition to HR for their own department
 *   at a target level strictly below `i` (`0 <= targetHierarchyLevel < actor.hierarchyLevel`).
 */
export function canCreateRequisitionForLevel(params: {
  actor: HierarchyNode
  departmentId: string
  targetHierarchyLevel: number
}): ValidationResult {
  const { actor, departmentId, targetHierarchyLevel } = params

  if (!departmentId) {
    return { allowed: false, reason: 'Department is required for a hiring requisition.' }
  }
  if (!Number.isInteger(targetHierarchyLevel) || targetHierarchyLevel < 0 || targetHierarchyLevel > MAX_DEPT_HIERARCHY_LEVEL) {
    return { allowed: false, reason: 'Invalid target hierarchy level.' }
  }

  if (isFounderNode(actor)) {
    return { allowed: true }
  }

  if (actor.hierarchyLevel < 1) {
    return {
      allowed: false,
      reason: 'Only L1+ managers (or Founder) can submit hiring requisitions to HR.',
    }
  }
  if (!actor.departmentId || actor.departmentId !== departmentId) {
    return {
      allowed: false,
      reason: 'You can only request hires for your own department.',
    }
  }
  if (targetHierarchyLevel >= actor.hierarchyLevel) {
    return {
      allowed: false,
      reason: `As L${actor.hierarchyLevel}, you can only request hires below L${actor.hierarchyLevel}.`,
    }
  }

  return { allowed: true }
}

/**
 * Bottom-up level inference used strictly for initial bootstrap of legacy users
 * who do not yet have an explicit `hr_org_hierarchy_nodes` document:
 * - Leaf nodes with 0 direct reports => 0 (`IC`), unless marked `isDeptHead` => 1 (`L1`).
 * - Manager with direct reports in same department => `1 + max(childLevel)`.
 */
export function inferInitialLevelsBottomUp(params: {
  users: Array<{
    userId: string
    departmentId: string | null
    reportsToUserId: string | null
    isFounder: boolean
    isDeptHead?: boolean
  }>
}): Map<string, number> {
  const byId = new Map(params.users.map((u) => [u.userId, u]))
  const childrenByMgr = new Map<string, string[]>()
  for (const u of params.users) {
    if (u.isFounder || !u.reportsToUserId) continue
    if (!childrenByMgr.has(u.reportsToUserId)) childrenByMgr.set(u.reportsToUserId, [])
    childrenByMgr.get(u.reportsToUserId)!.push(u.userId)
  }

  const memo = new Map<string, number>()
  const visiting = new Set<string>()

  function compute(uid: string): number {
    if (memo.has(uid)) return memo.get(uid)!
    const u = byId.get(uid)
    if (!u) return 0
    if (u.isFounder) {
      memo.set(uid, FOUNDER_HIERARCHY_LEVEL)
      return FOUNDER_HIERARCHY_LEVEL
    }
    if (visiting.has(uid)) return 0
    visiting.add(uid)

    const kids = (childrenByMgr.get(uid) ?? []).filter((cid) => {
      const child = byId.get(cid)
      return child && !child.isFounder && child.departmentId === u.departmentId
    })

    let lvl = 0
    if (kids.length > 0) {
      let maxChild = 0
      for (const cid of kids) {
        const cl = compute(cid)
        if (cl > maxChild) maxChild = cl
      }
      lvl = Math.min(MAX_DEPT_HIERARCHY_LEVEL, maxChild + 1)
    } else if (u.isDeptHead) {
      lvl = 1
    }

    visiting.delete(uid)
    memo.set(uid, lvl)
    return lvl
  }

  for (const u of params.users) compute(u.userId)
  return memo
}
