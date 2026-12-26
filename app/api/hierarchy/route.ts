import { NextResponse, type NextRequest } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { getLarkTenantAccessToken, isLarkConfigured } from '@/lib/lark'
import {
  getDepartmentHeadMap,
  getServerAccessContext,
  listAllStaffAccessMap,
} from '@/lib/rbac-server'
import {
  ACCESS_TIER_DEFINITIONS,
  type AccessLevel,
  canManageOrg,
  isFounderEmail,
  isPrivilegedDirectoryViewer,
  resolveInitialAccessFromLark,
} from '@/lib/rbac'
import {
  FOUNDER_HIERARCHY_LEVEL,
  canAssignReportingManager,
  canDemoteToLevel,
  canPromoteToLevel,
  formatHierarchyShortBadge,
  getDepartmentMaxLevel,
  isFounderNode,
} from '@/lib/hierarchy-engine'
import { loadAllHierarchyNodes } from '@/lib/hierarchy-server'

export const dynamic = 'force-dynamic'

export interface OrgPerson {
  id: string
  portalUserId: string | null
  larkOpenId: string | null
  name: string
  email: string
  title: string
  roles: string[]
  accessLevel: AccessLevel
  accessLabel: string
  accessBadgeClass: string
  isPortalRegistered: boolean
  isActive: boolean
  avatarUrl: string | null
  departmentId: string | null
  departmentName: string | null
  managerId: string | null
  isDepartmentHead: boolean
  isLeadership: boolean
  hierarchyLevel?: number
  hierarchyBadge?: string
  canPromoteToLevel?: number | null
  canDemoteToLevel?: number | null
  canAssignManager?: boolean
  eligibleManagers?: Array<{ id: string; name: string; badge: string }>
}

export interface OrgDepartmentNode {
  id: string
  name: string
  description: string | null
  parentId: string | null
  head: OrgPerson | null
  members: OrgPerson[]
  subDepartments: OrgDepartmentNode[]
}

const LARK_API_BASE = 'https://open.larksuite.com/open-apis'

interface LarkRawUser {
  open_id: string
  name: string
  email: string
  title: string
  avatarUrl: string | null
  departmentId: string | null
  leaderOpenId: string | null
}

async function tryFetchLarkData(): Promise<
  | {
      ok: true
      departments: Array<{
        open_department_id: string
        name: string
        parent_department_id?: string
        leader_user_id?: string
      }>
      users: LarkRawUser[]
      usersByDept: Map<string, string[]>
    }
  | { ok: false; note: string }
