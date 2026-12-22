// ============================================================
// Cloudflare D1 Store for:
// 1. Job Role IT Asset Blueprints (`role_it_assets`)
// 2. Employee Issued Assets & Liability Acknowledgement (`employee_it_assets`)
// 3. Manager Approval of Onboarding Work Address (`onboarding_address_approvals`)
// Stored strictly in Cloudflare D1 — zero new Supabase tables.
// ============================================================

import { randomUUID } from 'node:crypto'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { getDepartmentHeadMap } from '@/lib/rbac-server'
import { isFounderEmail } from '@/lib/rbac'
import { addUtcDays, getWeekdayCode } from '@/lib/absconding-engine'

export const DEFAULT_ASSET_LIABILITY_TERMS =
  'All company IT & physical assets listed above remain the sole property of Zivic Nexus and are the full responsibility of the applicant/employee from the date of issue. Mandatory 100% full-cost recovery applies in case of theft, loss, unauthorized transfer, or damage due to negligence. All assets must be returned in good working condition upon offboarding, resignation, or termination.'

export interface RoleItAssetSpec {
  role_id: string
  asset_title: string | null
  asset_description: string | null
  asset_cost_inr: number
  collection_location: string | null
  collection_date: string | null
  collection_time: string | null
  updated_at: string
}

export interface IssuedAssetItem {
  id: string
  title: string
  description: string
  cost_inr: number
  issued_date: string
  returned?: boolean
  returned_at?: string | null
}

export interface EmployeeItAssetsRecord {
  user_id: string
  asset_count_declared: number // 0 = explicitly 0 assets assigned
  assets: IssuedAssetItem[]
  liability_terms: string
  acknowledged_by_employee: boolean
  acknowledged_at: string | null
  updated_by_user_id: string | null
  updated_by_name: string | null
  updated_at: string
}

export interface OnboardingAddressApproval {
  user_id: string
  work_address: string
  work_lat: number | null
  work_lng: number | null
  status: 'pending' | 'approved' | 'rejected'
  manager_id: string | null
  reviewed_by_user_id: string | null
  reviewed_by_name: string | null
  reviewed_at: string | null
  rejection_reason: string | null
  updated_at: string
}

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

async function d1Query<T = Record<string, unknown>>(
  sql: string,
  params: unknown[] = []
): Promise<T[]> {
  const cfg = getD1Config()
  if (!cfg) return []
  const res = await fetch(cfg.url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cfg.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ sql, params }),
    cache: 'no-store',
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

let tablesReady = false

export async function ensureItAssetsD1Tables(): Promise<boolean> {
  if (!getD1Config()) return false
  if (tablesReady) return true
  await d1Query(`
    CREATE TABLE IF NOT EXISTS role_it_assets (
      role_id TEXT PRIMARY KEY,
      asset_title TEXT,
      asset_description TEXT,
      asset_cost_inr REAL DEFAULT 0,
      collection_location TEXT,
      collection_date TEXT,
      collection_time TEXT,
      updated_at TEXT NOT NULL
    )
  `)
  await d1Query(`ALTER TABLE role_it_assets ADD COLUMN collection_time TEXT`).catch(() => {})
  await d1Query(`
    CREATE TABLE IF NOT EXISTS employee_it_assets (
      user_id TEXT PRIMARY KEY,
      asset_count_declared INTEGER NOT NULL DEFAULT 0,
      assets_json TEXT NOT NULL DEFAULT '[]',
      liability_terms TEXT NOT NULL,
      acknowledged_by_employee INTEGER NOT NULL DEFAULT 0,
      acknowledged_at TEXT,
      updated_by_user_id TEXT,
      updated_by_name TEXT,
      updated_at TEXT NOT NULL
    )
  `)
  await d1Query(`
    CREATE TABLE IF NOT EXISTS onboarding_address_approvals (
      user_id TEXT PRIMARY KEY,
      work_address TEXT,
      work_lat REAL,
      work_lng REAL,
      status TEXT NOT NULL DEFAULT 'pending',
      manager_id TEXT,
      reviewed_by_user_id TEXT,
      reviewed_by_name TEXT,
      reviewed_at TEXT,
      rejection_reason TEXT,
      updated_at TEXT NOT NULL
    )
  `)
  tablesReady = true
  return true
}

/**
 * Computes the middle date between today (offer/selection date) and HR onboarding date
 * so IT asset collection happens strictly BEFORE HR's onboarding session (skipping Sunday).
 */
