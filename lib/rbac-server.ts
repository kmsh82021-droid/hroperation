// ============================================================
// Server-side RBAC, Staff Access Store, Department Heads &
// External Contacts persistence (SB1 Auth + Cloudflare D1).
// NEVER import this file in client components.
// ============================================================

import { randomUUID } from 'node:crypto'
import { cache } from 'react'
import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { writeAuditLog } from '@/lib/audit'
import { bustCacheTags, cachedQuery, CACHE_TAGS } from '@/lib/vercel-cache'
import {
  type AccessLevel,
  type GranularPermission,
  type ResolvedAccess,
  type StoredAccessMetadata,
  ACCESS_TIER_DEFINITIONS,
  isFounderEmail,
  mapAccessLevelToDbRoles,
  resolveUserAccess,
  sanitizePermissions,
} from '@/lib/rbac'

function getD1Config() {
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID?.trim()
  const dbId = process.env.CLOUDFLARE_DB_ID?.trim()
  const token = process.env.CLOUDFLARE_API_TOKEN?.trim()
  if (!accountId || !dbId || !token) return null
  return {
    url: `https://api.cloudflare.com/client/v4/accounts/${accountId}/d1/database/${dbId}/query`,
    token,
  }
}

async function d1Query<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[] | null> {
  const cfg = getD1Config()
  if (!cfg) return null

  const res = await fetch(cfg.url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cfg.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ sql, params }),
    cache: 'no-store',
    signal: AbortSignal.timeout(3500),
  })

  const data = (await res.json()) as {
    success?: boolean
    result?: Array<{ results?: T[] }>
    errors?: Array<{ message?: string }>
  }

  if (!res.ok || !data.success) {
    throw new Error(data.errors?.[0]?.message || `Cloudflare D1 error (${res.status})`)
  }
  return data.result?.[0]?.results ?? []
}

let d1TablesReady = false

export async function ensureRbacD1Tables(): Promise<boolean> {
  if (!getD1Config()) return false
  if (d1TablesReady) return true
  try {
    await d1Query(`
      CREATE TABLE IF NOT EXISTS staff_access_control (
        user_id                 TEXT PRIMARY KEY,
        email                   TEXT NOT NULL,
        access_level            TEXT NOT NULL DEFAULT 'employee',
        permissions_json        TEXT NOT NULL DEFAULT '[]',
        scoped_departments_json TEXT NOT NULL DEFAULT '[]',
        is_customized           INTEGER NOT NULL DEFAULT 1,
        updated_by              TEXT,
        updated_by_email        TEXT,
        updated_at              TEXT NOT NULL
      )
    `)
    await d1Query(`CREATE INDEX IF NOT EXISTS idx_staff_access_email ON staff_access_control(email)`)
    try {
      await d1Query(`ALTER TABLE staff_access_control ADD COLUMN employee_id TEXT`)
    } catch {
      // Column already exists
    }

    await d1Query(`
      CREATE TABLE IF NOT EXISTS org_department_heads (
        department_id TEXT PRIMARY KEY,
        head_user_id  TEXT,
        updated_by    TEXT,
        updated_at    TEXT NOT NULL
      )
    `)

    await d1Query(`
      CREATE TABLE IF NOT EXISTS external_contacts (
        id         TEXT PRIMARY KEY,
        added_by   TEXT NOT NULL,
        name       TEXT NOT NULL,
        email      TEXT,
        phone      TEXT,
        company    TEXT,
        job_title  TEXT,
        notes      TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )
    `)
    d1TablesReady = true
    return true
  } catch (err) {
    console.error('[RBAC D1] ensureRbacD1Tables error:', err)
    return false
  }
}

export interface D1StaffAccessRow {
  user_id: string
  email: string
  access_level: string
  permissions_json: string
  scoped_departments_json: string
  is_customized: number
  updated_by: string | null
  updated_by_email: string | null
  updated_at: string
}