> {
  if (!isLarkConfigured()) {
    return { ok: false, note: 'Lark app credentials are not configured.' }
  }

  try {
    const token = await getLarkTenantAccessToken()
    const headers = { Authorization: `Bearer ${token}` }

    const deptRes = await fetch(
      `${LARK_API_BASE}/contact/v3/departments/0/children?fetch_child=true&department_id_type=open_department_id&user_id_type=open_id&page_size=50`,
      { headers, cache: 'no-store' }
    )
    const deptJson = (await deptRes.json()) as {
      code: number
      msg?: string
      data?: {
        items?: Array<{
          open_department_id: string
          name: string
          parent_department_id?: string
          leader_user_id?: string
        }>
      }
    }

    if (!deptRes.ok || deptJson.code !== 0) {
      return {
        ok: false,
        note: `Lark live org sync waiting for permission (code ${deptJson.code}). Enable "contact:contact.base:readonly" & "contact:department.organize:readonly" in Lark Developer Console and publish a version to mirror Lark departments automatically.`,
      }
    }

    const rawDepts = deptJson.data?.items ?? []
    const deptIdsToQuery = ['0', ...rawDepts.map(d => d.open_department_id)]
    const peopleByOpenId = new Map<string, LarkRawUser>()
    const usersByDept = new Map<string, string[]>()

    await Promise.all(
      deptIdsToQuery.map(async deptId => {
        const uRes = await fetch(
          `${LARK_API_BASE}/contact/v3/users/find_by_department?department_id=${encodeURIComponent(deptId)}&department_id_type=open_department_id&user_id_type=open_id&page_size=50`,
          { headers, cache: 'no-store' }
        )
        const uJson = (await uRes.json()) as {
          code: number
          data?: {
            items?: Array<{
              open_id: string
              name?: string
              en_name?: string
              email?: string
              enterprise_email?: string
              job_title?: string
              leader_user_id?: string
              avatar?: { avatar_240?: string; avatar_72?: string; avatar_origin?: string }
            }>
          }
        }
        if (!uRes.ok || uJson.code !== 0) return

        const memberIds: string[] = []
        for (const u of uJson.data?.items ?? []) {
          memberIds.push(u.open_id)
          if (!peopleByOpenId.has(u.open_id)) {
            const email = (u.enterprise_email || u.email || '').trim().toLowerCase()
            const name = (u.name || u.en_name || email.split('@')[0] || 'Team Member').trim()
            peopleByOpenId.set(u.open_id, {
              open_id: u.open_id,
              name,
              email,
              title: (u.job_title || '').trim(),
              avatarUrl: u.avatar?.avatar_240 || u.avatar?.avatar_72 || u.avatar?.avatar_origin || null,
              departmentId: deptId === '0' ? null : deptId,
              leaderOpenId: u.leader_user_id || null,
            })
          }
        }
        usersByDept.set(deptId, memberIds)
      })
    )

    return {
      ok: true,
      departments: rawDepts,
      users: Array.from(peopleByOpenId.values()),
      usersByDept,
    }
  } catch (err: any) {
    return {
      ok: false,
      note: err?.message || 'Lark API unavailable; showing live HR Portal database.',
    }
  }
}

