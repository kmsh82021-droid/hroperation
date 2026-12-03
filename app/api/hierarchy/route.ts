import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { getLarkTenantAccessToken, isLarkConfigured } from '@/lib/lark'

export const dynamic = 'force-dynamic'

export interface OrgPerson {
  id: string
  name: string
  email: string
  title: string
  roles: string[]
  avatarUrl: string | null
  departmentId: string | null
  departmentName: string | null
  managerId: string | null
  isDepartmentHead: boolean
  isLeadership: boolean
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

async function tryFetchLarkHierarchy(): Promise<{
  ok: true
  rootName: string
  leaders: OrgPerson[]
  departments: OrgDepartmentNode[]
  unassigned: OrgPerson[]
  totalPeople: number
} | { ok: false; note: string }> {
  if (!isLarkConfigured()) {
    return { ok: false, note: 'Lark app credentials are not configured.' }
  }

  try {
    const token = await getLarkTenantAccessToken()
    const headers = { Authorization: `Bearer ${token}` }

    // 1. Fetch all departments under root ("0")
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
          member_count?: number
        }>
      }
    }

    if (!deptRes.ok || deptJson.code !== 0) {
      return {
        ok: false,
        note: `Lark live org sync waiting for permission (code ${deptJson.code}). Enable "contact:contact.base:readonly" in Lark Developer Console & publish a new version to auto-sync directly from Lark.`,
      }
    }

    const rawDepts = deptJson.data?.items ?? []

    // 2. Fetch users in root ("0") + each department
    const deptIdsToQuery = ['0', ...rawDepts.map(d => d.open_department_id)]
    const peopleById = new Map<string, OrgPerson>()
    const usersByDept = new Map<string, string[]>()

    await Promise.all(
      deptIdsToQuery.map(async (deptId) => {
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
              department_ids?: string[]
              avatar?: { avatar_240?: string; avatar_72?: string; avatar_origin?: string }
            }>
          }
        }
        if (!uRes.ok || uJson.code !== 0) return

        const memberIds: string[] = []
        for (const u of uJson.data?.items ?? []) {
          memberIds.push(u.open_id)
          if (!peopleById.has(u.open_id)) {
            const title = (u.job_title || '').trim()
            const email = (u.enterprise_email || u.email || '').trim().toLowerCase()
            const name = (u.name || u.en_name || email.split('@')[0] || 'Team Member').trim()
            const isExec =
              deptId === '0' ||
              /\b(founder|co-founder|ceo|director|cto|coo)\b/i.test(title) ||
              email.startsWith('founder@')
            peopleById.set(u.open_id, {
              id: u.open_id,
              name,
              email,
              title: title || (isExec ? 'Founder / Executive' : 'Team Member'),
              roles: isExec ? ['admin'] : ['employee'],
              avatarUrl: u.avatar?.avatar_240 || u.avatar?.avatar_72 || u.avatar?.avatar_origin || null,
              departmentId: deptId === '0' ? null : deptId,
              departmentName: null,
              managerId: u.leader_user_id || null,
              isDepartmentHead: false,
              isLeadership: isExec,
            })
          }
        }
        usersByDept.set(deptId, memberIds)
      })
    )

    // 3. Build department nodes
    const deptNodeMap = new Map<string, OrgDepartmentNode>()
    for (const d of rawDepts) {
      const memberIds = usersByDept.get(d.open_department_id) ?? []
      let head: OrgPerson | null = null
      const members: OrgPerson[] = []

      for (const uid of memberIds) {
        const p = peopleById.get(uid)
        if (!p) continue
        const personCopy: OrgPerson = {
          ...p,
          departmentId: d.open_department_id,
          departmentName: d.name,
          isDepartmentHead: d.leader_user_id === uid,
        }
        if (d.leader_user_id === uid) {
          head = personCopy
        } else {
          members.push(personCopy)
        }
      }

      if (!head && d.leader_user_id && peopleById.has(d.leader_user_id)) {
        const p = peopleById.get(d.leader_user_id)!
        head = { ...p, departmentId: d.open_department_id, departmentName: d.name, isDepartmentHead: true }
      }

      deptNodeMap.set(d.open_department_id, {
        id: d.open_department_id,
        name: d.name,
        description: null,
        parentId: d.parent_department_id && d.parent_department_id !== '0' ? d.parent_department_id : null,
        head,
        members,
        subDepartments: [],
      })
    }

    // Nest sub-departments
    const topDepartments: OrgDepartmentNode[] = []
    for (const node of deptNodeMap.values()) {
      if (node.parentId && deptNodeMap.has(node.parentId)) {
        deptNodeMap.get(node.parentId)!.subDepartments.push(node)
      } else {
        topDepartments.push(node)
      }
    }

    const rootMemberIds = new Set(usersByDept.get('0') ?? [])
    const assignedToAnyDept = new Set<string>()
    for (const d of deptNodeMap.values()) {
      if (d.head) assignedToAnyDept.add(d.head.id)
      for (const m of d.members) assignedToAnyDept.add(m.id)
    }

    const leaders: OrgPerson[] = []
    const unassigned: OrgPerson[] = []
    for (const p of peopleById.values()) {
      if (p.isLeadership || rootMemberIds.has(p.id)) {
        leaders.push(p)
      } else if (!assignedToAnyDept.has(p.id)) {
        unassigned.push(p)
      }
    }

    return {
      ok: true,
      rootName: 'Zivic Nexus',
      leaders,
      departments: topDepartments,
      unassigned,
      totalPeople: peopleById.size,
    }
  } catch (err: any) {
    return {
      ok: false,
      note: err?.message || 'Lark API unavailable; using HR Portal database.',
    }
  }
}