export function computeAssetCollectionMiddleDate(params: {
  todayIso: string
  onboardingDate?: string | null
  explicitDate?: string | null
}): string {
  const { todayIso, onboardingDate, explicitDate } = params
  if (explicitDate && /^\d{4}-\d{2}-\d{2}$/.test(explicitDate.trim())) {
    return explicitDate.trim()
  }
  if (onboardingDate && /^\d{4}-\d{2}-\d{2}$/.test(onboardingDate.trim()) && onboardingDate > todayIso) {
    const startMs = Date.parse(`${todayIso}T00:00:00Z`)
    const endMs = Date.parse(`${onboardingDate}T00:00:00Z`)
    const diffDays = Math.round((endMs - startMs) / 86400_000)
    if (diffDays <= 1) return todayIso
    let midDate = addUtcDays(todayIso, Math.floor(diffDays / 2))
    if (midDate >= onboardingDate) midDate = addUtcDays(onboardingDate, -1)
    if (getWeekdayCode(midDate) === 'sun') {
      const prev = addUtcDays(midDate, -1)
      midDate = prev >= todayIso ? prev : addUtcDays(midDate, 1)
    }
    return midDate
  }
  let fallback = addUtcDays(todayIso, 1)
  if (getWeekdayCode(fallback) === 'sun') fallback = addUtcDays(fallback, 1)
  return fallback
}

// ── 1. Role IT Asset Blueprints ──────────────────────────────

export async function listRoleItAssetsFromD1(): Promise<Map<string, RoleItAssetSpec>> {
  const map = new Map<string, RoleItAssetSpec>()
  if (!(await ensureItAssetsD1Tables())) return map
  const rows = await d1Query<RoleItAssetSpec>(`SELECT * FROM role_it_assets`)
  for (const r of rows) {
    map.set(r.role_id, {
      ...r,
      asset_cost_inr: Number(r.asset_cost_inr) || 0,
    })
  }
  return map
}

export async function getRoleItAssetFromD1(roleId: string): Promise<RoleItAssetSpec | null> {
  if (!roleId || !(await ensureItAssetsD1Tables())) return null
  const rows = await d1Query<RoleItAssetSpec>(
    `SELECT * FROM role_it_assets WHERE role_id = ? LIMIT 1`,
    [roleId]
  )
  const r = rows[0]
  if (!r) return null
  return { ...r, asset_cost_inr: Number(r.asset_cost_inr) || 0 }
}

export async function upsertRoleItAssetInD1(input: {
  roleId: string
  assetTitle?: string | null
  assetDescription?: string | null
  assetCostInr?: number | null
  collectionLocation?: string | null
  collectionDate?: string | null
  collectionTime?: string | null
}): Promise<void> {
  if (!(await ensureItAssetsD1Tables())) return
  const title = input.assetTitle?.trim() || null
  const desc = input.assetDescription?.trim() || null
  const cost = Number(input.assetCostInr) || 0
  const loc = input.collectionLocation?.trim() || null
  const date = input.collectionDate?.trim() || null
  const time = input.collectionTime?.trim() || null

  if (!title && !desc && !date && !time) {
    await d1Query(`DELETE FROM role_it_assets WHERE role_id = ?`, [input.roleId])
    return
  }

  const now = new Date().toISOString()
  await d1Query(
    `INSERT INTO role_it_assets (role_id, asset_title, asset_description, asset_cost_inr, collection_location, collection_date, collection_time, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(role_id) DO UPDATE SET
       asset_title = excluded.asset_title,
       asset_description = excluded.asset_description,
       asset_cost_inr = excluded.asset_cost_inr,
       collection_location = excluded.collection_location,
       collection_date = excluded.collection_date,
       collection_time = excluded.collection_time,
       updated_at = excluded.updated_at`,
    [input.roleId, title, desc, cost, loc, date, time, now]
  )
}

export async function deleteRoleItAssetInD1(roleId: string): Promise<void> {
  if (!(await ensureItAssetsD1Tables())) return
  await d1Query(`DELETE FROM role_it_assets WHERE role_id = ?`, [roleId])
}

// ── 2. Employee Issued Assets Register ───────────────────────

function parseAssetsRow(row: any): EmployeeItAssetsRecord {
  let assets: IssuedAssetItem[] = []
  try {
    const parsed = JSON.parse(row.assets_json || '[]')
    if (Array.isArray(parsed)) assets = parsed
  } catch {
    assets = []
  }
  return {
    user_id: row.user_id,
    asset_count_declared: Number(row.asset_count_declared) || 0,
    assets,
    liability_terms: row.liability_terms || DEFAULT_ASSET_LIABILITY_TERMS,
    acknowledged_by_employee: Boolean(row.acknowledged_by_employee),
    acknowledged_at: row.acknowledged_at ?? null,
    updated_by_user_id: row.updated_by_user_id ?? null,
    updated_by_name: row.updated_by_name ?? null,
    updated_at: row.updated_at,
  }
}

