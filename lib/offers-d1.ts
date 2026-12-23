// ============================================================
// Cloudflare D1 Offer & Candidate Acceptance Log Store
// Stores all sent offers and tamper-proof digital acceptances
// in HR Portal's Cloudflare D1 (5 GB free).
// ============================================================

import { randomBytes, randomUUID } from 'node:crypto'
import { computeCandidateEmployeeId, isValidEmployeeId, normalizeDobToDdmmyyyy } from '@/lib/employee-id'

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
  last_working_date?: string | null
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
  candidate_dob?: string | null
  employee_id?: string | null
  acceptance_email_verified_at?: string | null
  basic_pct?: number
  hra_pct?: number
  special_allowance_pct?: number
  probation_period_days?: number
  probation_notice_days?: number
  joining_location?: string | null
  monthly_regularizations?: number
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
    `ALTER TABLE offer_acceptances ADD COLUMN candidate_dob TEXT`,
    `ALTER TABLE offer_acceptances ADD COLUMN employee_id TEXT`,
    `ALTER TABLE offer_acceptances ADD COLUMN acceptance_email_verified_at TEXT`,
    `ALTER TABLE offer_acceptances ADD COLUMN last_working_date TEXT`,
    `ALTER TABLE offer_acceptances ADD COLUMN basic_pct REAL DEFAULT 50`,
    `ALTER TABLE offer_acceptances ADD COLUMN hra_pct REAL DEFAULT 25`,
    `ALTER TABLE offer_acceptances ADD COLUMN special_allowance_pct REAL DEFAULT 25`,
    `ALTER TABLE offer_acceptances ADD COLUMN probation_period_days INTEGER DEFAULT 90`,
    `ALTER TABLE offer_acceptances ADD COLUMN probation_notice_days INTEGER DEFAULT 15`,
    `ALTER TABLE offer_acceptances ADD COLUMN joining_location TEXT`,
    `ALTER TABLE offer_acceptances ADD COLUMN monthly_regularizations INTEGER DEFAULT 2`,
  ]) {
    try {
      await d1Query(colSql)
    } catch {
      // Column already exists
    }
  }
  await d1Query(`
    CREATE TABLE IF NOT EXISTS employee_identities (
      employee_id  TEXT PRIMARY KEY,
      offer_id     TEXT,
      user_id      TEXT,
      email        TEXT NOT NULL,
      dob          TEXT NOT NULL,
      created_at   TEXT NOT NULL
    )
  `)
  await d1Query(`CREATE INDEX IF NOT EXISTS idx_employee_identities_email ON employee_identities(email)`)
  await d1Query(`CREATE INDEX IF NOT EXISTS idx_employee_identities_user ON employee_identities(user_id)`)
  await d1Query(`CREATE INDEX IF NOT EXISTS idx_employee_identities_offer ON employee_identities(offer_id)`)
  await d1Query(`
    CREATE TABLE IF NOT EXISTS career_role_schedules (
      role_id                   TEXT PRIMARY KEY,
      default_joining_date      TEXT,
      default_last_working_date TEXT,
      onboarding_date           TEXT,
      onboarding_time           TEXT,
      onboarding_meet_link      TEXT,
      updated_at                TEXT NOT NULL
    )
  `)
  for (const colSql of [
    `ALTER TABLE career_role_schedules ADD COLUMN default_last_working_date TEXT`,
    `ALTER TABLE career_role_schedules ADD COLUMN basic_pct REAL DEFAULT 50`,
    `ALTER TABLE career_role_schedules ADD COLUMN hra_pct REAL DEFAULT 25`,
    `ALTER TABLE career_role_schedules ADD COLUMN special_allowance_pct REAL DEFAULT 25`,
    `ALTER TABLE career_role_schedules ADD COLUMN exam_interview_date TEXT`,
    `ALTER TABLE career_role_schedules ADD COLUMN exam_interview_method TEXT`,
    `ALTER TABLE career_role_schedules ADD COLUMN exam_syllabus TEXT`,
    `ALTER TABLE career_role_schedules ADD COLUMN r2_exam_date TEXT`,
    `ALTER TABLE career_role_schedules ADD COLUMN r2_exam_time TEXT`,
    `ALTER TABLE career_role_schedules ADD COLUMN r3_interview_date TEXT`,
    `ALTER TABLE career_role_schedules ADD COLUMN r3_interview_time TEXT`,
    `ALTER TABLE career_role_schedules ADD COLUMN r4_hr_date TEXT`,
    `ALTER TABLE career_role_schedules ADD COLUMN r4_hr_time TEXT`,
    `ALTER TABLE career_role_schedules ADD COLUMN r2_meet_link TEXT`,
    `ALTER TABLE career_role_schedules ADD COLUMN r3_meet_link TEXT`,
    `ALTER TABLE career_role_schedules ADD COLUMN r4_meet_link TEXT`,
    `ALTER TABLE career_role_schedules ADD COLUMN requirements TEXT`,
    `ALTER TABLE career_role_schedules ADD COLUMN prerequisites TEXT`,
    `ALTER TABLE career_role_schedules ADD COLUMN probation_period_days INTEGER DEFAULT 90`,
    `ALTER TABLE career_role_schedules ADD COLUMN probation_notice_days INTEGER DEFAULT 15`,
    `ALTER TABLE career_role_schedules ADD COLUMN joining_location TEXT`,
    `ALTER TABLE career_role_schedules ADD COLUMN monthly_regularizations INTEGER DEFAULT 2`,
    `ALTER TABLE career_role_schedules ADD COLUMN workplace_type TEXT`,
    `ALTER TABLE career_role_schedules ADD COLUMN employment_type TEXT`,
    `ALTER TABLE career_role_schedules ADD COLUMN location_city TEXT`,
    `ALTER TABLE career_role_schedules ADD COLUMN location_state TEXT`,
    `ALTER TABLE career_role_schedules ADD COLUMN location_country TEXT`,
    `ALTER TABLE career_role_schedules ADD COLUMN salary_min INTEGER`,
    `ALTER TABLE career_role_schedules ADD COLUMN salary_max INTEGER`,
    `ALTER TABLE career_role_schedules ADD COLUMN salary_currency TEXT DEFAULT 'INR'`,
    `ALTER TABLE career_role_schedules ADD COLUMN flowmingo_project_id TEXT`,
    `ALTER TABLE career_role_schedules ADD COLUMN flowmingo_job_post_id TEXT`,
    `ALTER TABLE career_role_schedules ADD COLUMN flowmingo_apply_url TEXT`,
    `ALTER TABLE career_role_schedules ADD COLUMN flowmingo_sync_status TEXT`,
    `ALTER TABLE career_role_schedules ADD COLUMN flowmingo_sync_error TEXT`,
  ]) {
    try {
      await d1Query(colSql)
    } catch {
      // Column already exists
    }
  }
  await d1Query(`
    CREATE TABLE IF NOT EXISTS nre_registry (
      id             TEXT PRIMARY KEY,
      email          TEXT NOT NULL,
      employee_id    TEXT,
      full_name      TEXT,
      reason         TEXT NOT NULL,
      misconduct_ref TEXT,
      flagged_by     TEXT,
      flagged_at     TEXT NOT NULL
    )
  `)
  await d1Query(`CREATE INDEX IF NOT EXISTS idx_nre_registry_email ON nre_registry(email)`)
  tableReady = true
}