function parseD1AccessRow(row: D1StaffAccessRow) {
  let permissions: string[] = []
  let scoped_departments: string[] = []
  try {
    const p = JSON.parse(row.permissions_json || '[]')
    if (Array.isArray(p)) permissions = p
  } catch {
    permissions = []
  }
  try {
    const s = JSON.parse(row.scoped_departments_json || '[]')
    if (Array.isArray(s)) scoped_departments = s
  } catch {
    scoped_departments = []
  }
  return {
    access_level: row.access_level,
    permissions,
    scoped_departments,
    is_customized: Boolean(row.is_customized),
    updated_by: row.updated_by,
    updated_by_email: row.updated_by_email,
    updated_at: row.updated_at,
  }
}

export async function readD1StaffAccess(userId: string, email?: string | null) {
  if (!getD1Config()) return null
  const cleanEmail = email?.trim().toLowerCase() || ''
  return cachedQuery(
    ['d1-staff-access', userId, cleanEmail],
    [CACHE_TAGS.STAFF_RBAC, CACHE_TAGS.USER_RBAC(userId)],
    300,
    async () => {
      try {
        const rows = cleanEmail
          ? await d1Query<D1StaffAccessRow>(
              `SELECT * FROM staff_access_control WHERE user_id = ? OR lower(email) = ? LIMIT 1`,
              [userId, cleanEmail]
            )
          : await d1Query<D1StaffAccessRow>(
              `SELECT * FROM staff_access_control WHERE user_id = ? LIMIT 1`,
              [userId]
            )
        if (rows && rows[0]) return parseD1AccessRow(rows[0])
      } catch (err) {
        const msg = String(err || '')
        if (msg.toLowerCase().includes('no such table')) {
          await ensureRbacD1Tables().catch(() => {})
        } else {
          console.error('[RBAC D1] readD1StaffAccess error:', err)
        }
      }
      return null
    }
  )
}

export async function listD1StaffAccessAll(): Promise<Map<string, ReturnType<typeof parseD1AccessRow>>> {
  const map = new Map<string, ReturnType<typeof parseD1AccessRow>>()
  if (!getD1Config()) return map
  try {
    const rows = await d1Query<D1StaffAccessRow>(`SELECT * FROM staff_access_control LIMIT 1000`)
    for (const row of rows ?? []) {
      const parsed = parseD1AccessRow(row)
      map.set(row.user_id, parsed)
      if (row.email) map.set(`email:${row.email.trim().toLowerCase()}`, parsed)
    }
  } catch (err) {
    const msg = String(err || '')
    if (msg.toLowerCase().includes('no such table')) {
      await ensureRbacD1Tables().catch(() => {})
    } else {
      console.error('[RBAC D1] listD1StaffAccessAll error:', err)
    }
  }
  return map
}

export interface ServerAccessContext {
  userId: string
  email: string
  displayName: string
  fullName: string
  designation: string | null
  departmentId: string | null
  isActive: boolean
  avatarUrl: string | null
  dbRoles: string[]
  access: ResolvedAccess
}

/**
 * Resolves the authenticated session user's full server-side RBAC context.
 * Uses React.cache() for per-request deduplication so parallel/nested RSC calls
 * only execute Auth + SB1 + D1 lookups ONCE per page render.
 */