export async function GET(request: NextRequest) {
  const caller = await getServerAccessContext()
  if (!caller) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  if (caller.access.accessLevel === 'intern') {
    return NextResponse.json({ error: 'Organization hierarchy is not available for intern accounts.' }, { status: 403 })
  }

  const canSeeInactive = isPrivilegedDirectoryViewer(caller.access.accessLevel)
  const statusParam = new URL(request.url).searchParams.get('status')?.trim().toLowerCase() || (canSeeInactive ? 'all' : 'active')
  const effectiveStatus = canSeeInactive ? statusParam : 'active'
  const isAdmin = canManageOrg(caller.access.accessLevel)

  // Always load live Portal DB users + departments + D1 department heads + RBAC access map + L1-Ln hierarchy nodes
  const [deptsRes, profilesRes, approversRes, deptHeadMap, staffAccess, larkResult, hierarchyState] = await Promise.all([
    supabaseAdmin.from('departments').select('id, name, description').order('name'),
    supabaseAdmin
      .from('user_profiles')
      .select('id, email, full_name, display_name, department_id, designation, is_active')
      .order('full_name'),
    supabaseAdmin
      .from('user_approvers')
      .select('user_id, approver_id, priority')
      .order('priority', { ascending: true }),
    getDepartmentHeadMap(),
    listAllStaffAccessMap(),
    tryFetchLarkData(),
    loadAllHierarchyNodes(),
  ])

  const { nodesByUser } = hierarchyState
  const callerNode = nodesByUser.get(caller.userId) ?? {
    userId: caller.userId,
    departmentId: null,
    hierarchyLevel: isFounderEmail(caller.email) ? FOUNDER_HIERARCHY_LEVEL : 0,
    reportsToUserId: null,
    isFounder: isFounderEmail(caller.email),
  }

  const computePersonHierarchyMeta = (portalUserId: string | null, fallbackEmail: string) => {
    if (!portalUserId) {
      const f = isFounderEmail(fallbackEmail)
      return {
        hierarchyLevel: f ? FOUNDER_HIERARCHY_LEVEL : 0,
        hierarchyBadge: formatHierarchyShortBadge(f ? FOUNDER_HIERARCHY_LEVEL : 0, f),
        canPromoteToLevel: null as number | null,
        canDemoteToLevel: null as number | null,
        canAssignManager: false,
        eligibleManagers: [] as Array<{ id: string; name: string; badge: string }>,
      }
    }
    const targetNode = nodesByUser.get(portalUserId)
    if (!targetNode) {
      return {
        hierarchyLevel: 0,
        hierarchyBadge: 'IC',
        canPromoteToLevel: null,
        canDemoteToLevel: null,
        canAssignManager: false,
        eligibleManagers: [],
      }
    }

    let nextPromote: number | null = null
    if (isFounderNode(callerNode) && !isFounderNode(targetNode) && targetNode.departmentId) {
      const deptMax = getDepartmentMaxLevel(nodesByUser.values(), targetNode.departmentId)
      const candidateLvl = Math.min(20, Math.max(targetNode.hierarchyLevel + 1, targetNode.hierarchyLevel === 0 ? 1 : targetNode.hierarchyLevel + 1))
      if (
        candidateLvl <= deptMax + 1 &&
        canPromoteToLevel({
          actor: callerNode,
          target: targetNode,
          desiredLevel: candidateLvl,
          allNodes: nodesByUser,
        }).allowed
      ) {
        nextPromote = candidateLvl
      }
    } else if (!isFounderNode(callerNode) && callerNode.hierarchyLevel >= 2) {
      const desired = callerNode.hierarchyLevel - 1
      if (
        canPromoteToLevel({
          actor: callerNode,
          target: targetNode,
          desiredLevel: desired,
          allNodes: nodesByUser,
        }).allowed
      ) {
        nextPromote = desired
      }
    }

    let nextDemote: number | null = null
    if (!isFounderNode(targetNode) && targetNode.hierarchyLevel >= 1) {
      const desired = targetNode.hierarchyLevel - 1
      if (
        canDemoteToLevel({
          actor: callerNode,
          target: targetNode,
          desiredLevel: desired,
          allNodes: nodesByUser,
        }).allowed
      ) {
        nextDemote = desired
      }
    }

    const eligibleManagers: Array<{ id: string; name: string; badge: string }> = []
    if (!isFounderNode(targetNode) && targetNode.userId !== callerNode.userId) {
      for (const candNode of nodesByUser.values()) {
        if (candNode.userId === targetNode.userId) continue
        const prof = hierarchyState.profilesByUser.get(candNode.userId)
        if (!prof || !prof.is_active) continue
        if (
          canAssignReportingManager({
            actor: callerNode,
            target: targetNode,
            proposedManager: candNode,
            allNodes: nodesByUser,
          }).allowed
        ) {
          eligibleManagers.push({
            id: candNode.userId,
            name: prof.display_name || prof.full_name || prof.email,
            badge: formatHierarchyShortBadge(candNode.hierarchyLevel, candNode.isFounder),
          })
        }
      }
      eligibleManagers.sort((a, b) => a.name.localeCompare(b.name))
    }

    return {
      hierarchyLevel: targetNode.hierarchyLevel,
      hierarchyBadge: formatHierarchyShortBadge(targetNode.hierarchyLevel, targetNode.isFounder),
      canPromoteToLevel: nextPromote,
      canDemoteToLevel: nextDemote,
      canAssignManager: eligibleManagers.length > 0,
      eligibleManagers,
    }
  }

  const managerByUser = new Map<string, string>()
  for (const a of approversRes.data ?? []) {
    if (!managerByUser.has(a.user_id)) {
      managerByUser.set(a.user_id, a.approver_id)
    }
  }

  const deptNameById = new Map<string, string>()
  for (const d of deptsRes.data ?? []) {
    deptNameById.set(d.id, d.name)
  }
  const deptHeadIds = new Set<string>(deptHeadMap.values())

  // Build canonical Portal people map indexed by userId AND lowercase email
  const portalById = new Map<string, OrgPerson>()
  const portalByEmail = new Map<string, OrgPerson>()

  let activeCount = 0
  let inactiveCount = 0

  for (const p of (profilesRes.data ?? []) as any[]) {
    const isActive = Boolean(p.is_active)
    if (isActive) activeCount++
    else inactiveCount++

    const email = (p.email || '').trim().toLowerCase()
    const resolved =
      staffAccess.accessByUserId.get(p.id) ??
      (email ? staffAccess.accessByEmail.get(email) : undefined)
    const accessLevel: AccessLevel = resolved?.accessLevel ?? 'employee'
    const tier = ACCESS_TIER_DEFINITIONS[accessLevel]
    const roles = resolved?.dbRoles ?? ['employee']
    const isLeadership = ['founder', 'admin', 'director'].includes(accessLevel)
    const displayName = (p.display_name || p.full_name || email.split('@')[0] || 'Team Member').trim()

    const hNode = nodesByUser.get(p.id)
    const hMeta = computePersonHierarchyMeta(p.id, email)
    const person: OrgPerson = {
      id: p.id,
      portalUserId: p.id,
      larkOpenId: null,
      name: displayName,
      email,
      title: (p.designation || '').trim() || tier.label,
      roles,
      accessLevel,
      accessLabel: tier.shortLabel,
      accessBadgeClass: tier.badgeClass,
      isPortalRegistered: true,
      isActive,
      avatarUrl: staffAccess.avatarByUserId.get(p.id) ?? null,
      departmentId: p.department_id || null,
      departmentName: p.department_id ? deptNameById.get(p.department_id) ?? null : null,
      managerId: hNode?.reportsToUserId ?? managerByUser.get(p.id) ?? null,
      isDepartmentHead: deptHeadIds.has(p.id),
      isLeadership,
      ...hMeta,
    }

    portalById.set(p.id, person)
    if (email) portalByEmail.set(email, person)
  }

  const passesStatusFilter = (p: OrgPerson) => {
    if (effectiveStatus === 'active') return p.isActive
    if (effectiveStatus === 'inactive') return !p.isActive
    return true // 'all'
  }

  // Merge Lark org tree + Portal users by lowercase email when Lark API succeeds
  if (larkResult.ok && (larkResult.users.length > 0 || larkResult.departments.length > 0)) {
    const mergedByKey = new Map<string, OrgPerson>()
    const openIdToKey = new Map<string, string>()

    // First pass: build complete open_id -> canonical key map so managerId always resolves
    for (const lu of larkResult.users) {
      const portalMatch = lu.email ? portalByEmail.get(lu.email) : undefined
      openIdToKey.set(lu.open_id, portalMatch ? portalMatch.id : `lark:${lu.open_id}`)
    }

    for (const lu of larkResult.users) {
      const email = lu.email
      const portalMatch = email ? portalByEmail.get(email) : undefined
      const key = openIdToKey.get(lu.open_id)!

      if (portalMatch) {
        mergedByKey.set(key, {
          ...portalMatch,
          larkOpenId: lu.open_id,
          avatarUrl: portalMatch.avatarUrl || lu.avatarUrl,
          title: portalMatch.title || lu.title || portalMatch.accessLabel,
        })
      } else {
        const initLevel = resolveInitialAccessFromLark(email, lu.title)
        const tier = ACCESS_TIER_DEFINITIONS[initLevel]
        const larkMeta = computePersonHierarchyMeta(null, email)
        mergedByKey.set(key, {
          id: lu.open_id,
          portalUserId: null,
          larkOpenId: lu.open_id,
          name: lu.name,
          email,
          title: lu.title || tier.label,
          roles: tier.dbRoles,
          accessLevel: initLevel,
          accessLabel: tier.shortLabel,
          accessBadgeClass: tier.badgeClass,
          isPortalRegistered: false,
          isActive: true,
          avatarUrl: lu.avatarUrl,
          departmentId: lu.departmentId,
          departmentName: null,
          managerId: lu.leaderOpenId ? openIdToKey.get(lu.leaderOpenId) ?? lu.leaderOpenId : null,
          isDepartmentHead: false,
          isLeadership: ['founder', 'admin', 'director'].includes(initLevel),
          ...larkMeta,
        })
      }
    }

    // Include any Portal users NOT present in Lark (e.g. Shraddha or non-Lark accounts)
    for (const p of portalById.values()) {
      if (!mergedByKey.has(p.id)) {
        mergedByKey.set(p.id, p)
      }
    }

    const deptNodeMap = new Map<string, OrgDepartmentNode>()
    const deptNodeByName = new Map<string, OrgDepartmentNode>()
    const assignedKeys = new Set<string>()

    // Map portal department name -> portal dept ID (for D1 deptHeadMap lookup)
    const portalDeptByName = new Map<string, { id: string; name: string; description: string | null }>()
    for (const d of (deptsRes.data ?? []) as any[]) {
      const lower = String(d.name || '').trim().toLowerCase()
      if (lower) portalDeptByName.set(lower, { id: d.id, name: d.name, description: d.description || null })
    }

    for (const d of larkResult.departments) {
      const openIds = larkResult.usersByDept.get(d.open_department_id) ?? []
      let head: OrgPerson | null = null
      const members: OrgPerson[] = []

      for (const oid of openIds) {
        const key = openIdToKey.get(oid)
        const p = key ? mergedByKey.get(key) : undefined
        if (!p || !passesStatusFilter(p)) continue
        const copy: OrgPerson = {
          ...p,
          departmentId: d.open_department_id,
          departmentName: d.name,
          isDepartmentHead: d.leader_user_id === oid,
        }
        if (d.leader_user_id === oid) head = copy
        else members.push(copy)
        if (key) assignedKeys.add(key)
      }

      const portalDept = portalDeptByName.get(d.name.trim().toLowerCase())
      const node: OrgDepartmentNode = {
        id: d.open_department_id,
        name: d.name,
        description: portalDept?.description || null,
        parentId: d.parent_department_id && d.parent_department_id !== '0' ? d.parent_department_id : null,
        head,
        members,
        subDepartments: [],
      }
      deptNodeMap.set(d.open_department_id, node)
      deptNodeByName.set(d.name.trim().toLowerCase(), node)
    }

    // Include any Portal-only departments not present in Lark
    for (const [lowerName, pd] of portalDeptByName.entries()) {
      if (!deptNodeByName.has(lowerName)) {
        const node: OrgDepartmentNode = {
          id: pd.id,
          name: pd.name,
          description: pd.description,
          parentId: null,
          head: null,
          members: [],
          subDepartments: [],
        }
        deptNodeMap.set(pd.id, node)
        deptNodeByName.set(lowerName, node)
      }
    }

    // Apply Portal DB department assignments & D1 department heads for users not yet placed via Lark
    for (const [key, p] of mergedByKey.entries()) {
      if (!passesStatusFilter(p) || p.isLeadership || assignedKeys.has(key)) continue
      const portalDeptLower = (p.departmentName || '').trim().toLowerCase()
      const targetNode = portalDeptLower ? deptNodeByName.get(portalDeptLower) : undefined
      if (!targetNode) continue

      const portalDeptId = portalDeptByName.get(portalDeptLower)?.id
      const configuredHeadId = portalDeptId ? deptHeadMap.get(portalDeptId) : null
      const isHead = Boolean(configuredHeadId && p.portalUserId === configuredHeadId) || p.isDepartmentHead
      const copy: OrgPerson = {
        ...p,
        departmentId: targetNode.id,
        departmentName: targetNode.name,
        isDepartmentHead: isHead,
      }
      if (isHead && !targetNode.head) {
        targetNode.head = copy
      } else if (!targetNode.members.some(m => m.id === copy.id) && targetNode.head?.id !== copy.id) {
        targetNode.members.push(copy)
      }
      assignedKeys.add(key)
    }

    const topDepartments: OrgDepartmentNode[] = []
    for (const node of deptNodeMap.values()) {
      if (node.parentId && deptNodeMap.has(node.parentId)) {
        deptNodeMap.get(node.parentId)!.subDepartments.push(node)
      } else {
        topDepartments.push(node)
      }
    }

    const leaders: OrgPerson[] = []
    const unassigned: OrgPerson[] = []
    for (const [key, p] of mergedByKey.entries()) {
      if (!passesStatusFilter(p)) continue
      if (p.isLeadership) leaders.push(p)
      else if (!assignedKeys.has(key)) unassigned.push(p)
    }

    let filteredTotal = 0
    for (const p of mergedByKey.values()) {
      if (passesStatusFilter(p)) filteredTotal++
    }

    return NextResponse.json({
      source: 'lark_merged',
      rootName: 'Zivic Nexus',
      isAdmin,
      canSeeInactive,
      statusFilter: effectiveStatus,
      viewer: {
        userId: caller.userId,
        hierarchyLevel: callerNode.hierarchyLevel,
        hierarchyBadge: formatHierarchyShortBadge(callerNode.hierarchyLevel, callerNode.isFounder),
        isFounder: Boolean(callerNode.isFounder),
        departmentId: callerNode.departmentId,
      },
      leaders,
      departments: topDepartments,
      unassigned,
      stats: {
        totalPeople: filteredTotal,
        activeCount,
        inactiveCount,
        totalDepartments: topDepartments.length,
        totalLeaders: leaders.length,
      },
      larkSyncNote: null,
    })
  }

  // Fallback (and primary live mode when Lark dept scopes are pending): Portal DB + D1 department heads
  const visiblePeople = Array.from(portalById.values()).filter(passesStatusFilter)
  const visibleById = new Map<string, OrgPerson>(visiblePeople.map(p => [p.id, p]))

  const leaders: OrgPerson[] = []
  const leaderIds = new Set<string>()
  for (const person of visiblePeople) {
    if (person.isLeadership && person.isActive) {
      leaders.push(person)
      leaderIds.add(person.id)
    }
  }
  leaders.sort((a, b) => {
    const aRank = ACCESS_TIER_DEFINITIONS[a.accessLevel].rank
    const bRank = ACCESS_TIER_DEFINITIONS[b.accessLevel].rank
    return bRank - aRank || a.name.localeCompare(b.name)
  })

  const assignedIds = new Set<string>(leaderIds)
  const departments: OrgDepartmentNode[] = (deptsRes.data ?? []).map((d: any) => {
    const headUserId = deptHeadMap.get(d.id) ?? null
    let head: OrgPerson | null = null
    if (headUserId && visibleById.has(headUserId)) {
      head = { ...visibleById.get(headUserId)!, isDepartmentHead: true, departmentName: d.name }
      assignedIds.add(head.id)
    }

    const members: OrgPerson[] = []
    for (const person of visiblePeople) {
      if (person.departmentId === d.id && person.id !== head?.id) {
        if (leaderIds.has(person.id)) continue
        members.push(person)
        assignedIds.add(person.id)
      }
    }

    if (!head) {
      const mgrIdx = members.findIndex(m => m.accessLevel === 'manager' || m.roles.includes('manager'))
      if (mgrIdx >= 0) {
        head = { ...members[mgrIdx], isDepartmentHead: true }
        members.splice(mgrIdx, 1)
      }
    }

    return {
      id: d.id,
      name: d.name,
      description: d.description || null,
      parentId: null,
      head,
      members,
      subDepartments: [],
    }
  })

  const unassigned: OrgPerson[] = []
  for (const person of visiblePeople) {
    if (!assignedIds.has(person.id)) {
      unassigned.push(person)
    }
  }

  return NextResponse.json({
    source: 'supabase',
    rootName: 'Zivic Nexus',
    isAdmin,
    canSeeInactive,
    statusFilter: effectiveStatus,
    viewer: {
      userId: caller.userId,
      hierarchyLevel: callerNode.hierarchyLevel,
      hierarchyBadge: formatHierarchyShortBadge(callerNode.hierarchyLevel, callerNode.isFounder),
      isFounder: Boolean(callerNode.isFounder),
      departmentId: callerNode.departmentId,
    },
    leaders,
    departments,
    unassigned,
    stats: {
      totalPeople: visiblePeople.length,
      activeCount,
      inactiveCount,
      totalDepartments: departments.length,
      totalLeaders: leaders.length,
    },
    larkSyncNote: larkResult.ok ? null : larkResult.note,
  })
}