export async function getEmployeeItAssetsFromD1(
  userId: string
): Promise<EmployeeItAssetsRecord | null> {
  if (!userId || !(await ensureItAssetsD1Tables())) return null
  const rows = await d1Query(`SELECT * FROM employee_it_assets WHERE user_id = ? LIMIT 1`, [userId])
  return rows[0] ? parseAssetsRow(rows[0]) : null
}

export async function listAllEmployeeItAssetsFromD1(): Promise<Map<string, EmployeeItAssetsRecord>> {
  const map = new Map<string, EmployeeItAssetsRecord>()
  if (!(await ensureItAssetsD1Tables())) return map
  const rows = await d1Query(`SELECT * FROM employee_it_assets`)
  for (const r of rows) {
    const parsed = parseAssetsRow(r)
    map.set(parsed.user_id, parsed)
  }
  return map
}

export async function upsertEmployeeItAssetsInD1(input: {
  userId: string
  assets: Array<{
    id?: string
    title: string
    description: string
    cost_inr: number
    issued_date: string
    returned?: boolean
    returned_at?: string | null
  }>
  liabilityTerms?: string | null
  actorId: string
  actorName: string
  resetAcknowledgement?: boolean
}): Promise<EmployeeItAssetsRecord> {
  await ensureItAssetsD1Tables()
  const existing = await getEmployeeItAssetsFromD1(input.userId)
  const cleanAssets: IssuedAssetItem[] = (input.assets || [])
    .filter((a) => a.title && a.title.trim())
    .map((a) => ({
      id: a.id || randomUUID(),
      title: a.title.trim(),
      description: (a.description || '').trim(),
      cost_inr: Math.max(0, Number(a.cost_inr) || 0),
      issued_date: a.issued_date?.trim() || new Date().toISOString().slice(0, 10),
      returned: Boolean(a.returned),
      returned_at: a.returned ? a.returned_at || new Date().toISOString() : null,
    }))

  const terms = input.liabilityTerms?.trim() || existing?.liability_terms || DEFAULT_ASSET_LIABILITY_TERMS
  const acknowledged = input.resetAcknowledgement
    ? 0
    : existing?.acknowledged_by_employee
    ? 1
    : 0
  const acknowledgedAt = input.resetAcknowledgement ? null : existing?.acknowledged_at ?? null
  const now = new Date().toISOString()

  await d1Query(
    `INSERT INTO employee_it_assets (
       user_id, asset_count_declared, assets_json, liability_terms,
       acknowledged_by_employee, acknowledged_at, updated_by_user_id, updated_by_name, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET
       asset_count_declared = excluded.asset_count_declared,
       assets_json = excluded.assets_json,
       liability_terms = excluded.liability_terms,
       acknowledged_by_employee = excluded.acknowledged_by_employee,
       acknowledged_at = excluded.acknowledged_at,
       updated_by_user_id = excluded.updated_by_user_id,
       updated_by_name = excluded.updated_by_name,
       updated_at = excluded.updated_at`,
    [
      input.userId,
      cleanAssets.length,
      JSON.stringify(cleanAssets),
      terms,
      acknowledged,
      acknowledgedAt,
      input.actorId,
      input.actorName,
      now,
    ]
  )

  return {
    user_id: input.userId,
    asset_count_declared: cleanAssets.length,
    assets: cleanAssets,
    liability_terms: terms,
    acknowledged_by_employee: Boolean(acknowledged),
    acknowledged_at: acknowledgedAt,
    updated_by_user_id: input.actorId,
    updated_by_name: input.actorName,
    updated_at: now,
  }
}

export async function acknowledgeEmployeeItAssetsInD1(userId: string): Promise<void> {
  if (!(await ensureItAssetsD1Tables())) return
  const now = new Date().toISOString()
  const existing = await getEmployeeItAssetsFromD1(userId)
  if (!existing) {
    // Explicit 0-asset acknowledgement
    await d1Query(
      `INSERT INTO employee_it_assets (
         user_id, asset_count_declared, assets_json, liability_terms,
         acknowledged_by_employee, acknowledged_at, updated_by_user_id, updated_by_name, updated_at
       ) VALUES (?, 0, '[]', ?, 1, ?, ?, 'Self-Onboarding (0 Assets)', ?)`,
      [userId, DEFAULT_ASSET_LIABILITY_TERMS, now, userId, now]
    )
    return
  }
  await d1Query(
    `UPDATE employee_it_assets
     SET acknowledged_by_employee = 1, acknowledged_at = ?, updated_at = ?
     WHERE user_id = ?`,
    [now, now, userId]
  )
}

// ── 3. Manager Approval of Onboarding Work Address ───────────

export async function getOnboardingAddressApprovalFromD1(
  userId: string
): Promise<OnboardingAddressApproval | null> {
  if (!userId || !(await ensureItAssetsD1Tables())) return null
  const rows = await d1Query<OnboardingAddressApproval>(
    `SELECT * FROM onboarding_address_approvals WHERE user_id = ? LIMIT 1`,
    [userId]
  )
  return rows[0] ?? null
}