export const getServerAccessContext = cache(async function getServerAccessContextImpl(): Promise<ServerAccessContext | null> {
  const supabase = await createClient()
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser()

  if (authError || !user) return null

  const [{ profile, roleRows, adminUser }, d1Record] = await Promise.all([
    cachedQuery(
      ['sb1-user-ctx', user.id],
      [CACHE_TAGS.STAFF_RBAC, CACHE_TAGS.USER_RBAC(user.id)],
      180,
      async () => {
        const [{ data: p }, { data: r }, authRes] = await Promise.all([
          supabaseAdmin
            .from('user_profiles')
            .select('id, email, full_name, display_name, gender, department_id, designation, phone, joining_date, is_active')
            .eq('id', user.id)
            .maybeSingle(),
          supabaseAdmin.from('user_roles').select('role').eq('user_id', user.id),
          supabaseAdmin.auth.admin.getUserById(user.id).catch(() => ({ data: { user: null } })),
        ])
        const au = authRes?.data?.user
        return {
          profile: p ?? null,
          roleRows: r ?? [],
          adminUser: au
            ? {
                app_metadata: au.app_metadata ?? {},
                user_metadata: au.user_metadata ?? {},
              }
            : null,
        }
      }
    ),
    readD1StaffAccess(user.id, user.email),
  ])

  const email = (user.email ?? profile?.email ?? '').trim().toLowerCase()
  const dbRoles = (roleRows ?? []).map((r: { role: string }) => String(r.role).toLowerCase())
  const appMetadata = (adminUser?.app_metadata ?? user.app_metadata ?? {}) as StoredAccessMetadata
  const userMetadata = (adminUser?.user_metadata ?? user.user_metadata ?? {}) as Record<string, unknown>

  const access = resolveUserAccess({
    email,
    dbRoles: dbRoles.length > 0 ? dbRoles : ['employee'],
    appMetadata,
    d1Record,
  })

  const fullName =
    profile?.full_name ||
    (typeof userMetadata.full_name === 'string' ? userMetadata.full_name : '') ||
    email.split('@')[0] ||
    'User'
  const displayName = profile?.display_name || fullName
  const avatarUrl = typeof userMetadata.avatar_url === 'string' ? userMetadata.avatar_url : null

  return {
    userId: user.id,
    email,
    displayName,
    fullName,
    designation: (profile as any)?.designation ?? null,
    departmentId: profile?.department_id ?? null,
    isActive: profile?.is_active ?? true,
    avatarUrl,
    dbRoles: dbRoles.length > 0 ? dbRoles : access.dbRoles,
    access,
  }
})

/**
 * Resolves access control for any target userId + email.
 */
export async function resolveTargetUserAccess(
  userId: string,
  email?: string | null
): Promise<{
  access: ResolvedAccess
  appMetadata: StoredAccessMetadata
  userMetadata: Record<string, unknown>
  dbRoles: string[]
}> {
  const [{ data: roleRows }, authAdminRes, d1Record] = await Promise.all([
    supabaseAdmin.from('user_roles').select('role').eq('user_id', userId),
    supabaseAdmin.auth.admin.getUserById(userId).catch(() => ({ data: { user: null } })),
    readD1StaffAccess(userId, email),
  ])

  const adminUser = authAdminRes?.data?.user
  const resolvedEmail = (email || adminUser?.email || '').trim().toLowerCase()
  const dbRoles = (roleRows ?? []).map((r: { role: string }) => String(r.role).toLowerCase())
  const appMetadata = (adminUser?.app_metadata ?? {}) as StoredAccessMetadata
  const userMetadata = (adminUser?.user_metadata ?? {}) as Record<string, unknown>

  const access = resolveUserAccess({
    email: resolvedEmail,
    dbRoles: dbRoles.length > 0 ? dbRoles : ['employee'],
    appMetadata,
    d1Record,
  })

  return { access, appMetadata, userMetadata, dbRoles }
}

/**
 * Batch loads resolved access + avatar URLs for all portal users (for /directory, /api/hierarchy, /admin/users).
 */
