// ============================================================
// Cloudflare D1 Offer & Candidate Acceptance Log Store
// Stores all sent offers and tamper-proof digital acceptances
// in HR Portal's Cloudflare D1 (5 GB free).
// ============================================================

import { randomBytes, randomUUID } from 'node:crypto'

export interface OfferAcceptanceRecord {
  id: string
  token: string
  offer_ref: string | null
  expires_at: string | null
  lark_record_id: string | null
  candidate_name: string
  candidate_email: string
  candidate_phone: string | null
  career_role_id: string | null
  role_title: string
  track: string
  department: string
  location: string
  duration: string
  compensation_label: string
  monthly_salary: number
  daily_target_hours: number
  working_days_per_month: number
  work_timings: string
  notice_period_days: number
  casual_leaves: number
  holiday_leaves: number
  medical_leaves: number
  leave_clauses: string
  terms_conditions: string
  joined_date: string
  onboarding_date?: string | null
  onboarding_time?: string | null
  onboarding_meet_link?: string | null
  status: 'sent' | 'accepted' | 'declined'
  signed_name: string | null
  accepted_at: string | null
  accepted_ip: string | null
  user_agent: string | null
  sent_by_name: string | null
  official_email?: string | null
  credentials_sent_at?: string | null
  credentials_sent_by?: string | null
  created_at: string
}

function getD1Config() {
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID?.trim()
  const dbId = process.env.CLOUDFLARE_DB_ID?.trim()
  const token = process.env.CLOUDFLARE_API_TOKEN?.trim()
  if (!accountId || !dbId || !token) {
    throw new Error('Cloudflare D1 credentials (CLOUDFLARE_ACCOUNT_ID / CLOUDFLARE_DB_ID / CLOUDFLARE_API_TOKEN) are not configured.')
  }
  return {
    url: `https://api.cloudflare.com/client/v4/accounts/${accountId}/d1/database/${dbId}/query`,
    token,
  }
}

async function d1Query<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
  const cfg = getD1Config()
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

let tableReady = false

export async function ensureOfferAcceptancesTable(): Promise<void> {
  if (tableReady) return
  await d1Query(`
    CREATE TABLE IF NOT EXISTS offer_acceptances (
      id                     TEXT PRIMARY KEY,
      token                  TEXT UNIQUE NOT NULL,
      offer_ref              TEXT,
      expires_at             TEXT,
      lark_record_id         TEXT,
      candidate_name         TEXT NOT NULL,
      candidate_email        TEXT NOT NULL,
      candidate_phone        TEXT,
      career_role_id         TEXT,
      role_title             TEXT NOT NULL,
      track                  TEXT NOT NULL DEFAULT 'Internship',
      department             TEXT NOT NULL DEFAULT 'Operations',
      location               TEXT NOT NULL DEFAULT 'Lucknow',
      duration               TEXT NOT NULL DEFAULT '',
      compensation_label     TEXT NOT NULL DEFAULT '',
      monthly_salary         REAL NOT NULL DEFAULT 0,
      daily_target_hours     REAL NOT NULL DEFAULT 9,
      working_days_per_month INTEGER NOT NULL DEFAULT 26,
      work_timings           TEXT NOT NULL DEFAULT '',
      notice_period_days     INTEGER NOT NULL DEFAULT 15,
      casual_leaves          REAL NOT NULL DEFAULT 0,
      holiday_leaves         REAL NOT NULL DEFAULT 0,
      medical_leaves         REAL NOT NULL DEFAULT 0,
      leave_clauses          TEXT NOT NULL DEFAULT '',
      terms_conditions       TEXT NOT NULL DEFAULT '',
      joined_date            TEXT NOT NULL DEFAULT '',
      status                 TEXT NOT NULL DEFAULT 'sent',
      signed_name            TEXT,
      accepted_at            TEXT,
      accepted_ip            TEXT,
      user_agent             TEXT,
      sent_by_name           TEXT,
      created_at             TEXT NOT NULL
    )
  `)
  await d1Query(`CREATE INDEX IF NOT EXISTS idx_offer_acceptances_email ON offer_acceptances(candidate_email)`)
  await d1Query(`CREATE INDEX IF NOT EXISTS idx_offer_acceptances_token ON offer_acceptances(token)`)
  // Safely add new columns if table already existed prior to this upgrade
  for (const colSql of [
    `ALTER TABLE offer_acceptances ADD COLUMN offer_ref TEXT`,
    `ALTER TABLE offer_acceptances ADD COLUMN expires_at TEXT`,
    `ALTER TABLE offer_acceptances ADD COLUMN official_email TEXT`,
    `ALTER TABLE offer_acceptances ADD COLUMN credentials_sent_at TEXT`,
    `ALTER TABLE offer_acceptances ADD COLUMN credentials_sent_by TEXT`,
    `ALTER TABLE offer_acceptances ADD COLUMN onboarding_date TEXT`,
    `ALTER TABLE offer_acceptances ADD COLUMN onboarding_time TEXT`,
    `ALTER TABLE offer_acceptances ADD COLUMN onboarding_meet_link TEXT`,
  ]) {
    try {
      await d1Query(colSql)
    } catch {
      // Column already exists
    }
  }
  await d1Query(`
    CREATE TABLE IF NOT EXISTS career_role_schedules (
      role_id              TEXT PRIMARY KEY,
      default_joining_date TEXT,
      onboarding_date      TEXT,
      onboarding_time      TEXT,
      onboarding_meet_link TEXT,
      updated_at           TEXT NOT NULL
    )
  `)
  tableReady = true
}