export async function listOnboardingAddressApprovalsFromD1(): Promise<
  Map<string, OnboardingAddressApproval>
> {
  const map = new Map<string, OnboardingAddressApproval>()
  if (!(await ensureItAssetsD1Tables())) return map
  const rows = await d1Query<OnboardingAddressApproval>(
    `SELECT * FROM onboarding_address_approvals`
  )
  for (const r of rows) map.set(r.user_id, r)
  return map
}

export async function upsertPendingAddressApprovalInD1(input: {
  userId: string
  workAddress: string
  workLat: number
  workLng: number
  managerId: string | null
  autoApproved?: boolean
  reviewerName?: string | null
}): Promise<void> {
  if (!(await ensureItAssetsD1Tables())) return
  const now = new Date().toISOString()
  const status = input.autoApproved ? 'approved' : 'pending'
  await d1Query(
    `INSERT INTO onboarding_address_approvals (
       user_id, work_address, work_lat, work_lng, status, manager_id,
       reviewed_by_user_id, reviewed_by_name, reviewed_at, rejection_reason, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)
     ON CONFLICT(user_id) DO UPDATE SET
       work_address = excluded.work_address,
       work_lat = excluded.work_lat,
       work_lng = excluded.work_lng,
       status = excluded.status,
       manager_id = excluded.manager_id,
       reviewed_by_user_id = excluded.reviewed_by_user_id,
       reviewed_by_name = excluded.reviewed_by_name,
       reviewed_at = excluded.reviewed_at,
       rejection_reason = NULL,
       updated_at = excluded.updated_at`,
    [
      input.userId,
      input.workAddress,
      input.workLat,
      input.workLng,
      status,
      input.managerId,
      input.autoApproved ? input.userId : null,
      input.autoApproved ? input.reviewerName || 'Auto-Approved' : null,
      input.autoApproved ? now : null,
      now,
    ]
  )
}

export async function reviewOnboardingAddressInD1(input: {
  userId: string
  decision: 'approved' | 'rejected'
  reviewerId: string
  reviewerName: string
  rejectionReason?: string | null
}): Promise<void> {
  if (!(await ensureItAssetsD1Tables())) return
  const now = new Date().toISOString()
  await d1Query(
    `UPDATE onboarding_address_approvals
     SET status = ?, reviewed_by_user_id = ?, reviewed_by_name = ?, reviewed_at = ?, rejection_reason = ?, updated_at = ?
     WHERE user_id = ?`,
    [
      input.decision,
      input.reviewerId,
      input.reviewerName,
      now,
      input.decision === 'rejected' ? input.rejectionReason?.trim() || 'Address rejected by manager' : null,
      now,
      input.userId,
    ]
  )
}

// ── 4. Resolve Head of "Information Technology" Department ───

export async function resolveItDepartmentHead(): Promise<{
  id: string
  name: string
  email: string
  isFallback: boolean
} | null> {
  const [{ data: depts }, { data: profiles }, deptHeadMap] = await Promise.all([
    supabaseAdmin.from('departments').select('id, name'),
    supabaseAdmin
      .from('user_profiles')
      .select('id, email, full_name, display_name, department_id, is_active')
      .eq('is_active', true),
    getDepartmentHeadMap().catch(() => new Map<string, string>()),
  ])

  const activeProfiles = (profiles ?? []) as Array<{
    id: string
    email: string
    full_name: string
    display_name: string | null
    department_id: string | null
    is_active: boolean
  }>
  const profileById = new Map(activeProfiles.map((p) => [p.id, p]))

  const itDept = ((depts ?? []) as Array<{ id: string; name: string }>).find((d) =>
    /information\s*technology|^it(\s+department)?$/i.test(d.name.trim())
  )

  if (itDept) {
    const headId = deptHeadMap.get(itDept.id)
    const headProfile = headId ? profileById.get(headId) : null
    if (headProfile) {
      return {
        id: headProfile.id,
        name: headProfile.display_name || headProfile.full_name || headProfile.email,
        email: headProfile.email,
        isFallback: false,
      }
    }
    const anyItMember = activeProfiles.find((p) => p.department_id === itDept.id)
    if (anyItMember) {
      return {
        id: anyItMember.id,
        name: anyItMember.display_name || anyItMember.full_name || anyItMember.email,
        email: anyItMember.email,
        isFallback: true,
      }
    }
  }

  const founder = activeProfiles.find((p) => isFounderEmail(p.email))
  if (founder) {
    return {
      id: founder.id,
      name: founder.display_name || founder.full_name || founder.email,
      email: founder.email,
      isFallback: true,
    }
  }
  return null
}