export async function listAllStaffAccessMap(): Promise<{
  accessByUserId: Map<string, ResolvedAccess>
  accessByEmail: Map<string, ResolvedAccess>
  avatarByUserId: Map<string, string>
  authUserByEmail: Map<string, { id: string; email: string; avatarUrl: string | null }>
}> {
  const [authListRes, rolesRes, d1Map] = await Promise.all([
    supabaseAdmin.auth.admin.listUsers({ perPage: 1000 }).catch(() => ({ data: { users: [] } })),
    supabaseAdmin.from('user_roles').select('user_id, role'),
    listD1StaffAccessAll(),
  ])

  const rolesByUser = new Map<string, string[]>()
  for (const r of rolesRes.data ?? []) {
    const list = rolesByUser.get(r.user_id) ?? []
    list.push(String(r.role).toLowerCase())
    rolesByUser.set(r.user_id, list)
  }

  const accessByUserId = new Map<string, ResolvedAccess>()
  const accessByEmail = new Map<string, ResolvedAccess>()
  const avatarByUserId = new Map<string, string>()
  const authUserByEmail = new Map<string, { id: string; email: string; avatarUrl: string | null }>()

  for (const u of authListRes.data?.users ?? []) {
    const email = (u.email || '').trim().toLowerCase()
    const dbRoles = rolesByUser.get(u.id) ?? ['employee']
    const d1Rec = d1Map.get(u.id) ?? (email ? d1Map.get(`email:${email}`) : undefined) ?? null
    const resolved = resolveUserAccess({
      email,
      dbRoles,
      appMetadata: u.app_metadata as StoredAccessMetadata,
      d1Record: d1Rec,
    })
    accessByUserId.set(u.id, resolved)
    if (email) accessByEmail.set(email, resolved)
    const av = typeof u.user_metadata?.avatar_url === 'string' ? u.user_metadata.avatar_url : null
    if (av) avatarByUserId.set(u.id, av)
    if (email) authUserByEmail.set(email, { id: u.id, email, avatarUrl: av })
  }

  return { accessByUserId, accessByEmail, avatarByUserId, authUserByEmail }
}

/**
 * Persists a user's canonical access tier, granular permissions, and department scope:
 * 1. Updates sb1.auth.users.app_metadata
 * 2. Mirrors to Cloudflare D1 staff_access_control
 * 3. Syncs sb1.user_roles strictly within the 7 DB-allowed values (never triggers 23514)
 * 4. Writes immutable audit log entry
 */
