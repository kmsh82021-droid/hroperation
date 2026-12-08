import { randomUUID } from 'node:crypto'
import { getMongoDb } from '@/lib/mongodb'

export type MisconductType =
  | 'absconding_7_plus_days'
  | 'theft_fraud'
  | 'code_data_leak'
  | 'fake_attendance'
  | 'insubordination'
  | 'policy_breach'

export type MisconductCaseStatus =
  | 'open'
  | 'manager_flagged_absconding'
  | 'resolved_returned'
  | 'resolved_leave'
  | 'resolved_resigned'
  | 'resolved_redeployed'
  | 'absconded_terminated'

export interface MisconductRecordDoc {
  id: string
  case_code: string
  user_id: string
  employee_name: string
  employee_email: string
  personal_email: string | null
  department_id: string | null
  department_name: string | null
  manager_id: string | null
  manager_name: string | null
  manager_email: string | null
  assigned_hr_user_id?: string | null
  assigned_hr_name?: string | null
  assigned_hr_email?: string | null
  flagged_by_manager_id?: string | null
  flagged_by_manager_name?: string | null
  flagged_at?: string | null
  offboarding_case_id?: string | null
  misconduct_type: MisconductType
  misconduct_logged: true
  severity: 'serious'
  consecutive_absent_days: number
  absent_dates: string[]
  streak_start_date: string | null
  incident_summary?: string | null
  evidence_url?: string | null
  employee_reply_summary?: string | null
  inquiry_findings?: string | null
  inquiry_recorded_at?: string | null
  inquiry_recorded_by_name?: string | null
  status: MisconductCaseStatus
  employee_scn_sent_at: string | null
  manager_alert_count: number
  last_manager_alert_date: string | null
  last_manager_alert_at: string | null
  resolution_note: string | null
  resolved_by_user_id: string | null
  resolved_by_name: string | null
  resolved_at: string | null
  created_at: string
  updated_at: string
}

export interface OffboardingChecklist {
  assets_returned: boolean
  id_card_returned: boolean
  email_revoked: boolean
  lark_revoked: boolean
  github_revoked: boolean
}

export interface OffboardingFnfSummary {
  monthly_salary_inr: number
  working_days_per_month: number
  daily_rate_inr: number
  worked_days_current_month: number
  earned_wages_inr: number
  unavailed_earned_leave_days: number
  leave_encashment_inr: number
  notice_pay_in_lieu_inr?: number
  retrenchment_compensation_inr?: number
  gratuity_inr?: number
  notice_shortfall_deduction_inr: number
  unreturned_assets_count?: number
  unreturned_asset_value_inr?: number
  unreturned_asset_deduction_inr?: number
  other_deductions_inr: number
  net_payable_inr: number
  recovery_balance_inr?: number
  fnf_status: 'calculated' | 'paid'
  fnf_paid_at: string | null
  fnf_payout_ref: string | null
}

export interface OffboardingCaseDoc {
  id: string
  offboarding_code: string
  misconduct_case_id: string | null
  user_id: string
  employee_name: string
  employee_email: string
  role_title?: string | null
  track?: 'fulltime' | 'internship'
  joined_date?: string | null
  department_name: string | null
  manager_id: string | null
  manager_name: string | null
  assigned_hr_id: string | null
  assigned_hr_name: string | null
  separation_type: 'absconding_misconduct' | 'termination' | 'resignation' | 'retrenchment' | 'probation_exit'
  last_working_day: string
  asset_return_deadline: string
  kt_deadline: string
  fnf_legal_deadline: string
  assigned_assets_note: string
  kt_status: 'pending' | 'approved'
  kt_approved_by_user_id: string | null
  kt_approved_by_name: string | null
  kt_approved_at: string | null
  kt_notes: string | null
  checklist: OffboardingChecklist
  fnf: OffboardingFnfSummary
  status: 'in_progress' | 'completed'
  created_at: string
  updated_at: string
}

let indexesReady = false