export async function GET() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const { data: myRoles } = await supabaseAdmin
    .from('user_roles')
    .select('role')
    .eq('user_id', user.id)
  const isAdmin = (myRoles ?? []).some((r: { role: string }) =>
    ['admin', 'director'].includes(r.role)
  )

  // 1. Try live Lark Organization Tree first
  const larkResult = await tryFetchLarkHierarchy()
  if (larkResult.ok && (larkResult.totalPeople > 0 || larkResult.departments.length > 0)) {
    return NextResponse.json({
      source: 'lark',
      rootName: larkResult.rootName,
      isAdmin,
      leaders: larkResult.leaders,
      departments: larkResult.departments,
      unassigned: larkResult.unassigned,
      stats: {
        totalPeople: larkResult.totalPeople,
        totalDepartments: larkResult.departments.length,
        totalLeaders: larkResult.leaders.length,
      },
      larkSyncNote: null,
    })
  }

  // 2. Fallback: Dynamic live tree from HR Portal Supabase 1
  const [deptsRes, profilesRes, rolesRes, approversRes] = await Promise.all([
    supabaseAdmin
      .from('departments')
      .select('id, name, description, head_user_id')
      .order('name'),
    supabaseAdmin
      .from('user_profiles')
      .select('id, email, full_name, display_name, department_id, avatar_url, is_active')
      .eq('is_active', true)
      .order('full_name'),
    supabaseAdmin.from('user_roles').select('user_id, role'),
    supabaseAdmin
      .from('user_approvers')
      .select('user_id, approver_id, priority')
      .order('priority', { ascending: true }),
  ])

  const rolesByUser = new Map<string, string[]>()
  for (const r of rolesRes.data ?? []) {
    const list = rolesByUser.get(r.user_id) ?? []
    list.push(r.role)
    rolesByUser.set(r.user_id, list)
  }

  const managerByUser = new Map<string, string>()
  if (!approversRes.error && approversRes.data) {
    for (const a of approversRes.data) {
      if (!managerByUser.has(a.user_id)) {
        managerByUser.set(a.user_id, a.approver_id)
      }
    }
  }

  const deptNameById = new Map<string, string>()
  const deptHeadIds = new Set<string>()
  for (const d of deptsRes.data ?? []) {
    deptNameById.set(d.id, d.name)
    if (d.head_user_id) deptHeadIds.add(d.head_user_id)
  }

  const peopleById = new Map<string, OrgPerson>()
  for (const p of profilesRes.data ?? []) {
    const roles = rolesByUser.get(p.id) ?? ['employee']
    const isLeadership = roles.includes('admin') || roles.includes('director')
    const displayName =
      (p.display_name || p.full_name || p.email?.split('@')[0] || 'Team Member').trim()
    const roleTitle = roles.includes('admin')
      ? displayName.toLowerCase() === 'founder'
        ? 'Founder & Admin'
        : 'Admin / Leadership'
      : roles.includes('director')
      ? 'Director'
      : roles.includes('manager')
      ? 'Manager / Lead'
      : 'Team Member'

    peopleById.set(p.id, {
      id: p.id,
      name: displayName,
      email: p.email || '',
      title: roleTitle,
      roles,
      avatarUrl: p.avatar_url || null,
      departmentId: p.department_id || null,
      departmentName: p.department_id ? deptNameById.get(p.department_id) ?? null : null,
      managerId: managerByUser.get(p.id) ?? null,
      isDepartmentHead: deptHeadIds.has(p.id),
      isLeadership,
    })
  }

  // Build top-level leadership (Admins / Directors)
  const leaders: OrgPerson[] = []
  const leaderIds = new Set<string>()
  for (const person of peopleById.values()) {
    if (person.isLeadership) {
      leaders.push(person)
      leaderIds.add(person.id)
    }
  }
  // Sort Founder first
  leaders.sort((a, b) => {
    const aFounder = a.name.toLowerCase().includes('founder') || a.email.startsWith('founder@') ? 0 : 1
    const bFounder = b.name.toLowerCase().includes('founder') || b.email.startsWith('founder@') ? 0 : 1
    return aFounder - bFounder || a.name.localeCompare(b.name)
  })

  // Build department branches
  const assignedIds = new Set<string>(leaderIds)
  const departments: OrgDepartmentNode[] = (deptsRes.data ?? []).map((d: any) => {
    let head: OrgPerson | null = null
    if (d.head_user_id && peopleById.has(d.head_user_id)) {
      head = { ...peopleById.get(d.head_user_id)!, isDepartmentHead: true, departmentName: d.name }
      assignedIds.add(head.id)
    }

    const members: OrgPerson[] = []
    for (const person of peopleById.values()) {
      if (person.departmentId === d.id && person.id !== head?.id) {
        // Don't duplicate top-level Founder inside a department unless they're explicitly the head
        if (leaderIds.has(person.id)) continue
        members.push(person)
        assignedIds.add(person.id)
      }
    }

    // If no explicit head_user_id, promote a manager in that department if present
    if (!head) {
      const mgrIdx = members.findIndex(m => m.roles.includes('manager'))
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
  for (const person of peopleById.values()) {
    if (!assignedIds.has(person.id)) {
      unassigned.push(person)
    }
  }

  return NextResponse.json({
    source: 'supabase',
    rootName: 'Zivic Nexus',
    isAdmin,
    leaders,
    departments,
    unassigned,
    stats: {
      totalPeople: peopleById.size,
      totalDepartments: departments.length,
      totalLeaders: leaders.length,
    },
    larkSyncNote: larkResult.ok ? null : larkResult.note,
  })
}
