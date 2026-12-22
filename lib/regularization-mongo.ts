// ============================================================
// Attendance Regularization Store (MongoDB `zivic_hr_portal`)
// Zero new Supabase 1 tables. Tracks missed full/half-day
// regularizations, monthly per-role quota (n), manager approval,
// and misuse-as-leave -> misconduct flagging.
// ============================================================

import { randomUUID } from 'node:crypto'
import { getMongoDb } from '@/lib/mongodb'
import { bustCacheTags, cachedQuery, CACHE_TAGS } from '@/lib/vercel-cache'

export type RegularizationType = 'full_day' | 'half_day'
export type RegularizationStatus = 'pending' | 'approved' | 'rejected' | 'flagged_misuse'

export interface RegularizationRequestDoc {
  id: string
  user_id: string
  employee_name: string
  employee_email: string
  manager_id: string | null
  target_date: string // YYYY-MM-DD
  month_key: string // YYYY-MM
  type: RegularizationType
  reason: string
  status: RegularizationStatus
  reviewer_id?: string | null
  reviewer_name?: string | null
  reviewer_note?: string | null
  misconduct_case_id?: string | null
  created_at: string
  updated_at: string
}

const COL = 'hr_regularization_requests'

let indexesReady = false
async function ensureIndexes() {
  if (indexesReady) return
  try {
    const db = await getMongoDb()
    await db.collection(COL).createIndex({ id: 1 }, { unique: true })
    await db.collection(COL).createIndex({ user_id: 1, month_key: 1 })
    await db.collection(COL).createIndex({ manager_id: 1, status: 1 })
    indexesReady = true
  } catch {
    // Non-fatal
  }
}

export async function countMonthlyRegularizations(userId: string, monthKey: string): Promise<number> {
  await ensureIndexes()
  const db = await getMongoDb()
  return db.collection<RegularizationRequestDoc>(COL).countDocuments({
    user_id: userId,
    month_key: monthKey,
    status: { $in: ['pending', 'approved', 'flagged_misuse'] },
  })
}

export async function createRegularizationRequest(params: {
  userId: string
  employeeName: string
  employeeEmail: string
  managerId: string | null
  targetDate: string
  type: RegularizationType
  reason: string
  autoApproveBy?: { id: string; name: string } | null
}): Promise<RegularizationRequestDoc> {
  await ensureIndexes()
  const db = await getMongoDb()
  const now = new Date().toISOString()
  const doc: RegularizationRequestDoc = {
    id: randomUUID(),
    user_id: params.userId,
    employee_name: params.employeeName,
    employee_email: params.employeeEmail.trim().toLowerCase(),
    manager_id: params.managerId,
    target_date: params.targetDate,
    month_key: params.targetDate.slice(0, 7),
    type: params.type,
    reason: params.reason.trim(),
    status: params.autoApproveBy ? 'approved' : 'pending',
    ...(params.autoApproveBy
      ? {
          reviewer_id: params.autoApproveBy.id,
          reviewer_name: params.autoApproveBy.name,
          reviewer_note: 'Self-regularized (Authorized Leadership / HR / Manager Role)',
        }
      : {}),
    created_at: now,
    updated_at: now,
  }
  await db.collection<RegularizationRequestDoc>(COL).insertOne(doc)
  bustCacheTags(CACHE_TAGS.MONGO_REGULARIZATIONS)
  return doc
}

export async function listRegularizationRequests(filter: {
  userId?: string
  managerId?: string
  all?: boolean
  monthKey?: string
}): Promise<RegularizationRequestDoc[]> {
  const key = [
    'mongo-regularizations',
    filter.all ? 'all' : 'scoped',
    filter.userId || '',
    filter.managerId || '',
    filter.monthKey || '',
  ]
  return cachedQuery(key, [CACHE_TAGS.MONGO_REGULARIZATIONS], 120, async () => {
    await ensureIndexes()
    const db = await getMongoDb()
    const query: Record<string, unknown> = {}
    if (!filter.all) {
      if (filter.managerId && filter.userId) {
        query.$or = [{ user_id: filter.userId }, { manager_id: filter.managerId }]
      } else if (filter.managerId) {
        query.manager_id = filter.managerId
      } else if (filter.userId) {
        query.user_id = filter.userId
      }
    }
    if (filter.monthKey) query.month_key = filter.monthKey
    return db
      .collection<RegularizationRequestDoc>(COL)
      .find(query, { projection: { _id: 0 } })
      .sort({ created_at: -1 })
      .limit(200)
      .toArray()
  })
}

export async function getRegularizationById(id: string): Promise<RegularizationRequestDoc | null> {
  await ensureIndexes()
  const db = await getMongoDb()
  return db.collection<RegularizationRequestDoc>(COL).findOne({ id })
}

export async function updateRegularizationStatus(params: {
  id: string
  status: RegularizationStatus
  reviewerId: string
  reviewerName: string
  reviewerNote?: string | null
  misconductCaseId?: string | null
}): Promise<RegularizationRequestDoc | null> {
  await ensureIndexes()
  const db = await getMongoDb()
  const now = new Date().toISOString()
  await db.collection<RegularizationRequestDoc>(COL).updateOne(
    { id: params.id },
    {
      $set: {
        status: params.status,
        reviewer_id: params.reviewerId,
        reviewer_name: params.reviewerName,
        reviewer_note: params.reviewerNote ?? null,
        ...(params.misconductCaseId ? { misconduct_case_id: params.misconductCaseId } : {}),
        updated_at: now,
      },
    }
  )
  bustCacheTags(CACHE_TAGS.MONGO_REGULARIZATIONS)
  return getRegularizationById(params.id)
}