export interface RoleScheduleRecord {
  role_id: string
  default_joining_date: string
  onboarding_date: string
  onboarding_time: string
  onboarding_meet_link: string
  updated_at: string
}

export async function upsertRoleScheduleInD1(params: {
  roleId: string
  defaultJoiningDate?: string | null
  onboardingDate?: string | null
  onboardingTime?: string | null
  onboardingMeetLink?: string | null
}): Promise<void> {
  await ensureOfferAcceptancesTable()
  await d1Query(
    `INSERT OR REPLACE INTO career_role_schedules
      (role_id, default_joining_date, onboarding_date, onboarding_time, onboarding_meet_link, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [
      params.roleId,
      (params.defaultJoiningDate || '').trim(),
      (params.onboardingDate || '').trim(),
      (params.onboardingTime || '').trim(),
      (params.onboardingMeetLink || '').trim(),
      new Date().toISOString(),
    ]
  )
}

export async function getRoleScheduleFromD1(roleId: string): Promise<RoleScheduleRecord | null> {
  await ensureOfferAcceptancesTable()
  const rows = await d1Query<RoleScheduleRecord>(
    `SELECT * FROM career_role_schedules WHERE role_id = ? LIMIT 1`,
    [roleId]
  )
  return rows[0] ?? null
}

export async function listRoleSchedulesFromD1(): Promise<Map<string, RoleScheduleRecord>> {
  await ensureOfferAcceptancesTable()
  const rows = await d1Query<RoleScheduleRecord>(`SELECT * FROM career_role_schedules`)
  const map = new Map<string, RoleScheduleRecord>()
  for (const r of rows) {
    if (r.role_id) map.set(r.role_id, r)
  }
  return map
}

export async function deleteRoleScheduleInD1(roleId: string): Promise<void> {
  await ensureOfferAcceptancesTable()
  await d1Query(`DELETE FROM career_role_schedules WHERE role_id = ?`, [roleId])
}

export async function createOfferInD1(
  input: Omit<
    OfferAcceptanceRecord,
    'id' | 'token' | 'offer_ref' | 'expires_at' | 'status' | 'signed_name' | 'accepted_at' | 'accepted_ip' | 'user_agent' | 'created_at'
  > & { valid_days?: number }
): Promise<OfferAcceptanceRecord> {
  await ensureOfferAcceptancesTable()
  const id = randomUUID()
  const token = randomBytes(24).toString('hex')
  const now = new Date()
  const createdAt = now.toISOString()
  const validDays = Math.max(1, Number(input.valid_days ?? 10))
  const expiresAt = new Date(now.getTime() + validDays * 24 * 60 * 60 * 1000).toISOString()
  const yyyy = now.getUTCFullYear()
  const mm = String(now.getUTCMonth() + 1).padStart(2, '0')
  const dd = String(now.getUTCDate()).padStart(2, '0')
  const offerRef = `ZN/OFFER/${yyyy}${mm}${dd}/${id.replace(/-/g, '').slice(0, 6).toUpperCase()}`

  await d1Query(
    `INSERT INTO offer_acceptances (
      id, token, offer_ref, expires_at, lark_record_id, candidate_name, candidate_email, candidate_phone,
      career_role_id, role_title, track, department, location, duration,
      compensation_label, monthly_salary, daily_target_hours, working_days_per_month,
      work_timings, notice_period_days, casual_leaves, holiday_leaves, medical_leaves,
      leave_clauses, terms_conditions, joined_date, onboarding_date, onboarding_time, onboarding_meet_link, status, sent_by_name, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'sent', ?, ?)`,
    [
      id,
      token,
      offerRef,
      expiresAt,
      input.lark_record_id,
      input.candidate_name,
      input.candidate_email.trim().toLowerCase(),
      input.candidate_phone,
      input.career_role_id,
      input.role_title,
      input.track,
      input.department,
      input.location,
      input.duration,
      input.compensation_label,
      input.monthly_salary,
      input.daily_target_hours,
      input.working_days_per_month,
      input.work_timings,
      input.notice_period_days,
      input.casual_leaves,
      input.holiday_leaves,
      input.medical_leaves,
      input.leave_clauses,
      input.terms_conditions,
      input.joined_date,
      input.onboarding_date ?? null,
      input.onboarding_time ?? null,
      input.onboarding_meet_link ?? null,
      input.sent_by_name,
      createdAt,
    ]
  )

  return {
    ...input,
    id,
    token,
    offer_ref: offerRef,
    expires_at: expiresAt,
    candidate_email: input.candidate_email.trim().toLowerCase(),
    status: 'sent',
    signed_name: null,
    accepted_at: null,
    accepted_ip: null,
    user_agent: null,
    created_at: createdAt,
  }
}

export async function getOfferByToken(token: string): Promise<OfferAcceptanceRecord | null> {
  await ensureOfferAcceptancesTable()
  const rows = await d1Query<OfferAcceptanceRecord>(
    `SELECT * FROM offer_acceptances WHERE token = ? LIMIT 1`,
    [token]
  )
  return rows[0] ?? null
}

export async function listOffersFromD1(): Promise<OfferAcceptanceRecord[]> {
  await ensureOfferAcceptancesTable()
  return d1Query<OfferAcceptanceRecord>(
    `SELECT * FROM offer_acceptances ORDER BY created_at DESC LIMIT 200`
  )
}

export async function recordOfferDecisionInD1(params: {
  token: string
  status: 'accepted' | 'declined'
  signedName: string
  ipAddress: string | null
  userAgent: string | null
}): Promise<OfferAcceptanceRecord | null> {
  await ensureOfferAcceptancesTable()
  const nowIso = new Date().toISOString()
  await d1Query(
    `UPDATE offer_acceptances
     SET status = ?, signed_name = ?, accepted_at = ?, accepted_ip = ?, user_agent = ?
     WHERE token = ? AND status = 'sent'`,
    [params.status, params.signedName, nowIso, params.ipAddress, params.userAgent, params.token]
  )
  return getOfferByToken(params.token)
}

/**
 * Accepted offers (last N days) whose official @team.zivicnexus.com credentials
 * have NOT been delivered yet — drives the "create official ID" notification.
 */
export async function listPendingOfficialAccounts(days = 30): Promise<OfferAcceptanceRecord[]> {
  await ensureOfferAcceptancesTable()
  const cutoff = new Date(Date.now() - Math.max(1, days) * 24 * 60 * 60 * 1000).toISOString()
  return d1Query<OfferAcceptanceRecord>(
    `SELECT * FROM offer_acceptances
     WHERE status = 'accepted' AND credentials_sent_at IS NULL AND accepted_at >= ?
     ORDER BY accepted_at DESC LIMIT 50`,
    [cutoff]
  )
}

/**
 * Records ONLY that credentials were sent (official email + who/when).
 * The password is intentionally never persisted anywhere.
 */
export async function markCredentialsSentInD1(params: {
  offerId: string
  officialEmail: string
  sentBy: string
}): Promise<void> {
  await ensureOfferAcceptancesTable()
  await d1Query(
    `UPDATE offer_acceptances
     SET official_email = ?, credentials_sent_at = ?, credentials_sent_by = ?
     WHERE id = ? AND status = 'accepted'`,
    [params.officialEmail, new Date().toISOString(), params.sentBy, params.offerId]
  )
}

export async function getOfferById(id: string): Promise<OfferAcceptanceRecord | null> {
  await ensureOfferAcceptancesTable()
  const rows = await d1Query<OfferAcceptanceRecord>(
    `SELECT * FROM offer_acceptances WHERE id = ? LIMIT 1`,
    [id]
  )
  return rows[0] ?? null
}
