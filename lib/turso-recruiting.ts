// ============================================================
// Shared Turso Pre-Hire Recruiting Store
// Keeps ALL applicants, Flowmingo links, CV scores, and Round 1/2
// assessment records strictly inside Turso so Core HR DBs
// (Cloudflare D1, Supabase, MongoDB) ONLY receive selected hires.
// ============================================================

import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'

const FLOWMINGO_BASE = 'https://apis.flowmingo.ai/company/integration'
const ACCESS_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

export interface TursoCandidateRecord {
  id: string
  name: string
  email: string
  phone: string | null
  role_id: string | null
  role_title: string | null
  flowmingo_project_id: string | null
  flowmingo_apply_url: string | null
  cv_link: string | null
  cv_score: number | null
  resume_evaluation: string
  interview_progress: string
  offer_status: string
  hiring_status: string
  promoted_offer_id: string | null
  exam_invite_sent_at: string | null
  source: string
  access_code: string
  mcq_status: string
  mcq_started_at: string | null
  mcq_submitted_at: string | null
  megaexam_score: number | null
  megaexam_total: number | null
  tab_switches: number
  flowmingo_invite_id: string | null
  flowmingo_candidate_id: string | null
  flowmingo_submission_id: string | null
  flowmingo_status: string
  flowmingo_error: string | null
  flowmingo_score: number | null
  r1_status: string
  r1_score: number | null
  r2_status: string
  r2_score: number | null
  r3_status: string
  r3_score: number | null
  final_score: number | null
  created_at: string
  updated_at: string
}

export interface TursoHiringRoleRecord {
  role_id: string
  title: string
  track: string
  department: string
  status: string
  flowmingo_project_id: string | null
  flowmingo_job_post_id: string | null
  flowmingo_apply_url: string | null
  megaexam_id: string | null
  flowmingo_test_id: string | null
  r1_test_id: string | null
  r2_test_id: string | null
  r3_test_id: string | null
  updated_at: string
}

interface SqlStmt {
  sql: string
  args?: Array<string | number | null>
}

export function isTursoRecruitingConfigured(): boolean {
  const url = (process.env.TURSO_DATABASE_URL || '').trim()
  const token = (process.env.TURSO_AUTH_TOKEN || '').trim()
  return Boolean(token) && (url.startsWith('libsql://') || url.startsWith('https://'))
}

function getTursoHttpUrl(): string {
  const raw = (process.env.TURSO_DATABASE_URL || '').trim()
  if (!raw) throw new Error('TURSO_DATABASE_URL is not configured.')
  const clean = raw.replace(/^libsql:\/\//, 'https://').replace(/\/+$/, '')
  return `${clean}/v2/pipeline`
}

function toHranaArg(v: string | number | null) {
  if (v === null || v === undefined) return { type: 'null' }
  if (typeof v === 'number') {
    return Number.isInteger(v)
      ? { type: 'integer', value: String(v) }
      : { type: 'float', value: v }
  }
  return { type: 'text', value: String(v) }
}

function fromHranaCell(cell: { type?: string; value?: unknown } | undefined): unknown {
  if (!cell || cell.type === 'null') return null
  if (cell.type === 'integer' || cell.type === 'float') return Number(cell.value)
  return cell.value ?? null
}

async function runTursoPipeline(stmts: SqlStmt[]): Promise<Array<Array<Record<string, unknown>>>> {
  if (stmts.length === 0) return []
  const token = (process.env.TURSO_AUTH_TOKEN || '').trim()
  if (!token) throw new Error('TURSO_AUTH_TOKEN is not configured.')

  const res = await fetch(getTursoHttpUrl(), {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      requests: [
        ...stmts.map((s) => ({
          type: 'execute',
          stmt: {
            sql: s.sql,
            args: (s.args || []).map(toHranaArg),
          },
        })),
        { type: 'close' },
      ],
    }),
    cache: 'no-store',
  })

  if (!res.ok) {
    const errText = await res.text().catch(() => '')
    throw new Error(`Turso HTTP error (${res.status}): ${errText.slice(0, 200)}`)
  }

  const data = (await res.json()) as {
    results?: Array<{
      type?: string
      error?: { message?: string }
      response?: {
        result?: {
          cols?: Array<{ name: string }>
          rows?: Array<Array<{ type?: string; value?: unknown }>>
        }
      }
    }>
  }

  const out: Array<Array<Record<string, unknown>>> = []
  for (let i = 0; i < stmts.length; i++) {
    const r = data.results?.[i]
    if (r?.type === 'error' || r?.error) {
      throw new Error(r.error?.message || 'Turso query error')
    }
    const cols = r?.response?.result?.cols || []
    const rows = r?.response?.result?.rows || []
    out.push(
      rows.map((cells) => {
        const obj: Record<string, unknown> = {}
        for (let c = 0; c < cols.length; c++) {
          obj[cols[c].name] = fromHranaCell(cells[c])
        }
        return obj
      })
    )
  }
  return out
}