async function ensureMisconductIndexes() {
  if (indexesReady) return
  const db = await getMongoDb()
  await Promise.all([
    db.collection('hr_misconduct_records').createIndex({ id: 1 }, { unique: true }),
    db.collection('hr_misconduct_records').createIndex({ user_id: 1, status: 1 }),
    db.collection('hr_misconduct_records').createIndex({ manager_id: 1, status: 1 }),
    db.collection('hr_misconduct_records').createIndex({ created_at: -1 }),
    db.collection('hr_offboarding_cases').createIndex({ id: 1 }, { unique: true }),
    db.collection('hr_offboarding_cases').createIndex({ user_id: 1, status: 1 }),
    db.collection('hr_offboarding_cases').createIndex({ created_at: -1 }),
  ])
  indexesReady = true
}

async function nextSequenceCode(counterId: string, prefix: string): Promise<string> {
  const db = await getMongoDb()
  const res = await db
    .collection<{ _id: string; seq: number }>('hr_counters')
    .findOneAndUpdate(
      { _id: counterId },
      { $inc: { seq: 1 } },
      { upsert: true, returnDocument: 'after' }
    )
  const seq = res?.seq ?? 1
  const year = new Date().getUTCFullYear()
  return `${prefix}-${year}-${String(seq).padStart(4, '0')}`
}

export async function listOpenMisconductCasesMap(): Promise<Map<string, MisconductRecordDoc>> {
  await ensureMisconductIndexes()
  const db = await getMongoDb()
  const rows = await db
    .collection<MisconductRecordDoc>('hr_misconduct_records')
    .find({ status: { $in: ['open', 'manager_flagged_absconding'] } }, { projection: { _id: 0 } })
    .toArray()
  return new Map(rows.map((r) => [r.user_id, r]))
}

export async function listMisconductRecordsFromMongo(params?: {
  viewerId?: string
  isPrivilegedViewer?: boolean
  directReportIds?: Set<string>
}): Promise<MisconductRecordDoc[]> {
  await ensureMisconductIndexes()
  const db = await getMongoDb()
  const rows = await db
    .collection<MisconductRecordDoc>('hr_misconduct_records')
    .find({}, { projection: { _id: 0 } })
    .sort({ updated_at: -1 })
    .limit(200)
    .toArray()

  if (!params || params.isPrivilegedViewer) return rows
  const { viewerId, directReportIds } = params
  return rows.filter(
    (r) =>
      r.manager_id === viewerId ||
      r.assigned_hr_user_id === viewerId ||
      (directReportIds ? directReportIds.has(r.user_id) : false)
  )
}

export async function getMisconductRecordByIdFromMongo(
  id: string
): Promise<MisconductRecordDoc | null> {
  await ensureMisconductIndexes()
  const db = await getMongoDb()
  const row = await db
    .collection<MisconductRecordDoc>('hr_misconduct_records')
    .findOne({ id }, { projection: { _id: 0 } })
  return row ?? null
}

