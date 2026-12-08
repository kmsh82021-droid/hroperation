import { randomUUID } from 'node:crypto'
import { getMongoDb } from '@/lib/mongodb'

export type MisconductCaseStatus =
  | 'open'
  | 'resolved_returned'
  | 'resolved_leave'
  | 'resolved_resigned'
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
  misconduct_type: 'absconding_7_plus_days'
  misconduct_logged: true
  severity: 'serious'
  consecutive_absent_days: number
  absent_dates: string[]
  streak_start_date: string | null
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

let indexesReady = false

async function ensureMisconductIndexes() {
  if (indexesReady) return
  const db = await getMongoDb()
  await Promise.all([
    db.collection('hr_misconduct_records').createIndex({ id: 1 }, { unique: true }),
    db.collection('hr_misconduct_records').createIndex({ user_id: 1, status: 1 }),
    db.collection('hr_misconduct_records').createIndex({ manager_id: 1, status: 1 }),
    db.collection('hr_misconduct_records').createIndex({ created_at: -1 }),
  ])
  indexesReady = true
}

async function nextMisconductCode(): Promise<string> {
  const db = await getMongoDb()
  const res = await db
    .collection<{ _id: string; seq: number }>('hr_counters')
    .findOneAndUpdate(
      { _id: 'misconduct_case_seq' },
      { $inc: { seq: 1 } },
      { upsert: true, returnDocument: 'after' }
    )
  const seq = res?.seq ?? 1
  const year = new Date().getUTCFullYear()
  return `MISC-${year}-${String(seq).padStart(4, '0')}`
}

export async function listOpenMisconductCasesMap(): Promise<Map<string, MisconductRecordDoc>> {
  await ensureMisconductIndexes()
  const db = await getMongoDb()
  const rows = await db
    .collection<MisconductRecordDoc>('hr_misconduct_records')
    .find({ status: 'open' }, { projection: { _id: 0 } })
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
    (r) => r.manager_id === viewerId || (directReportIds ? directReportIds.has(r.user_id) : false)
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
    case_code: await nextMisconductCode(),
    user_id: input.userId,
    employee_name: input.employeeName,
    employee_email: input.employeeEmail,
    personal_email: input.personalEmail,
    department_id: input.departmentId,
    department_name: input.departmentName,
    manager_id: input.managerId,
    manager_name: input.managerName,
    manager_email: input.managerEmail,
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
  status: Exclude<MisconductCaseStatus, 'open'>
  resolutionNote: string
  resolvedByUserId?: string | null
  resolvedByName?: string | null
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
          updated_at: now,
        },
      },
      { returnDocument: 'after', projection: { _id: 0 } }
    )
  return res ?? null
}