export interface RoleScheduleRecord {
  role_id: string
  default_joining_date: string
  default_last_working_date?: string
  onboarding_date: string
  onboarding_time: string
  onboarding_meet_link: string
  basic_pct?: number
  hra_pct?: number
  special_allowance_pct?: number
  exam_interview_date?: string
  exam_interview_method?: string
  exam_syllabus?: string
  r2_exam_date?: string
  r2_exam_time?: string
  r3_interview_date?: string
  r3_interview_time?: string
  r4_hr_date?: string
  r4_hr_time?: string
  r2_meet_link?: string
  r3_meet_link?: string
  r4_meet_link?: string
  requirements?: string
  prerequisites?: string
  probation_period_days?: number
  probation_notice_days?: number
  joining_location?: string
  monthly_regularizations?: number
  workplace_type?: string
  employment_type?: string
  location_city?: string
  location_state?: string
  location_country?: string
  salary_min?: number | null
  salary_max?: number | null
  salary_currency?: string
  flowmingo_project_id?: string | null
  flowmingo_job_post_id?: string | null
  flowmingo_apply_url?: string | null
  flowmingo_sync_status?: string | null
  flowmingo_sync_error?: string | null
  updated_at: string
}

export async function upsertRoleScheduleInD1(params: {
  roleId: string
  defaultJoiningDate?: string | null
  defaultLastWorkingDate?: string | null
  onboardingDate?: string | null
  onboardingTime?: string | null
  onboardingMeetLink?: string | null
  basicPct?: number | null
  hraPct?: number | null
  specialAllowancePct?: number | null
  examInterviewDate?: string | null
  examInterviewMethod?: string | null
  examSyllabus?: string | null
  r2ExamDate?: string | null
  r2ExamTime?: string | null
  r3InterviewDate?: string | null
  r3InterviewTime?: string | null
  r4HrDate?: string | null
  r4HrTime?: string | null
  r2MeetLink?: string | null
  r3MeetLink?: string | null
  r4MeetLink?: string | null
  requirements?: string | null
  prerequisites?: string | null
  probationPeriodDays?: number | null
  probationNoticeDays?: number | null
  joiningLocation?: string | null
  monthlyRegularizations?: number | null
  workplaceType?: string | null
  employmentType?: string | null
  locationCity?: string | null
  locationState?: string | null
  locationCountry?: string | null
  salaryMin?: number | null
  salaryMax?: number | null
  salaryCurrency?: string | null
  flowmingoProjectId?: string | null
  flowmingoJobPostId?: string | null
  flowmingoApplyUrl?: string | null
  flowmingoSyncStatus?: string | null
  flowmingoSyncError?: string | null
}): Promise<void> {
  await ensureOfferAcceptancesTable()
  const existingRows = await d1Query<RoleScheduleRecord>(
    `SELECT * FROM career_role_schedules WHERE role_id = ? LIMIT 1`,
    [params.roleId]
  )
  const existing = existingRows[0] ?? null
  const basicPct = Math.max(50, Math.min(100, Number(params.basicPct ?? 50)))
  const hraPct = Math.max(0, Math.min(100 - basicPct, Number(params.hraPct ?? 25)))
  const specialAllowancePct = Math.max(0, 100 - basicPct - hraPct)
  const pickNum = (val: number | null | undefined, prev: number | null | undefined) =>
    val === undefined ? (prev ?? null) : val

  await d1Query(
    `INSERT OR REPLACE INTO career_role_schedules
      (role_id, default_joining_date, default_last_working_date, onboarding_date, onboarding_time, onboarding_meet_link,
       basic_pct, hra_pct, special_allowance_pct, exam_interview_date, exam_interview_method, exam_syllabus,
       r2_exam_date, r2_exam_time, r3_interview_date, r3_interview_time, r4_hr_date, r4_hr_time,
       r2_meet_link, r3_meet_link, r4_meet_link,
       requirements, prerequisites,
       probation_period_days, probation_notice_days, joining_location, monthly_regularizations,
       workplace_type, employment_type, location_city, location_state, location_country, salary_min, salary_max, salary_currency,
       flowmingo_project_id, flowmingo_job_post_id, flowmingo_apply_url, flowmingo_sync_status, flowmingo_sync_error, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      params.roleId,
      (params.defaultJoiningDate ?? existing?.default_joining_date ?? '').trim(),
      (params.defaultLastWorkingDate ?? existing?.default_last_working_date ?? '').trim(),
      (params.onboardingDate ?? existing?.onboarding_date ?? '').trim(),
      (params.onboardingTime ?? existing?.onboarding_time ?? '').trim(),
      (params.onboardingMeetLink ?? existing?.onboarding_meet_link ?? '').trim(),
      basicPct,
      hraPct,
      specialAllowancePct,
      (params.examInterviewDate ?? existing?.exam_interview_date ?? '').trim(),
      (params.examInterviewMethod ?? existing?.exam_interview_method ?? '').trim(),
      (params.examSyllabus ?? existing?.exam_syllabus ?? '').trim(),
      (params.r2ExamDate ?? existing?.r2_exam_date ?? '').trim(),
      (params.r2ExamTime ?? existing?.r2_exam_time ?? '').trim(),
      (params.r3InterviewDate ?? existing?.r3_interview_date ?? '').trim(),
      (params.r3InterviewTime ?? existing?.r3_interview_time ?? '').trim(),
      (params.r4HrDate ?? existing?.r4_hr_date ?? '').trim(),
      (params.r4HrTime ?? existing?.r4_hr_time ?? '').trim(),
      (params.r2MeetLink ?? existing?.r2_meet_link ?? '').trim(),
      (params.r3MeetLink ?? existing?.r3_meet_link ?? '').trim(),
      (params.r4MeetLink ?? existing?.r4_meet_link ?? '').trim(),
      (params.requirements ?? existing?.requirements ?? '').trim(),
      (params.prerequisites ?? existing?.prerequisites ?? '').trim(),
      Math.max(0, Number(params.probationPeriodDays ?? existing?.probation_period_days ?? 90)),
      Math.max(0, Number(params.probationNoticeDays ?? existing?.probation_notice_days ?? 15)),
      (params.joiningLocation ?? existing?.joining_location ?? '').trim(),
      Math.max(0, Number(params.monthlyRegularizations ?? existing?.monthly_regularizations ?? 2)),
      (params.workplaceType ?? existing?.workplace_type ?? '').trim(),
      (params.employmentType ?? existing?.employment_type ?? '').trim(),
      (params.locationCity ?? existing?.location_city ?? '').trim(),
      (params.locationState ?? existing?.location_state ?? '').trim(),
      (params.locationCountry ?? existing?.location_country ?? '').trim(),
      pickNum(params.salaryMin, existing?.salary_min),
      pickNum(params.salaryMax, existing?.salary_max),
      (params.salaryCurrency ?? existing?.salary_currency ?? 'INR').trim().toUpperCase(),
      params.flowmingoProjectId !== undefined
        ? params.flowmingoProjectId
        : (existing?.flowmingo_project_id ?? null),
      params.flowmingoJobPostId !== undefined
        ? params.flowmingoJobPostId
        : (existing?.flowmingo_job_post_id ?? null),
      params.flowmingoApplyUrl !== undefined
        ? (params.flowmingoApplyUrl || '').trim() || null
        : (existing?.flowmingo_apply_url ?? null),
      params.flowmingoSyncStatus !== undefined
        ? params.flowmingoSyncStatus
        : (existing?.flowmingo_sync_status ?? null),
      params.flowmingoSyncError !== undefined
        ? params.flowmingoSyncError
        : (existing?.flowmingo_sync_error ?? null),
      new Date().toISOString(),
    ]
  )
}

export async function updateRoleFlowmingoInD1(params: {
  roleId: string
  projectId?: string | null
  jobPostId?: string | null
  applyUrl?: string | null
  syncStatus: string
  syncError?: string | null
}): Promise<void> {
  await ensureOfferAcceptancesTable()
  const existing = await getRoleScheduleFromD1(params.roleId)
  if (!existing) {
    await upsertRoleScheduleInD1({
      roleId: params.roleId,
      flowmingoProjectId: params.projectId ?? null,
      flowmingoJobPostId: params.jobPostId ?? null,
      flowmingoApplyUrl: params.applyUrl ?? null,
      flowmingoSyncStatus: params.syncStatus,
      flowmingoSyncError: params.syncError ?? null,
    })
    return
  }

  await d1Query(
    `UPDATE career_role_schedules
     SET flowmingo_project_id = COALESCE(?, flowmingo_project_id),
         flowmingo_job_post_id = COALESCE(?, flowmingo_job_post_id),
         flowmingo_apply_url = COALESCE(?, flowmingo_apply_url),
         flowmingo_sync_status = ?,
         flowmingo_sync_error = ?,
         updated_at = ?
     WHERE role_id = ?`,
    [
      params.projectId ?? null,
      params.jobPostId ?? null,
      params.applyUrl ?? null,
      params.syncStatus,
      params.syncError ?? null,
      new Date().toISOString(),
      params.roleId,
    ]
  )
}

export interface NreRegistryRecord {
  id: string
  email: string
  employee_id: string | null
  full_name: string | null
  reason: string
  misconduct_ref: string | null
  flagged_by: string | null
  flagged_at: string
}

export async function flagNreInD1(params: {
  email: string
  employeeId?: string | null
  fullName?: string | null
  reason: string
  misconductRef?: string | null
  flaggedBy?: string | null
}): Promise<NreRegistryRecord> {
  await ensureOfferAcceptancesTable()
  const rec: NreRegistryRecord = {
    id: randomUUID(),
    email: params.email.trim().toLowerCase(),
    employee_id: params.employeeId ?? null,
    full_name: params.fullName ?? null,
    reason: params.reason.trim(),
    misconduct_ref: params.misconductRef ?? null,
    flagged_by: params.flaggedBy ?? null,
    flagged_at: new Date().toISOString(),
  }
  await d1Query(
    `INSERT INTO nre_registry (id, email, employee_id, full_name, reason, misconduct_ref, flagged_by, flagged_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [rec.id, rec.email, rec.employee_id, rec.full_name, rec.reason, rec.misconduct_ref, rec.flagged_by, rec.flagged_at]
  )
  return rec
}

export async function checkNreByEmailInD1(email: string): Promise<NreRegistryRecord | null> {
  await ensureOfferAcceptancesTable()
  const rows = await d1Query<NreRegistryRecord>(
    `SELECT * FROM nre_registry WHERE LOWER(email) = ? ORDER BY flagged_at DESC LIMIT 1`,
    [email.trim().toLowerCase()]
  )
  return rows[0] ?? null
}

export async function listNreRegistryFromD1(): Promise<NreRegistryRecord[]> {
  await ensureOfferAcceptancesTable()
  return d1Query<NreRegistryRecord>(`SELECT * FROM nre_registry ORDER BY flagged_at DESC`)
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
      leave_clauses, terms_conditions, joined_date, last_working_date, onboarding_date, onboarding_time, onboarding_meet_link, candidate_dob,
      basic_pct, hra_pct, special_allowance_pct, probation_period_days, probation_notice_days, joining_location, monthly_regularizations,
      status, sent_by_name, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'sent', ?, ?)`,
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
      input.last_working_date ?? null,
      input.onboarding_date ?? null,
      input.onboarding_time ?? null,
      input.onboarding_meet_link ?? null,
      input.candidate_dob ?? null,
      Math.max(50, Math.min(100, Number(input.basic_pct ?? 50))),
      Math.max(0, Number(input.hra_pct ?? 25)),
      Math.max(0, Number(input.special_allowance_pct ?? 25)),
      Math.max(0, Number(input.probation_period_days ?? (input.track === 'Internship' ? 0 : 90))),
      Math.max(0, Number(input.probation_notice_days ?? 15)),
      input.joining_location ?? input.location ?? null,
      Math.max(0, Number(input.monthly_regularizations ?? 2)),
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
  candidateDob?: string | null
  ipAddress: string | null
  userAgent: string | null
}): Promise<OfferAcceptanceRecord | null> {
  await ensureOfferAcceptancesTable()
  const nowIso = new Date().toISOString()
  const normDob = params.candidateDob ? normalizeDobToDdmmyyyy(params.candidateDob) : null
  await d1Query(
    `UPDATE offer_acceptances
     SET status = ?, signed_name = ?, candidate_dob = COALESCE(?, candidate_dob), accepted_at = ?, accepted_ip = ?, user_agent = ?
     WHERE token = ? AND status = 'sent'`,
    [
      params.status,
      params.signedName,
      normDob?.isoDate ?? null,
      nowIso,
      params.ipAddress,
      params.userAgent,
      params.token,
    ]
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
 * Records ONLY non-secret credential & Employee ID metadata (official email, Employee ID, who/when).
 * The password is intentionally never persisted anywhere.
 */
export async function markCredentialsSentInD1(params: {
  offerId: string
  officialEmail: string
  sentBy: string
  employeeId?: string | null
  candidateDob?: string | null
  acceptanceEmailVerified?: boolean
}): Promise<void> {
  await ensureOfferAcceptancesTable()
  const nowIso = new Date().toISOString()
  await d1Query(
    `UPDATE offer_acceptances
     SET official_email = ?,
         credentials_sent_at = ?,
         credentials_sent_by = ?,
         employee_id = COALESCE(?, employee_id),
         candidate_dob = COALESCE(?, candidate_dob),
         acceptance_email_verified_at = CASE
           WHEN ? = 1 AND acceptance_email_verified_at IS NULL THEN ?
           ELSE acceptance_email_verified_at
         END
     WHERE id = ? AND status = 'accepted'`,
    [
      params.officialEmail,
      nowIso,
      params.sentBy,
      params.employeeId ?? null,
      params.candidateDob ?? null,
      params.acceptanceEmailVerified ? 1 : 0,
      nowIso,
      params.offerId,
    ]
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

async function collectAllUsedEmployeeIds(): Promise<Set<string>> {
  await ensureOfferAcceptancesTable()
  const used = new Set<string>()
  const [idRows, offerRows] = await Promise.all([
    d1Query<{ employee_id: string }>(`SELECT employee_id FROM employee_identities`),
    d1Query<{ employee_id: string | null }>(
      `SELECT employee_id FROM offer_acceptances WHERE employee_id IS NOT NULL`
    ),
  ])
  for (const r of idRows) {
    if (r.employee_id) used.add(r.employee_id.trim().toUpperCase())
  }
  for (const r of offerRows) {
    if (r.employee_id) used.add(r.employee_id.trim().toUpperCase())
  }
  try {
    const rbacRows = await d1Query<{ employee_id: string | null }>(
      `SELECT employee_id FROM staff_access_control WHERE employee_id IS NOT NULL`
    )
    for (const r of rbacRows) {
      if (r.employee_id) used.add(r.employee_id.trim().toUpperCase())
    }
  } catch {
    // staff_access_control may not exist yet or lack employee_id column
  }
  return used
}

export async function getEmployeeIdForUserInD1(params: {
  userId?: string | null
  email?: string | null
  offerId?: string | null
}): Promise<string | null> {
  await ensureOfferAcceptancesTable()
  const emailLower = (params.email || '').trim().toLowerCase()
  const clauses: string[] = []
  const bind: unknown[] = []
  if (params.offerId) {
    clauses.push(`offer_id = ?`)
    bind.push(params.offerId)
  }
  if (params.userId) {
    clauses.push(`user_id = ?`)
    bind.push(params.userId)
  }
  if (emailLower) {
    clauses.push(`LOWER(email) = ?`)
    bind.push(emailLower)
  }
  if (clauses.length > 0) {
    const rows = await d1Query<{ employee_id: string }>(
      `SELECT employee_id FROM employee_identities WHERE ${clauses.join(' OR ')} LIMIT 1`,
      bind
    )
    if (rows[0]?.employee_id && isValidEmployeeId(rows[0].employee_id)) {
      return rows[0].employee_id.trim().toUpperCase()
    }
  }

  if (params.offerId) {
    const offerRows = await d1Query<{ employee_id: string | null }>(
      `SELECT employee_id FROM offer_acceptances WHERE id = ? AND employee_id IS NOT NULL LIMIT 1`,
      [params.offerId]
    )
    if (offerRows[0]?.employee_id && isValidEmployeeId(offerRows[0].employee_id)) {
      return offerRows[0].employee_id.trim().toUpperCase()
    }
  }

  if (emailLower) {
    const offerEmailRows = await d1Query<{ employee_id: string | null }>(
      `SELECT employee_id FROM offer_acceptances
       WHERE employee_id IS NOT NULL AND (LOWER(official_email) = ? OR LOWER(candidate_email) = ?)
       LIMIT 1`,
      [emailLower, emailLower]
    )
    if (offerEmailRows[0]?.employee_id && isValidEmployeeId(offerEmailRows[0].employee_id)) {
      return offerEmailRows[0].employee_id.trim().toUpperCase()
    }
  }
  return null
}

export async function listEmployeeIdMapInD1(): Promise<Map<string, string>> {
  await ensureOfferAcceptancesTable()
  const map = new Map<string, string>()
  try {
    const rows = await d1Query<{
      employee_id: string
      user_id: string | null
      email: string | null
    }>(`SELECT employee_id, user_id, email FROM employee_identities`)
    for (const r of rows) {
      if (!r.employee_id) continue
      if (r.user_id) map.set(r.user_id, r.employee_id)
      if (r.email) map.set(r.email.trim().toLowerCase(), r.employee_id)
    }
  } catch {
    // Non-fatal
  }
  try {
    const offerRows = await d1Query<{
      employee_id: string | null
      official_email: string | null
      candidate_email: string | null
    }>(`SELECT employee_id, official_email, candidate_email FROM offer_acceptances WHERE employee_id IS NOT NULL`)
    for (const r of offerRows) {
      if (!r.employee_id) continue
      if (r.official_email && !map.has(r.official_email.trim().toLowerCase())) {
        map.set(r.official_email.trim().toLowerCase(), r.employee_id)
      }
      if (r.candidate_email && !map.has(r.candidate_email.trim().toLowerCase())) {
        map.set(r.candidate_email.trim().toLowerCase(), r.employee_id)
      }
    }
  } catch {
    // Non-fatal
  }
  return map
}

/**
 * Assigns (or returns if already assigned) a globally unique Employee ID in Cloudflare D1:
 * ZN<DDMMYYYY><2 digits><ASCII A-Z>.
 * Enforced unique across all employees via `employee_identities` PRIMARY KEY.
 */
export async function assignUniqueEmployeeIdInD1(params: {
  offerId?: string | null
  userId?: string | null
  email: string
  personalEmail?: string | null
  dob?: string | null
  markAcceptanceVerified?: boolean
}): Promise<{ employeeId: string; isoDob: string | null; reused: boolean }> {
  await ensureOfferAcceptancesTable()
  const cleanEmail = params.email.trim().toLowerCase()
  const personalLower = (params.personalEmail || '').trim().toLowerCase()
  const normDob = params.dob ? normalizeDobToDdmmyyyy(params.dob) : null
  const nowIso = new Date().toISOString()

  // 1. Reuse existing immutable Employee ID if already assigned to this person/offer
  const existing =
    (await getEmployeeIdForUserInD1({
      offerId: params.offerId,
      userId: params.userId,
      email: cleanEmail,
    })) ||
    (personalLower
      ? await getEmployeeIdForUserInD1({
          offerId: params.offerId,
          userId: params.userId,
          email: personalLower,
        })
      : null)

  if (existing) {
    // Backfill linkage fields (email / user_id / offer_id) without altering employee_id
    try {
      await d1Query(
        `INSERT OR IGNORE INTO employee_identities (employee_id, offer_id, user_id, email, dob, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [existing, params.offerId ?? null, params.userId ?? null, cleanEmail, normDob?.isoDate ?? '', nowIso]
      )
      if (params.userId || cleanEmail) {
        await d1Query(
          `UPDATE employee_identities
           SET user_id = COALESCE(?, user_id),
               email = ?,
               offer_id = COALESCE(?, offer_id),
               dob = CASE WHEN dob = '' AND ? != '' THEN ? ELSE dob END
           WHERE employee_id = ?`,
          [
            params.userId ?? null,
            cleanEmail,
            params.offerId ?? null,
            normDob?.isoDate ?? '',
            normDob?.isoDate ?? '',
            existing,
          ]
        )
      }
      if (params.offerId) {
        await d1Query(
          `UPDATE offer_acceptances
           SET employee_id = COALESCE(employee_id, ?),
               candidate_dob = COALESCE(?, candidate_dob),
               acceptance_email_verified_at = CASE
                 WHEN ? = 1 AND acceptance_email_verified_at IS NULL THEN ?
                 ELSE acceptance_email_verified_at
               END
           WHERE id = ?`,
          [
            existing,
            normDob?.isoDate ?? null,
            params.markAcceptanceVerified ? 1 : 0,
            nowIso,
            params.offerId,
          ]
        )
      }
      if (params.userId) {
        try {
          await d1Query(
            `UPDATE staff_access_control SET employee_id = ? WHERE user_id = ? OR LOWER(email) = ?`,
            [existing, params.userId, cleanEmail]
          )
        } catch {
          // Non-fatal if RBAC table does not exist yet
        }
      }
    } catch {
      // Non-fatal backfill error
    }
    return { employeeId: existing, isoDob: normDob?.isoDate ?? null, reused: true }
  }

  if (!normDob) {
    throw new Error('A valid Date of Birth is required to generate a unique Employee ID.')
  }

  // 2. Generate unique ID & atomically insert under PRIMARY KEY constraint
  const baseTs = Date.now()
  let used = await collectAllUsedEmployeeIds()

  for (let attempt = 0; attempt < 2860; attempt++) {
    const candidate = computeCandidateEmployeeId({
      dob: normDob.isoDate,
      timestampMs: baseTs,
      collisionOffset: attempt,
    })
    if (!candidate) break
    if (used.has(candidate.employeeId)) continue

    try {
      await d1Query(
        `INSERT INTO employee_identities (employee_id, offer_id, user_id, email, dob, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [candidate.employeeId, params.offerId ?? null, params.userId ?? null, cleanEmail, normDob.isoDate, nowIso]
      )
      used.add(candidate.employeeId)

      if (params.offerId) {
        await d1Query(
          `UPDATE offer_acceptances
           SET employee_id = ?,
               candidate_dob = COALESCE(?, candidate_dob),
               acceptance_email_verified_at = CASE
                 WHEN ? = 1 AND acceptance_email_verified_at IS NULL THEN ?
                 ELSE acceptance_email_verified_at
               END
           WHERE id = ?`,
          [
            candidate.employeeId,
            normDob.isoDate,
            params.markAcceptanceVerified ? 1 : 0,
            nowIso,
            params.offerId,
          ]
        )
      }

      if (params.userId) {
        try {
          await d1Query(
            `UPDATE staff_access_control SET employee_id = ? WHERE user_id = ? OR LOWER(email) = ?`,
            [candidate.employeeId, params.userId, cleanEmail]
          )
        } catch {
          // Non-fatal if RBAC table not initialized yet
        }
      }

      return { employeeId: candidate.employeeId, isoDob: normDob.isoDate, reused: false }
    } catch (insertErr: any) {
      const msg = String(insertErr?.message || '')
      if (msg.toLowerCase().includes('unique') || msg.toLowerCase().includes('constraint')) {
        // Concurrent collision: reload used set and try next offset
        used = await collectAllUsedEmployeeIds()
        used.add(candidate.employeeId)
        continue
      }
      throw insertErr
    }
  }

  throw new Error('Could not allocate a unique Employee ID after exhausting collision offsets.')
}