export async function upsertOpenAbscondingCaseInMongo(input: {
  existingCase?: MisconductRecordDoc
  userId: string
  employeeName: string
  employeeEmail: string
  personalEmail: string | null
  departmentId: string | null
  departmentName: string | null
  managerId: string | null
  managerName: string | null
  managerEmail: string | null
  assignedHrUserId?: string | null
  assignedHrName?: string | null
  assignedHrEmail?: string | null
  consecutiveAbsentDays: number
  absentDates: string[]
  streakStartDate: string | null
}): Promise<MisconductRecordDoc> {
  await ensureMisconductIndexes()
  const db = await getMongoDb()
  const now = new Date().toISOString()

  if (input.existingCase) {
    const updated = await db
      .collection<MisconductRecordDoc>('hr_misconduct_records')
      .findOneAndUpdate(
        { id: input.existingCase.id },
        {
          $set: {
            employee_name: input.employeeName,
            employee_email: input.employeeEmail,
            personal_email: input.personalEmail,
            department_id: input.departmentId,
            department_name: input.departmentName,
            manager_id: input.managerId,
            manager_name: input.managerName,
            manager_email: input.managerEmail,
            assigned_hr_user_id: input.assignedHrUserId ?? input.existingCase.assigned_hr_user_id ?? null,
            assigned_hr_name: input.assignedHrName ?? input.existingCase.assigned_hr_name ?? null,
            assigned_hr_email: input.assignedHrEmail ?? input.existingCase.assigned_hr_email ?? null,
            consecutive_absent_days: input.consecutiveAbsentDays,
            absent_dates: input.absentDates,
            streak_start_date: input.streakStartDate,
            updated_at: now,
          },
        },
        { returnDocument: 'after', projection: { _id: 0 } }
      )
    return updated ?? input.existingCase
  }

  const doc: MisconductRecordDoc = {
    id: randomUUID(),
    case_code: await nextSequenceCode('misconduct_case_seq', 'MISC'),
    user_id: input.userId,
    employee_name: input.employeeName,
    employee_email: input.employeeEmail,
    personal_email: input.personalEmail,
    department_id: input.departmentId,
    department_name: input.departmentName,
    manager_id: input.managerId,
    manager_name: input.managerName,
    manager_email: input.managerEmail,
    assigned_hr_user_id: input.assignedHrUserId ?? null,
    assigned_hr_name: input.assignedHrName ?? null,
    assigned_hr_email: input.assignedHrEmail ?? null,
    flagged_by_manager_id: null,
    flagged_by_manager_name: null,
    flagged_at: null,
    offboarding_case_id: null,
    misconduct_type: 'absconding_7_plus_days',
    misconduct_logged: true,
    severity: 'serious',
    consecutive_absent_days: input.consecutiveAbsentDays,
    absent_dates: input.absentDates,
    streak_start_date: input.streakStartDate,
    status: 'open',
    employee_scn_sent_at: null,
    manager_alert_count: 0,
    last_manager_alert_date: null,
    last_manager_alert_at: null,
    resolution_note: null,
    resolved_by_user_id: null,
    resolved_by_name: null,
    resolved_at: null,
    created_at: now,
    updated_at: now,
  }

  await db.collection<MisconductRecordDoc>('hr_misconduct_records').insertOne(doc as any)
  return doc
}

export async function flagAbscondingByManagerInMongo(params: {
  caseId: string
  managerId: string
  managerName: string
  assignedHrUserId: string | null
  assignedHrName: string | null
  assignedHrEmail: string | null
  managerNotes?: string | null
}): Promise<MisconductRecordDoc | null> {
  await ensureMisconductIndexes()
  const db = await getMongoDb()
  const now = new Date().toISOString()
  const res = await db
    .collection<MisconductRecordDoc>('hr_misconduct_records')
    .findOneAndUpdate(
      { id: params.caseId },
      {
        $set: {
          status: 'manager_flagged_absconding',
          flagged_by_manager_id: params.managerId,
          flagged_by_manager_name: params.managerName,
          flagged_at: now,
          assigned_hr_user_id: params.assignedHrUserId,
          assigned_hr_name: params.assignedHrName,
          assigned_hr_email: params.assignedHrEmail,
          resolution_note:
            params.managerNotes?.trim() ||
            `Flagged as absconding by ${params.managerName} and escalated to HR (${params.assignedHrName || 'HR'}) for final decision.`,
          updated_at: now,
        },
      },
      { returnDocument: 'after', projection: { _id: 0 } }
    )
  return res ?? null
}

export async function markEmployeeScnSentInMongo(caseId: string): Promise<void> {
  await ensureMisconductIndexes()
  const db = await getMongoDb()
  const now = new Date().toISOString()
  await db.collection<MisconductRecordDoc>('hr_misconduct_records').updateOne(
    { id: caseId },
    { $set: { employee_scn_sent_at: now, updated_at: now } }
  )
}

export async function markManagerAlertSentInMongo(caseId: string, istDate: string): Promise<void> {
  await ensureMisconductIndexes()
  const db = await getMongoDb()
  const now = new Date().toISOString()
  await db.collection<MisconductRecordDoc>('hr_misconduct_records').updateOne(
    { id: caseId },
    {
      $set: {
        last_manager_alert_date: istDate,
        last_manager_alert_at: now,
        updated_at: now,
      },
      $inc: { manager_alert_count: 1 },
    }
  )
}