export async function persistUserAccessControl(params: {
  targetUserId: string
  targetEmail: string
  accessLevel: AccessLevel
  permissions?: GranularPermission[]
  scopedDepartments?: string[]
  isCustomized?: boolean
  actorId: string
  actorEmail: string
  beforeSummary?: Record<string, unknown>
}): Promise<{ ok: true; access: ResolvedAccess } | { ok: false; error: string }> {
  const emailLower = params.targetEmail.trim().toLowerCase()
  const finalLevel: AccessLevel = isFounderEmail(emailLower) ? 'founder' : params.accessLevel
  const tier = ACCESS_TIER_DEFINITIONS[finalLevel]
  const finalPermissions =
    finalLevel === 'founder'
      ? [...tier.defaultPermissions]
      : params.permissions !== undefined
        ? sanitizePermissions(params.permissions)
        : [...tier.defaultPermissions]
  const finalScopedDepts = Array.isArray(params.scopedDepartments)
    ? params.scopedDepartments.filter(Boolean)
    : []
  const dbRoles = mapAccessLevelToDbRoles(finalLevel)
  const nowIso = new Date().toISOString()

  // 1. Update auth.users.app_metadata
  const { data: existingAuth } = await supabaseAdmin.auth.admin.getUserById(params.targetUserId)
  const prevAppMeta = (existingAuth?.user?.app_metadata ?? {}) as Record<string, unknown>

  const newAppMeta: Record<string, unknown> = {
    ...prevAppMeta,
    hr_access_level: finalLevel,
    hr_permissions: finalPermissions,
    hr_scoped_departments: finalScopedDepts,
    hr_access_customized: params.isCustomized ?? true,
    hr_updated_by: params.actorId,
    hr_updated_at: nowIso,
  }

  const { error: metaErr } = await supabaseAdmin.auth.admin.updateUserById(params.targetUserId, {
    app_metadata: newAppMeta,
  })
  if (metaErr) {
    return { ok: false, error: `Failed to persist access metadata: ${metaErr.message}` }
  }

  // 2. Sync sb1.user_roles strictly within the 7 constraint-safe roles (no assigned_by column!)
  await supabaseAdmin.from('user_roles').delete().eq('user_id', params.targetUserId)
  const roleInserts = dbRoles.map(role => ({ user_id: params.targetUserId, role: role as any }))
  const { error: roleErr } = await supabaseAdmin.from('user_roles').insert(roleInserts)
  if (roleErr) {
    return { ok: false, error: `Failed to sync DB user_roles: ${roleErr.message}` }
  }

  // 3. Mirror to Cloudflare D1 staff_access_control
  try {
    const ready = await ensureRbacD1Tables()
    if (ready) {
      await d1Query(
        `INSERT OR REPLACE INTO staff_access_control
          (user_id, email, access_level, permissions_json, scoped_departments_json, is_customized, updated_by, updated_by_email, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          params.targetUserId,
          emailLower,
          finalLevel,
          JSON.stringify(finalPermissions),
          JSON.stringify(finalScopedDepts),
          params.isCustomized === false ? 0 : 1,
          params.actorId,
          params.actorEmail,
          nowIso,
        ]
      )
    }
  } catch (err) {
    console.error('[RBAC D1] Failed to mirror staff_access_control:', err)
  }

  // 4. Write immutable audit log
  await writeAuditLog({
    actorId: params.actorId,
    actorEmail: params.actorEmail,
    action: 'access_updated',
    entityTable: 'staff_access_control',
    entityId: params.targetUserId,
    beforeData: (params.beforeSummary ?? null) as any,
    afterData: {
      email: emailLower,
      access_level: finalLevel,
      permissions: finalPermissions,
      scoped_departments: finalScopedDepts,
      db_roles: dbRoles,
    },
  })

  const resolved = resolveUserAccess({
    email: emailLower,
    dbRoles,
    appMetadata: newAppMeta as StoredAccessMetadata,
  })

  bustCacheTags(CACHE_TAGS.STAFF_RBAC, CACHE_TAGS.USER_RBAC(params.targetUserId))

  return { ok: true, access: resolved }
}

// ── Department Heads in Cloudflare D1 ────────────────────────

export async function getDepartmentHeadMap(): Promise<Map<string, string>> {
  const entries = await cachedQuery<[string, string][]>(
    ['d1-dept-heads'],
    [CACHE_TAGS.ORG_HIERARCHY],
    300,
    async () => {
      const result: [string, string][] = []
      try {
        const ready = await ensureRbacD1Tables()
        if (!ready) return result
        const rows = await d1Query<{ department_id: string; head_user_id: string | null }>(
          `SELECT department_id, head_user_id FROM org_department_heads`
        )
        for (const r of rows ?? []) {
          if (r.department_id && r.head_user_id) {
            result.push([r.department_id, r.head_user_id])
          }
        }
      } catch (err) {
        console.error('[RBAC D1] getDepartmentHeadMap error:', err)
      }
      return result
    }
  )
  return new Map(entries)
}

export async function setDepartmentHeadInD1(
  departmentId: string,
  headUserId: string | null,
  actorId: string
): Promise<{ ok: boolean; error?: string }> {
  try {
    const ready = await ensureRbacD1Tables()
    if (!ready) return { ok: false, error: 'Cloudflare D1 is not configured' }
    if (!headUserId) {
      await d1Query(`DELETE FROM org_department_heads WHERE department_id = ?`, [departmentId])
    } else {
      await d1Query(
        `INSERT OR REPLACE INTO org_department_heads (department_id, head_user_id, updated_by, updated_at)
         VALUES (?, ?, ?, ?)`,
        [departmentId, headUserId, actorId, new Date().toISOString()]
      )
    }
    bustCacheTags(CACHE_TAGS.ORG_HIERARCHY)
    return { ok: true }
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Failed to save department head' }
  }
}

// ── External Contacts in Cloudflare D1 ───────────────────────

export interface ExternalContactRecord {
  id: string
  added_by: string
  name: string
  email: string | null
  phone: string | null
  company: string | null
  job_title: string | null
  notes: string | null
  created_at: string
  updated_at?: string
}

export async function listExternalContactsFromD1(q?: string): Promise<ExternalContactRecord[]> {
  try {
    const ready = await ensureRbacD1Tables()
    if (!ready) return []
    const trimmed = q?.trim().toLowerCase()
    if (trimmed) {
      const like = `%${trimmed}%`
      const rows = await d1Query<ExternalContactRecord>(
        `SELECT * FROM external_contacts
         WHERE lower(name) LIKE ? OR lower(coalesce(email, '')) LIKE ? OR lower(coalesce(company, '')) LIKE ?
         ORDER BY name ASC LIMIT 300`,
        [like, like, like]
      )
      return rows ?? []
    }
    const rows = await d1Query<ExternalContactRecord>(
      `SELECT * FROM external_contacts ORDER BY name ASC LIMIT 300`
    )
    return rows ?? []
  } catch (err) {
    console.error('[RBAC D1] listExternalContactsFromD1 error:', err)
    return []
  }
}

export async function addExternalContactInD1(input: {
  added_by: string
  name: string
  email?: string | null
  phone?: string | null
  company?: string | null
  job_title?: string | null
  notes?: string | null
}): Promise<{ ok: boolean; id?: string; error?: string }> {
  try {
    const ready = await ensureRbacD1Tables()
    if (!ready) return { ok: false, error: 'Cloudflare D1 is not configured' }
    const id = randomUUID()
    const now = new Date().toISOString()
    await d1Query(
      `INSERT INTO external_contacts (id, added_by, name, email, phone, company, job_title, notes, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        input.added_by,
        input.name.trim(),
        input.email?.trim() || null,
        input.phone?.trim() || null,
        input.company?.trim() || null,
        input.job_title?.trim() || null,
        input.notes?.trim() || null,
        now,
        now,
      ]
    )
    return { ok: true, id }
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Failed to save contact' }
  }
}

export async function updateExternalContactInD1(
  id: string,
  actorId: string,
  canEditAny: boolean,
  input: {
    name: string
    email?: string | null
    phone?: string | null
    company?: string | null
    job_title?: string | null
    notes?: string | null
  }
): Promise<{ ok: boolean; error?: string }> {
  try {
    const ready = await ensureRbacD1Tables()
    if (!ready) return { ok: false, error: 'Cloudflare D1 is not configured' }
    const now = new Date().toISOString()
    if (canEditAny) {
      await d1Query(
        `UPDATE external_contacts SET name = ?, email = ?, phone = ?, company = ?, job_title = ?, notes = ?, updated_at = ?
         WHERE id = ?`,
        [
          input.name.trim(),
          input.email?.trim() || null,
          input.phone?.trim() || null,
          input.company?.trim() || null,
          input.job_title?.trim() || null,
          input.notes?.trim() || null,
          now,
          id,
        ]
      )
    } else {
      await d1Query(
        `UPDATE external_contacts SET name = ?, email = ?, phone = ?, company = ?, job_title = ?, notes = ?, updated_at = ?
         WHERE id = ? AND added_by = ?`,
        [
          input.name.trim(),
          input.email?.trim() || null,
          input.phone?.trim() || null,
          input.company?.trim() || null,
          input.job_title?.trim() || null,
          input.notes?.trim() || null,
          now,
          id,
          actorId,
        ]
      )
    }
    return { ok: true }
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Failed to update contact' }
  }
}

export async function deleteExternalContactInD1(
  id: string,
  actorId: string,
  canDeleteAny: boolean
): Promise<{ ok: boolean; error?: string }> {
  try {
    const ready = await ensureRbacD1Tables()
    if (!ready) return { ok: false, error: 'Cloudflare D1 is not configured' }
    if (canDeleteAny) {
      await d1Query(`DELETE FROM external_contacts WHERE id = ?`, [id])
    } else {
      await d1Query(`DELETE FROM external_contacts WHERE id = ? AND added_by = ?`, [id, actorId])
    }
    return { ok: true }
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Failed to delete contact' }
  }
}