const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS candidates (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    access_code TEXT NOT NULL,
    mcq_status TEXT NOT NULL DEFAULT 'not_started',
    mcq_started_at TEXT,
    mcq_submitted_at TEXT,
    megaexam_score REAL,
    megaexam_total REAL,
    tab_switches INTEGER NOT NULL DEFAULT 0,
    flowmingo_invite_id TEXT,
    flowmingo_candidate_id TEXT,
    flowmingo_submission_id TEXT,
    flowmingo_status TEXT NOT NULL DEFAULT 'pending',
    flowmingo_error TEXT,
    flowmingo_score REAL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_candidates_flowmingo_cid ON candidates(flowmingo_candidate_id)`,
  `CREATE INDEX IF NOT EXISTS idx_candidates_status ON candidates(mcq_status, flowmingo_status)`,
  `CREATE TABLE IF NOT EXISTS hiring_roles_sync (
    role_id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    track TEXT NOT NULL DEFAULT 'Internship',
    department TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'Recruiting',
    flowmingo_project_id TEXT,
    flowmingo_job_post_id TEXT,
    flowmingo_apply_url TEXT,
    megaexam_id TEXT,
    flowmingo_test_id TEXT,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS deleted_candidates (
    key TEXT PRIMARY KEY,
    reason TEXT NOT NULL DEFAULT 'deleted',
    deleted_at TEXT NOT NULL
  )`,
]

const CANDIDATE_MIGRATIONS = [
  `ALTER TABLE candidates ADD COLUMN phone TEXT`,
  `ALTER TABLE candidates ADD COLUMN role_id TEXT`,
  `ALTER TABLE candidates ADD COLUMN role_title TEXT`,
  `ALTER TABLE candidates ADD COLUMN flowmingo_project_id TEXT`,
  `ALTER TABLE candidates ADD COLUMN flowmingo_apply_url TEXT`,
  `ALTER TABLE candidates ADD COLUMN cv_link TEXT`,
  `ALTER TABLE candidates ADD COLUMN cv_score REAL`,
  `ALTER TABLE candidates ADD COLUMN resume_evaluation TEXT NOT NULL DEFAULT 'To be evaluated'`,
  `ALTER TABLE candidates ADD COLUMN interview_progress TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE candidates ADD COLUMN offer_status TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE candidates ADD COLUMN hiring_status TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE candidates ADD COLUMN promoted_offer_id TEXT`,
  `ALTER TABLE candidates ADD COLUMN exam_invite_sent_at TEXT`,
  `ALTER TABLE candidates ADD COLUMN source TEXT NOT NULL DEFAULT 'flowmingo'`,
  `ALTER TABLE candidates ADD COLUMN r1_status TEXT NOT NULL DEFAULT 'pending'`,
  `ALTER TABLE candidates ADD COLUMN r1_score REAL`,
  `ALTER TABLE candidates ADD COLUMN r2_status TEXT NOT NULL DEFAULT 'pending'`,
  `ALTER TABLE candidates ADD COLUMN r2_score REAL`,
  `ALTER TABLE candidates ADD COLUMN r3_status TEXT NOT NULL DEFAULT 'pending'`,
  `ALTER TABLE candidates ADD COLUMN r3_score REAL`,
  `ALTER TABLE candidates ADD COLUMN final_score REAL`,
  `ALTER TABLE hiring_roles_sync ADD COLUMN r1_test_id TEXT`,
  `ALTER TABLE hiring_roles_sync ADD COLUMN r2_test_id TEXT`,
  `ALTER TABLE hiring_roles_sync ADD COLUMN r3_test_id TEXT`,
  `ALTER TABLE hiring_roles_sync ADD COLUMN location TEXT`,
  `ALTER TABLE hiring_roles_sync ADD COLUMN duration TEXT`,
  `ALTER TABLE hiring_roles_sync ADD COLUMN compensation TEXT`,
  `ALTER TABLE hiring_roles_sync ADD COLUMN work_timings TEXT`,
  `ALTER TABLE hiring_roles_sync ADD COLUMN highlights TEXT`,
  `ALTER TABLE hiring_roles_sync ADD COLUMN terms_conditions TEXT`,
  `ALTER TABLE hiring_roles_sync ADD COLUMN notice_period_days INTEGER`,
  `ALTER TABLE hiring_roles_sync ADD COLUMN monthly_salary REAL`,
  `ALTER TABLE hiring_roles_sync ADD COLUMN casual_leaves REAL`,
  `ALTER TABLE hiring_roles_sync ADD COLUMN holiday_leaves REAL`,
  `ALTER TABLE hiring_roles_sync ADD COLUMN medical_leaves REAL`,
  `ALTER TABLE hiring_roles_sync ADD COLUMN leaves_total REAL`,
  `ALTER TABLE hiring_roles_sync ADD COLUMN leave_clauses TEXT`,
  `ALTER TABLE hiring_roles_sync ADD COLUMN workplace_type TEXT`,
  `ALTER TABLE hiring_roles_sync ADD COLUMN location_city TEXT`,
  `ALTER TABLE hiring_roles_sync ADD COLUMN location_state TEXT`,
  `ALTER TABLE hiring_roles_sync ADD COLUMN location_country TEXT`,
  `ALTER TABLE hiring_roles_sync ADD COLUMN exam_interview_method TEXT`,
  `ALTER TABLE hiring_roles_sync ADD COLUMN exam_syllabus TEXT`,
  `ALTER TABLE hiring_roles_sync ADD COLUMN r2_exam_date TEXT`,
  `ALTER TABLE hiring_roles_sync ADD COLUMN r2_exam_time TEXT`,
  `ALTER TABLE hiring_roles_sync ADD COLUMN r3_interview_date TEXT`,
  `ALTER TABLE hiring_roles_sync ADD COLUMN r3_interview_time TEXT`,
  `ALTER TABLE hiring_roles_sync ADD COLUMN r4_hr_date TEXT`,
  `ALTER TABLE hiring_roles_sync ADD COLUMN r4_hr_time TEXT`,
  `ALTER TABLE hiring_roles_sync ADD COLUMN r2_meet_link TEXT`,
  `ALTER TABLE hiring_roles_sync ADD COLUMN r3_meet_link TEXT`,
  `ALTER TABLE hiring_roles_sync ADD COLUMN r4_meet_link TEXT`,
  `ALTER TABLE hiring_roles_sync ADD COLUMN onboarding_date TEXT`,
  `ALTER TABLE hiring_roles_sync ADD COLUMN onboarding_time TEXT`,
  `ALTER TABLE hiring_roles_sync ADD COLUMN it_asset_collection_date TEXT`,
  `ALTER TABLE hiring_roles_sync ADD COLUMN it_asset_collection_time TEXT`,
  `ALTER TABLE hiring_roles_sync ADD COLUMN published_on_careers INTEGER NOT NULL DEFAULT 0`,
]

let schemaReady = false

export async function ensureTursoRecruitingSchema(): Promise<void> {
  if (schemaReady) return
  const allStmts = [
    ...SCHEMA_STATEMENTS.map((sql) => ({ sql })),
    ...CANDIDATE_MIGRATIONS.map((sql) => ({ sql })),
  ]
  const token = (process.env.TURSO_AUTH_TOKEN || '').trim()
  if (!token) throw new Error('TURSO_AUTH_TOKEN is not configured.')
  const res = await fetch(getTursoHttpUrl(), {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      requests: [
        ...allStmts.map((s) => ({ type: 'execute', stmt: { sql: s.sql, args: [] } })),
        { type: 'close' },
      ],
    }),
    cache: 'no-store',
  })
  if (!res.ok) {
    const errText = await res.text().catch(() => '')
    throw new Error(`Turso schema error (${res.status}): ${errText.slice(0, 200)}`)
  }
  const data = (await res.json()) as {
    results?: Array<{ type?: string; error?: { message?: string } }>
  }
  for (let i = 0; i < allStmts.length; i++) {
    const r = data.results?.[i]
    if (r?.type === 'error' || r?.error) {
      const msg = r.error?.message || 'Turso schema error'
      if (!/duplicate column|already exists/i.test(msg)) {
        throw new Error(msg)
      }
    }
  }
  schemaReady = true
}

function generateAccessCode(length = 6): string {
  const bytes = randomBytes(length)
  let out = ''
  for (let i = 0; i < length; i++) {
    out += ACCESS_CODE_ALPHABET[bytes[i] % ACCESS_CODE_ALPHABET.length]
  }
  return out
}

export function mapTursoCandidateRow(row: Record<string, unknown>): TursoCandidateRecord {
  return {
    id: String(row.id),
    name: String(row.name || ''),
    email: String(row.email || ''),
    phone: row.phone ? String(row.phone) : null,
    role_id: row.role_id ? String(row.role_id) : null,
    role_title: row.role_title ? String(row.role_title) : null,
    flowmingo_project_id: row.flowmingo_project_id ? String(row.flowmingo_project_id) : null,
    flowmingo_apply_url: row.flowmingo_apply_url ? String(row.flowmingo_apply_url) : null,
    cv_link: row.cv_link ? String(row.cv_link) : null,
    cv_score:
      row.cv_score !== null && row.cv_score !== undefined ? Number(row.cv_score) : null,
    resume_evaluation: row.resume_evaluation ? String(row.resume_evaluation) : 'To be evaluated',
    interview_progress: row.interview_progress ? String(row.interview_progress) : '',
    offer_status: row.offer_status ? String(row.offer_status) : '',
    hiring_status: row.hiring_status ? String(row.hiring_status) : '',
    promoted_offer_id: row.promoted_offer_id ? String(row.promoted_offer_id) : null,
    exam_invite_sent_at: row.exam_invite_sent_at ? String(row.exam_invite_sent_at) : null,
    source: row.source ? String(row.source) : 'flowmingo',
    access_code: String(row.access_code || ''),
    mcq_status: String(row.mcq_status || 'not_started'),
    mcq_started_at: row.mcq_started_at ? String(row.mcq_started_at) : null,
    mcq_submitted_at: row.mcq_submitted_at ? String(row.mcq_submitted_at) : null,
    megaexam_score:
      row.megaexam_score !== null && row.megaexam_score !== undefined
        ? Number(row.megaexam_score)
        : null,
    megaexam_total:
      row.megaexam_total !== null && row.megaexam_total !== undefined
        ? Number(row.megaexam_total)
        : null,
    tab_switches: Number(row.tab_switches ?? 0),
    flowmingo_invite_id: row.flowmingo_invite_id ? String(row.flowmingo_invite_id) : null,
    flowmingo_candidate_id: row.flowmingo_candidate_id
      ? String(row.flowmingo_candidate_id)
      : null,
    flowmingo_submission_id: row.flowmingo_submission_id
      ? String(row.flowmingo_submission_id)
      : null,
    flowmingo_status: String(row.flowmingo_status || 'pending'),
    flowmingo_error: row.flowmingo_error ? String(row.flowmingo_error) : null,
    flowmingo_score:
      row.flowmingo_score !== null && row.flowmingo_score !== undefined
        ? Number(row.flowmingo_score)
        : null,
    r1_status: row.r1_status ? String(row.r1_status) : 'pending',
    r1_score:
      row.r1_score !== null && row.r1_score !== undefined ? Number(row.r1_score) : null,
    r2_status: row.r2_status ? String(row.r2_status) : 'pending',
    r2_score:
      row.r2_score !== null && row.r2_score !== undefined ? Number(row.r2_score) : null,
    r3_status: row.r3_status ? String(row.r3_status) : 'pending',
    r3_score:
      row.r3_score !== null && row.r3_score !== undefined ? Number(row.r3_score) : null,
    final_score:
      row.final_score !== null && row.final_score !== undefined
        ? Number(row.final_score)
        : null,
    created_at: String(row.created_at || ''),
    updated_at: String(row.updated_at || ''),
  }
}

export async function listTursoCandidates(): Promise<TursoCandidateRecord[]> {
  await ensureTursoRecruitingSchema()
  const [rows] = await runTursoPipeline([
    { sql: 'SELECT * FROM candidates ORDER BY created_at DESC' },
  ])
  const list = (rows || []).map(mapTursoCandidateRow)
  list.sort((a, b) => {
    const fa = a.final_score ?? -1
    const fb = b.final_score ?? -1
    if (fb !== fa) return fb - fa
    const r1a = a.r1_score ?? -1
    const r1b = b.r1_score ?? -1
    if (r1b !== r1a) return r1b - r1a
    return b.created_at.localeCompare(a.created_at)
  })
  return list
}

export async function getTursoCandidate(idOrEmail: string): Promise<TursoCandidateRecord | null> {
  await ensureTursoRecruitingSchema()
  const needle = idOrEmail.trim()
  if (!needle) return null
  const [rows] = await runTursoPipeline([
    {
      sql: 'SELECT * FROM candidates WHERE id = ? OR LOWER(email) = ? LIMIT 1',
      args: [needle, needle.toLowerCase()],
    },
  ])
  return rows?.[0] ? mapTursoCandidateRow(rows[0]) : null
}

export async function updateTursoCandidateStage(
  idOrEmail: string,
  patch: {
    resumeEvaluation?: string
    interviewProgress?: string
    offerStatus?: string
    hiringStatus?: string
  }
): Promise<TursoCandidateRecord | null> {
  const existing = await getTursoCandidate(idOrEmail)
  if (!existing) return null
  const now = new Date().toISOString()
  await runTursoPipeline([
    {
      sql: `UPDATE candidates
            SET resume_evaluation = ?,
                interview_progress = ?,
                offer_status = ?,
                hiring_status = ?,
                updated_at = ?
            WHERE id = ?`,
      args: [
        patch.resumeEvaluation !== undefined ? patch.resumeEvaluation : existing.resume_evaluation,
        patch.interviewProgress !== undefined
          ? patch.interviewProgress
          : existing.interview_progress,
        patch.offerStatus !== undefined ? patch.offerStatus : existing.offer_status,
        patch.hiringStatus !== undefined ? patch.hiringStatus : existing.hiring_status,
        now,
        existing.id,
      ],
    },
  ])
  return getTursoCandidate(existing.id)
}

export async function markTursoCandidateExamInvited(
  idOrEmail: string
): Promise<TursoCandidateRecord | null> {
  const existing = await getTursoCandidate(idOrEmail)
  if (!existing) return null
  const now = new Date().toISOString()
  await runTursoPipeline([
    {
      sql: `UPDATE candidates
            SET exam_invite_sent_at = ?,
                resume_evaluation = CASE
                  WHEN resume_evaluation = 'To be evaluated' THEN 'Passed'
                  ELSE resume_evaluation
                END,
                interview_progress = CASE
                  WHEN interview_progress = '' THEN 'Waiting for the 1st interview'
                  ELSE interview_progress
                END,
                updated_at = ?
            WHERE id = ?`,
      args: [now, now, existing.id],
    },
  ])
  return getTursoCandidate(existing.id)
}

export async function markTursoCandidatePromotedToOffer(
  emailOrId: string,
  offerId: string,
  roleTitle?: string | null
): Promise<void> {
  if (!isTursoRecruitingConfigured()) return
  const existing = await getTursoCandidate(emailOrId)
  if (!existing) return
  const now = new Date().toISOString()
  await runTursoPipeline([
    {
      sql: `UPDATE candidates
            SET hiring_status = 'Hired',
                offer_status = 'Offer Sent',
                promoted_offer_id = ?,
                role_title = COALESCE(NULLIF(?, ''), role_title),
                updated_at = ?
            WHERE id = ?`,
      args: [offerId, roleTitle || '', now, existing.id],
    },
  ])
}

export function hashDeletedCandidateEmailKey(email: string): string {
  const normalized = email.trim().toLowerCase()
  const digest = createHash('sha256').update(normalized).digest('hex')
  return `email:${digest}`
}

export function deletedCandidateFcidKey(fcid: string): string {
  return `fcid:${fcid.trim()}`
}

export async function listDeletedCandidateKeys(): Promise<Set<string>> {
  if (!isTursoRecruitingConfigured()) return new Set()
  await ensureTursoRecruitingSchema()
  const [rows] = await runTursoPipeline([{ sql: 'SELECT key FROM deleted_candidates' }])
  return new Set((rows || []).map((r) => String(r.key)))
}

export async function deleteTursoCandidate(
  idOrEmail: string,
  options?: { reason?: 'deleted' | 'rejected' }
): Promise<TursoCandidateRecord | null> {
  const existing = await getTursoCandidate(idOrEmail)
  if (!existing) return null
  const reason = options?.reason || 'deleted'
  const now = new Date().toISOString()
  const stmts: SqlStmt[] = [
    { sql: 'DELETE FROM candidates WHERE id = ?', args: [existing.id] },
  ]
  if (existing.email?.trim()) {
    stmts.push({
      sql: `INSERT INTO deleted_candidates (key, reason, deleted_at)
            VALUES (?, ?, ?)
            ON CONFLICT(key) DO UPDATE SET reason = excluded.reason, deleted_at = excluded.deleted_at`,
      args: [hashDeletedCandidateEmailKey(existing.email), reason, now],
    })
  }
  if (existing.flowmingo_candidate_id?.trim()) {
    stmts.push({
      sql: `INSERT INTO deleted_candidates (key, reason, deleted_at)
            VALUES (?, ?, ?)
            ON CONFLICT(key) DO UPDATE SET reason = excluded.reason, deleted_at = excluded.deleted_at`,
      args: [deletedCandidateFcidKey(existing.flowmingo_candidate_id), reason, now],
    })
  }
  await runTursoPipeline(stmts)
  return existing
}

export async function upsertHiringRoleInTurso(input: {
  roleId: string
  title: string
  track?: string
  department?: string
  status?: string
  flowmingoProjectId?: string | null
  flowmingoJobPostId?: string | null
  flowmingoApplyUrl?: string | null
  megaexamId?: string | null
  flowmingoTestId?: string | null
  r1TestId?: string | null
  r2TestId?: string | null
  r3TestId?: string | null
  location?: string | null
  duration?: string | null
  compensation?: string | null
  workTimings?: string | null
  highlights?: string | null
  termsConditions?: string | null
  noticePeriodDays?: number | null
  monthlySalary?: number | null
  casualLeaves?: number | null
  holidayLeaves?: number | null
  medicalLeaves?: number | null
  leavesTotal?: number | null
  leaveClauses?: string | null
  workplaceType?: string | null
  locationCity?: string | null
  locationState?: string | null
  locationCountry?: string | null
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
  onboardingDate?: string | null
  onboardingTime?: string | null
  itAssetCollectionDate?: string | null
  itAssetCollectionTime?: string | null
  publishedOnCareers?: boolean
}): Promise<void> {
  if (!isTursoRecruitingConfigured()) return
  await ensureTursoRecruitingSchema()
  const now = new Date().toISOString()
  await runTursoPipeline([
    {
      sql: `INSERT INTO hiring_roles_sync (
              role_id, title, track, department, status,
              flowmingo_project_id, flowmingo_job_post_id, flowmingo_apply_url,
              megaexam_id, flowmingo_test_id, r1_test_id, r2_test_id, r3_test_id,
              location, duration, compensation, work_timings, highlights, terms_conditions,
              notice_period_days, monthly_salary, casual_leaves, holiday_leaves, medical_leaves,
              leaves_total, leave_clauses, workplace_type, location_city, location_state, location_country,
              exam_interview_method, exam_syllabus, r2_exam_date, r2_exam_time, r3_interview_date, r3_interview_time,
              r4_hr_date, r4_hr_time, r2_meet_link, r3_meet_link, r4_meet_link,
              onboarding_date, onboarding_time, it_asset_collection_date, it_asset_collection_time,
              published_on_careers, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(role_id) DO UPDATE SET
              title = excluded.title,
              track = excluded.track,
              department = excluded.department,
              status = excluded.status,
              flowmingo_project_id = COALESCE(excluded.flowmingo_project_id, hiring_roles_sync.flowmingo_project_id),
              flowmingo_job_post_id = COALESCE(excluded.flowmingo_job_post_id, hiring_roles_sync.flowmingo_job_post_id),
              flowmingo_apply_url = CASE
                WHEN excluded.flowmingo_apply_url IS NOT NULL AND excluded.flowmingo_apply_url != ''
                  THEN excluded.flowmingo_apply_url
                ELSE hiring_roles_sync.flowmingo_apply_url
              END,
              megaexam_id = COALESCE(excluded.megaexam_id, hiring_roles_sync.megaexam_id),
              flowmingo_test_id = COALESCE(excluded.flowmingo_test_id, hiring_roles_sync.flowmingo_test_id),
              r1_test_id = COALESCE(excluded.r1_test_id, hiring_roles_sync.r1_test_id),
              r2_test_id = COALESCE(excluded.r2_test_id, hiring_roles_sync.r2_test_id),
              r3_test_id = COALESCE(excluded.r3_test_id, hiring_roles_sync.r3_test_id),
              location = COALESCE(excluded.location, hiring_roles_sync.location),
              duration = COALESCE(excluded.duration, hiring_roles_sync.duration),
              compensation = COALESCE(excluded.compensation, hiring_roles_sync.compensation),
              work_timings = COALESCE(excluded.work_timings, hiring_roles_sync.work_timings),
              highlights = COALESCE(excluded.highlights, hiring_roles_sync.highlights),
              terms_conditions = COALESCE(excluded.terms_conditions, hiring_roles_sync.terms_conditions),
              notice_period_days = COALESCE(excluded.notice_period_days, hiring_roles_sync.notice_period_days),
              monthly_salary = COALESCE(excluded.monthly_salary, hiring_roles_sync.monthly_salary),
              casual_leaves = COALESCE(excluded.casual_leaves, hiring_roles_sync.casual_leaves),
              holiday_leaves = COALESCE(excluded.holiday_leaves, hiring_roles_sync.holiday_leaves),
              medical_leaves = COALESCE(excluded.medical_leaves, hiring_roles_sync.medical_leaves),
              leaves_total = COALESCE(excluded.leaves_total, hiring_roles_sync.leaves_total),
              leave_clauses = COALESCE(excluded.leave_clauses, hiring_roles_sync.leave_clauses),
              workplace_type = COALESCE(excluded.workplace_type, hiring_roles_sync.workplace_type),
              location_city = COALESCE(excluded.location_city, hiring_roles_sync.location_city),
              location_state = COALESCE(excluded.location_state, hiring_roles_sync.location_state),
              location_country = COALESCE(excluded.location_country, hiring_roles_sync.location_country),
              exam_interview_method = COALESCE(excluded.exam_interview_method, hiring_roles_sync.exam_interview_method),
              exam_syllabus = COALESCE(excluded.exam_syllabus, hiring_roles_sync.exam_syllabus),
              r2_exam_date = COALESCE(excluded.r2_exam_date, hiring_roles_sync.r2_exam_date),
              r2_exam_time = COALESCE(excluded.r2_exam_time, hiring_roles_sync.r2_exam_time),
              r3_interview_date = COALESCE(excluded.r3_interview_date, hiring_roles_sync.r3_interview_date),
              r3_interview_time = COALESCE(excluded.r3_interview_time, hiring_roles_sync.r3_interview_time),
              r4_hr_date = COALESCE(excluded.r4_hr_date, hiring_roles_sync.r4_hr_date),
              r4_hr_time = COALESCE(excluded.r4_hr_time, hiring_roles_sync.r4_hr_time),
              r2_meet_link = COALESCE(excluded.r2_meet_link, hiring_roles_sync.r2_meet_link),
              r3_meet_link = COALESCE(excluded.r3_meet_link, hiring_roles_sync.r3_meet_link),
              r4_meet_link = COALESCE(excluded.r4_meet_link, hiring_roles_sync.r4_meet_link),
              onboarding_date = COALESCE(excluded.onboarding_date, hiring_roles_sync.onboarding_date),
              onboarding_time = COALESCE(excluded.onboarding_time, hiring_roles_sync.onboarding_time),
              it_asset_collection_date = COALESCE(excluded.it_asset_collection_date, hiring_roles_sync.it_asset_collection_date),
              it_asset_collection_time = COALESCE(excluded.it_asset_collection_time, hiring_roles_sync.it_asset_collection_time),
              published_on_careers = excluded.published_on_careers,
              updated_at = excluded.updated_at`,
      args: [
        input.roleId,
        input.title,
        input.track || 'Internship',
        input.department || '',
        input.status || 'Recruiting',
        input.flowmingoProjectId ?? null,
        input.flowmingoJobPostId ?? null,
        input.flowmingoApplyUrl ?? null,
        input.megaexamId ?? null,
        input.flowmingoTestId ?? null,
        input.r1TestId ?? null,
        input.r2TestId ?? null,
        input.r3TestId ?? null,
        input.location ?? null,
        input.duration ?? null,
        input.compensation ?? null,
        input.workTimings ?? null,
        input.highlights ?? null,
        input.termsConditions ?? null,
        input.noticePeriodDays ?? null,
        input.monthlySalary ?? null,
        input.casualLeaves ?? null,
        input.holidayLeaves ?? null,
        input.medicalLeaves ?? null,
        input.leavesTotal ?? null,
        input.leaveClauses ?? null,
        input.workplaceType ?? null,
        input.locationCity ?? null,
        input.locationState ?? null,
        input.locationCountry ?? null,
        input.examInterviewMethod ?? null,
        input.examSyllabus ?? null,
        input.r2ExamDate ?? null,
        input.r2ExamTime ?? null,
        input.r3InterviewDate ?? null,
        input.r3InterviewTime ?? null,
        input.r4HrDate ?? null,
        input.r4HrTime ?? null,
        input.r2MeetLink ?? null,
        input.r3MeetLink ?? null,
        input.r4MeetLink ?? null,
        input.onboardingDate ?? null,
        input.onboardingTime ?? null,
        input.itAssetCollectionDate ?? null,
        input.itAssetCollectionTime ?? null,
        input.publishedOnCareers === false ? 0 : 1,
        now,
      ],
    },
  ])
}

export async function listHiringRolesFromTurso(): Promise<Map<string, TursoHiringRoleRecord>> {
  const map = new Map<string, TursoHiringRoleRecord>()
  if (!isTursoRecruitingConfigured()) return map
  await ensureTursoRecruitingSchema()
  const [rows] = await runTursoPipeline([{ sql: 'SELECT * FROM hiring_roles_sync' }])
  for (const r of rows || []) {
    const rec: TursoHiringRoleRecord = {
      role_id: String(r.role_id),
      title: String(r.title || ''),
      track: String(r.track || 'Internship'),
      department: String(r.department || ''),
      status: String(r.status || 'Recruiting'),
      flowmingo_project_id: r.flowmingo_project_id ? String(r.flowmingo_project_id) : null,
      flowmingo_job_post_id: r.flowmingo_job_post_id ? String(r.flowmingo_job_post_id) : null,
      flowmingo_apply_url: r.flowmingo_apply_url ? String(r.flowmingo_apply_url) : null,
      megaexam_id: r.megaexam_id ? String(r.megaexam_id) : null,
      flowmingo_test_id: r.flowmingo_test_id ? String(r.flowmingo_test_id) : null,
      r1_test_id: r.r1_test_id ? String(r.r1_test_id) : null,
      r2_test_id: r.r2_test_id ? String(r.r2_test_id) : null,
      r3_test_id: r.r3_test_id ? String(r.r3_test_id) : null,
      updated_at: String(r.updated_at || ''),
    }
    map.set(rec.role_id, rec)
  }
  return map
}

export async function deleteHiringRoleInTurso(
  roleId: string,
  flowmingoProjectId?: string | null
): Promise<void> {
  if (!isTursoRecruitingConfigured()) return
  await ensureTursoRecruitingSchema()
  await runTursoPipeline([
    {
      sql: 'DELETE FROM hiring_roles_sync WHERE role_id = ? OR flowmingo_project_id = ?',
      args: [roleId, flowmingoProjectId || roleId],
    },
  ])
}

async function flowmingoGet<T>(path: string): Promise<{ status: number; body: T }> {
  const apiKey = (process.env.FLOWMINGO_API_KEY || '').trim()
  if (!apiKey) throw new Error('FLOWMINGO_API_KEY is not configured.')
  const res = await fetch(`${FLOWMINGO_BASE}${path}`, {
    headers: { 'X-API-Key': apiKey, Accept: 'application/json' },
    cache: 'no-store',
  })
  const text = await res.text()
  let body: unknown = {}
  if (text) {
    try {
      body = JSON.parse(text)
    } catch {
      body = { raw: text }
    }
  }
  return { status: res.status, body: body as T }
}

export async function pullFlowmingoApplicantsIntoTurso(): Promise<{
  fetched: number
  inserted: number
  updated: number
  skippedDeleted: number
  projects: number
}> {
  await ensureTursoRecruitingSchema()

  const [projRes, setsRes, existing, roleMap, deletedKeys] = await Promise.all([
    flowmingoGet<{ data?: Array<{ id: string; title: string; external_id?: string | null }> }>(
      '/hiring/projects/v1?limit=100'
    ),
    flowmingoGet<{
      data?: Array<{
        id: string
        title: string
        assessment_type: string
        project_ids?: string[]
      }>
    }>('/hiring/interview-sets/v1?limit=100'),
    listTursoCandidates(),
    listHiringRolesFromTurso(),
    listDeletedCandidateKeys().catch(() => new Set<string>()),
  ])

  const projects = Array.isArray(projRes.body?.data) ? projRes.body.data : []
  const projectById = new Map(projects.map((p) => [p.id, p]))
  const syncedRoleByProjectId = new Map<string, TursoHiringRoleRecord>()
  for (const r of roleMap.values()) {
    if (r.flowmingo_project_id) syncedRoleByProjectId.set(r.flowmingo_project_id, r)
  }

  const rawCandidates: Array<{
    id: string
    firstname?: string | null
    lastname?: string | null
    email?: string | null
    phone?: string | null
    cv_link?: string | null
    created_at?: string | null
  }> = []

  for (let page = 1; page <= 10; page++) {
    const { status, body } = await flowmingoGet<{
      data?: typeof rawCandidates
      total?: number
      message?: string
    }>(`/hiring/candidates/v1?limit=100&page=${page}`)
    if (status < 200 || status >= 300) {
      throw new Error(
        `Flowmingo candidates error (${status}): ${body?.message || 'Failed to fetch candidates'}`
      )
    }
    const batch = Array.isArray(body?.data) ? body.data : []
    rawCandidates.push(...batch)
    const total = typeof body?.total === 'number' ? body.total : rawCandidates.length
    if (batch.length === 0 || rawCandidates.length >= total) break
  }

  let skippedDeleted = 0
  const realCandidates = rawCandidates.filter((rc) => {
    const em = (rc.email || '').trim().toLowerCase()
    if (
      !em ||
      !em.includes('@') ||
      em === 'contact@flowmingo.ai' ||
      rc.id === '00000000-0000-0000-0000-000000000000'
    ) {
      return false
    }
    if (
      deletedKeys.has(hashDeletedCandidateEmailKey(em)) ||
      (rc.id && deletedKeys.has(deletedCandidateFcidKey(rc.id)))
    ) {
      skippedDeleted += 1
      return false
    }
    return true
  })

  // Pull CV evaluation submissions so candidates carry their CV score & project linkage
  const cvMetaByCid = new Map<string, { cvScore: number | null; projectId: string | null }>()
  const cvMetaByEmail = new Map<string, { cvScore: number | null; projectId: string | null }>()
  const assessments = Array.isArray(setsRes.body?.data) ? setsRes.body.data : []
  const cvSets = assessments.filter(
    (a) =>
      a.assessment_type === 'cv_evaluation' &&
      !String(a.title || '').toLowerCase().includes('demo')
  )

  for (const set of cvSets.slice(0, 10)) {
    const projId = set.project_ids?.[0] || null
    try {
      const qs = new URLSearchParams({
        com_interview_set_id: set.id,
        assessment_type: 'cv_evaluation',
        limit: '100',
        page: '1',
      })
      const { status, body } = await flowmingoGet<{
        data?: Array<{
          tal_candidate_id?: string | null
          email?: string | null
          score_percent?: number | null
          overall_score?: number | null
        }>
      }>(`/hiring/submissions/v1?${qs.toString()}`)
      if (status >= 200 && status < 300 && Array.isArray(body?.data)) {
        for (const sub of body.data) {
          const rawScore = sub.score_percent ?? sub.overall_score
          const cvScore =
            typeof rawScore === 'number' && Number.isFinite(rawScore) ? rawScore : null
          const meta = { cvScore, projectId: projId }
          if (sub.tal_candidate_id) cvMetaByCid.set(sub.tal_candidate_id, meta)
          if (sub.email) cvMetaByEmail.set(sub.email.trim().toLowerCase(), meta)
        }
      }
    } catch {
      // Non-fatal
    }
  }

  // Enrich phone & CV link from detail endpoint for up to 40 newest applicants
  const detailById = new Map<string, { phone?: string | null; cv_link?: string | null }>()
  for (const rc of realCandidates.slice(0, 40)) {
    try {
      const { status, body } = await flowmingoGet<{
        phone?: string | null
        cv_link?: string | null
      }>(`/hiring/candidates/${encodeURIComponent(rc.id)}/v1`)
      if (status >= 200 && status < 300 && body) {
        detailById.set(rc.id, body)
      }
    } catch {
      // Non-fatal
    }
  }

  const existingByEmail = new Map(existing.map((c) => [c.email.trim().toLowerCase(), c]))
  const now = new Date().toISOString()
  const stmts: SqlStmt[] = []
  let inserted = 0
  let updated = 0

  for (const rc of realCandidates) {
    const email = (rc.email || '').trim().toLowerCase()
    const name =
      [rc.firstname || '', rc.lastname || ''].filter(Boolean).join(' ').trim() ||
      email.split('@')[0]
    const detail = detailById.get(rc.id)
    const phone = (detail?.phone || rc.phone || '').trim() || null
    const cvLink = (detail?.cv_link || rc.cv_link || '').trim() || null
    const cvMeta = cvMetaByCid.get(rc.id) || cvMetaByEmail.get(email) || null
    const projectId = cvMeta?.projectId || null
    const project = projectId ? projectById.get(projectId) : null
    const syncedRole = projectId ? syncedRoleByProjectId.get(projectId) : null
    const roleId = syncedRole ? syncedRole.role_id : project?.external_id || null
    const roleTitle = syncedRole ? syncedRole.title : project?.title || null
    const applyUrl = syncedRole?.flowmingo_apply_url || null
    const cvScore = cvMeta?.cvScore ?? null

    const prev = existingByEmail.get(email)
    if (prev) {
      updated += 1
      stmts.push({
        sql: `UPDATE candidates
              SET name = CASE WHEN name = '' THEN ? ELSE name END,
                  phone = COALESCE(?, phone),
                  cv_link = COALESCE(?, cv_link),
                  cv_score = COALESCE(?, cv_score),
                  flowmingo_candidate_id = COALESCE(?, flowmingo_candidate_id),
                  flowmingo_project_id = COALESCE(?, flowmingo_project_id),
                  role_id = COALESCE(?, role_id),
                  role_title = COALESCE(?, role_title),
                  flowmingo_apply_url = COALESCE(?, flowmingo_apply_url),
                  updated_at = ?
              WHERE id = ?`,
        args: [
          name,
          phone,
          cvLink,
          cvScore,
          rc.id,
          projectId,
          roleId,
          roleTitle,
          applyUrl,
          now,
          prev.id,
        ],
      })
    } else {
      inserted += 1
      stmts.push({
        sql: `INSERT INTO candidates (
                id, name, email, phone, role_id, role_title,
                flowmingo_project_id, flowmingo_apply_url, cv_link, cv_score,
                access_code, mcq_status, flowmingo_candidate_id,
                flowmingo_status, source, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'not_started', ?, 'pending', 'flowmingo', ?, ?)`,
        args: [
          randomUUID(),
          name,
          email,
          phone,
          roleId,
          roleTitle,
          projectId,
          applyUrl,
          cvLink,
          cvScore,
          generateAccessCode(6),
          rc.id,
          rc.created_at || now,
          now,
        ],
      })
    }
  }

  for (let i = 0; i < stmts.length; i += 50) {
    await runTursoPipeline(stmts.slice(i, i + 50))
  }

  return {
    fetched: realCandidates.length,
    inserted,
    updated,
    skippedDeleted,
    projects: projects.length,
  }
}

function toBase64Url(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function fromBase64Url(str: string): Buffer {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (str.length % 4)) % 4)
  return Buffer.from(padded, 'base64')
}

export function createAssessmentSsoToken(
  email: string,
  secretOverride?: string,
  ttlSeconds = 90
): string | null {
  const secret = (secretOverride ?? process.env.ASSESSMENT_SSO_SECRET ?? '').trim()
  if (!secret) return null
  const payload = {
    role: 'admin' as const,
    email: email.trim().toLowerCase(),
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  }
  const encoded = toBase64Url(Buffer.from(JSON.stringify(payload), 'utf8'))
  const sig = toBase64Url(createHmac('sha256', secret).update(encoded).digest())
  return `${encoded}.${sig}`
}

export function verifyAssessmentSsoToken(
  token: string,
  secretOverride?: string
): { role: 'admin'; email?: string; exp: number } | null {
  const secret = (secretOverride ?? process.env.ASSESSMENT_SSO_SECRET ?? '').trim()
  if (!secret || !token) return null
  const dotIdx = token.indexOf('.')
  if (dotIdx <= 0) return null
  const encoded = token.slice(0, dotIdx)
  const providedSig = token.slice(dotIdx + 1)
  if (!encoded || !providedSig) return null

  const expectedSig = createHmac('sha256', secret).update(encoded).digest()
  let receivedSig: Buffer
  try {
    receivedSig = fromBase64Url(providedSig)
  } catch {
    return null
  }
  if (receivedSig.length !== expectedSig.length || !timingSafeEqual(receivedSig, expectedSig)) {
    return null
  }
  try {
    const parsed = JSON.parse(fromBase64Url(encoded).toString('utf8')) as {
      role?: string
      email?: string
      exp?: number
    }
    if (
      parsed.role !== 'admin' ||
      typeof parsed.exp !== 'number' ||
      parsed.exp < Math.floor(Date.now() / 1000)
    ) {
      return null
    }
    return { role: 'admin', email: parsed.email, exp: parsed.exp }
  } catch {
    return null
  }
}