export async function resolveMisconductCaseInMongo(params: {
  caseId: string
  status: Exclude<MisconductCaseStatus, 'open' | 'manager_flagged_absconding'>
  resolutionNote: string
  resolvedByUserId?: string | null
  resolvedByName?: string | null
  offboardingCaseId?: string | null
}): Promise<MisconductRecordDoc | null> {
  await ensureMisconductIndexes()
  const db = await getMongoDb()
  const now = new Date().toISOString()
  const res = await db
    .collection<MisconductRecordDoc>('hr_misconduct_records')
    .findOneAndUpdate(
      { id: params.caseId },
      {
        $set: {
          status: params.status,
          resolution_note: params.resolutionNote,
          resolved_by_user_id: params.resolvedByUserId ?? null,
          resolved_by_name: params.resolvedByName ?? null,
          resolved_at: now,
          ...(params.offboardingCaseId ? { offboarding_case_id: params.offboardingCaseId } : {}),
          updated_at: now,
        },
      },
      { returnDocument: 'after', projection: { _id: 0 } }
    )
  return res ?? null
}

export async function createDisciplinaryMisconductCaseInMongo(input: {
  userId: string
  employeeName: string
  employeeEmail: string
  personalEmail: string | null
  departmentId: string | null
  departmentName: string | null
  managerId: string | null
  managerName: string | null
  managerEmail: string | null
  assignedHrUserId: string | null
  assignedHrName: string | null
  assignedHrEmail: string | null
  misconductType: Exclude<MisconductType, 'absconding_7_plus_days'>
  incidentSummary: string
  evidenceUrl?: string | null
  actorId: string
  actorName: string
}): Promise<MisconductRecordDoc> {
  await ensureMisconductIndexes()
  const db = await getMongoDb()
  const now = new Date().toISOString()
  const doc: MisconductRecordDoc = {
    id: randomUUID(),
    case_code: await nextSequenceCode('misconduct_case_seq', 'MISC'),
    user_id: input.userId,
    employee_name: input.employeeName,
    employee_email: input.employeeEmail,
    personal_email: input.personalEmail,
    department_id: input.departmentId,
    department_name: input.departmentName,
    manager_id: input.managerId,
    manager_name: input.managerName,
    manager_email: input.managerEmail,
    assigned_hr_user_id: input.assignedHrUserId,
    assigned_hr_name: input.assignedHrName,
    assigned_hr_email: input.assignedHrEmail,
    flagged_by_manager_id: input.actorId,
    flagged_by_manager_name: input.actorName,
    flagged_at: now,
    offboarding_case_id: null,
    misconduct_type: input.misconductType,
    misconduct_logged: true,
    severity: 'serious',
    consecutive_absent_days: 0,
    absent_dates: [],
    streak_start_date: null,
    incident_summary: input.incidentSummary,
    evidence_url: input.evidenceUrl ?? null,
    employee_reply_summary: null,
    inquiry_findings: null,
    inquiry_recorded_at: null,
    inquiry_recorded_by_name: null,
    status: 'manager_flagged_absconding',
    employee_scn_sent_at: now,
    manager_alert_count: 0,
    last_manager_alert_date: null,
    last_manager_alert_at: null,
    resolution_note: `Disciplinary Show-Cause Notice issued by ${input.actorName}: ${input.incidentSummary}`,
    resolved_by_user_id: null,
    resolved_by_name: null,
    resolved_at: null,
    created_at: now,
    updated_at: now,
  }
  await db.collection<MisconductRecordDoc>('hr_misconduct_records').insertOne(doc as any)
  return doc
}

export async function recordMisconductInquiryInMongo(params: {
  caseId: string
  employeeReplySummary: string
  inquiryFindings: string
  recordedByName: string
}): Promise<MisconductRecordDoc | null> {
  await ensureMisconductIndexes()
  const db = await getMongoDb()
  const now = new Date().toISOString()
  const res = await db
    .collection<MisconductRecordDoc>('hr_misconduct_records')
    .findOneAndUpdate(
      { id: params.caseId },
      {
        $set: {
          employee_reply_summary: params.employeeReplySummary,
          inquiry_findings: params.inquiryFindings,
          inquiry_recorded_at: now,
          inquiry_recorded_by_name: params.recordedByName,
          updated_at: now,
        },
      },
      { returnDocument: 'after', projection: { _id: 0 } }
    )
  return res ?? null
}

export async function createOffboardingCaseInMongo(input: {
  misconductCaseId: string | null
  userId: string
  employeeName: string
  employeeEmail: string
  roleTitle?: string | null
  track?: 'fulltime' | 'internship'
  joinedDate?: string | null
  departmentName: string | null
  managerId: string | null
  managerName: string | null
  assignedHrId: string | null
  assignedHrName: string | null
  separationType: 'absconding_misconduct' | 'termination' | 'resignation' | 'retrenchment' | 'probation_exit'
  lastWorkingDay: string
  assetReturnDeadline: string
  ktDeadline: string
  fnfLegalDeadline: string
  assignedAssetsNote: string
  fnf: OffboardingFnfSummary
}): Promise<OffboardingCaseDoc> {
  await ensureMisconductIndexes()
  const db = await getMongoDb()
  const now = new Date().toISOString()
  const doc: OffboardingCaseDoc = {
    id: randomUUID(),
    offboarding_code: await nextSequenceCode('offboarding_case_seq', 'OFF'),
    misconduct_case_id: input.misconductCaseId,
    user_id: input.userId,
    employee_name: input.employeeName,
    employee_email: input.employeeEmail,
    role_title: input.roleTitle ?? null,
    track: input.track ?? 'fulltime',
    joined_date: input.joinedDate ?? null,
    department_name: input.departmentName,
    manager_id: input.managerId,
    manager_name: input.managerName,
    assigned_hr_id: input.assignedHrId,
    assigned_hr_name: input.assignedHrName,
    separation_type: input.separationType,
    last_working_day: input.lastWorkingDay,
    asset_return_deadline: input.assetReturnDeadline,
    kt_deadline: input.ktDeadline,
    fnf_legal_deadline: input.fnfLegalDeadline,
    assigned_assets_note: input.assignedAssetsNote,
    kt_status: 'pending',
    kt_approved_by_user_id: null,
    kt_approved_by_name: null,
    kt_approved_at: null,
    kt_notes: null,
    checklist: {
      assets_returned: false,
      id_card_returned: false,
      email_revoked: false,
      lark_revoked: false,
      github_revoked: false,
    },
    fnf: input.fnf,
    status: 'in_progress',
    created_at: now,
    updated_at: now,
  }
  await db.collection<OffboardingCaseDoc>('hr_offboarding_cases').insertOne(doc as any)
  return doc
}

export async function listOffboardingCasesFromMongo(params?: {
  viewerId?: string
  isPrivilegedViewer?: boolean
  directReportIds?: Set<string>
}): Promise<OffboardingCaseDoc[]> {
  await ensureMisconductIndexes()
  const db = await getMongoDb()
  const rows = await db
    .collection<OffboardingCaseDoc>('hr_offboarding_cases')
    .find({}, { projection: { _id: 0 } })
    .sort({ created_at: -1 })
    .limit(100)
    .toArray()

  if (!params || params.isPrivilegedViewer) return rows
  const { viewerId, directReportIds } = params
  return rows.filter(
    (c) =>
      c.manager_id === viewerId ||
      c.assigned_hr_id === viewerId ||
      (directReportIds ? directReportIds.has(c.user_id) : false)
  )
}

export async function getOffboardingCaseByIdFromMongo(
  id: string
): Promise<OffboardingCaseDoc | null> {
  await ensureMisconductIndexes()
  const db = await getMongoDb()
  const row = await db
    .collection<OffboardingCaseDoc>('hr_offboarding_cases')
    .findOne({ id }, { projection: { _id: 0 } })
  return row ?? null
}

export async function updateOffboardingCaseInMongo(
  id: string,
  patch: Partial<OffboardingCaseDoc>
): Promise<OffboardingCaseDoc | null> {
  await ensureMisconductIndexes()
  const db = await getMongoDb()
  const now = new Date().toISOString()
  const res = await db
    .collection<OffboardingCaseDoc>('hr_offboarding_cases')
    .findOneAndUpdate(
      { id },
      { $set: { ...patch, updated_at: now } },
      { returnDocument: 'after', projection: { _id: 0 } }
    )
  return res ?? null
}
