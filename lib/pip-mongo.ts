// ============================================================
// Performance Improvement Plan (PIP) Store (MongoDB `zivic_hr_portal`)
// Zero new Supabase 1 tables.
// Invariant: An employee qualifies for PIP ONLY if their monthly
// efficiency is strictly < 60% for 3 continuous months.
// ============================================================

import { randomUUID } from 'node:crypto'
import { getMongoDb } from '@/lib/mongodb'
import { bustCacheTags, cachedQuery, CACHE_TAGS } from '@/lib/vercel-cache'

export const PIP_EFFICIENCY_THRESHOLD =
  typeof process !== 'undefined' && Number(process.env?.HR_PIP_EFFICIENCY_THRESHOLD) > 0
    ? Number(process.env.HR_PIP_EFFICIENCY_THRESHOLD)
    : 60
export const PIP_REQUIRED_CONSECUTIVE_MONTHS =
  typeof process !== 'undefined' && Number(process.env?.HR_PIP_REQUIRED_MONTHS) > 0
    ? Math.round(Number(process.env.HR_PIP_REQUIRED_MONTHS))
    : 3

export type PipStatus = 'active' | 'completed_improved' | 'escalated_termination' | 'cancelled'

export interface PipMonthSnapshot {
  month: string // YYYY-MM
  efficiencyPct: number
}

export interface PipRecordDoc {
  id: string
  user_id: string
  employee_name: string
  employee_email: string
  manager_id: string | null
  initiated_by_id: string
  initiated_by_name: string
  qualifying_months: PipMonthSnapshot[]
  goals: string
  start_date: string
  end_date: string
  status: PipStatus
  outcome_notes?: string | null
  created_at: string
  updated_at: string
}

export function evaluatePipEligibility(months: PipMonthSnapshot[]): {
  eligible: boolean
  reason: string
  qualifyingMonths: PipMonthSnapshot[]
} {
  const sorted = [...months].sort((a, b) => a.month.localeCompare(b.month))
  const lastThree = sorted.slice(-PIP_REQUIRED_CONSECUTIVE_MONTHS)
  if (lastThree.length < PIP_REQUIRED_CONSECUTIVE_MONTHS) {
    return {
      eligible: false,
      reason: `Cannot initiate PIP: requires ${PIP_REQUIRED_CONSECUTIVE_MONTHS} consecutive months of efficiency below ${PIP_EFFICIENCY_THRESHOLD}% (only ${lastThree.length} month(s) recorded).`,
      qualifyingMonths: lastThree,
    }
  }
  const allBelow = lastThree.every((m) => m.efficiencyPct < PIP_EFFICIENCY_THRESHOLD)
  if (!allBelow) {
    const summary = lastThree.map((m) => `${m.month}: ${m.efficiencyPct}%`).join(', ')
    return {
      eligible: false,
      reason: `Cannot initiate PIP: employee efficiency is NOT below ${PIP_EFFICIENCY_THRESHOLD}% for 3 continuous months (${summary}).`,
      qualifyingMonths: lastThree,
    }
  }
  return {
    eligible: true,
    reason: `Eligible for PIP: 3 consecutive months below ${PIP_EFFICIENCY_THRESHOLD}%.`,
    qualifyingMonths: lastThree,
  }
}

const COL = 'hr_pip_records'
let indexesReady = false

async function ensureIndexes() {
  if (indexesReady) return
  try {
    const db = await getMongoDb()
    await db.collection(COL).createIndex({ id: 1 }, { unique: true })
    await db.collection(COL).createIndex({ user_id: 1, status: 1 })
    indexesReady = true
  } catch {
    // Non-fatal
  }
}

export async function listPipRecords(filter: {
  userId?: string
  managerId?: string
  all?: boolean
}): Promise<PipRecordDoc[]> {
  const key = ['mongo-pip', filter.all ? 'all' : 'scoped', filter.userId || '', filter.managerId || '']
  return cachedQuery(key, [CACHE_TAGS.MONGO_PIP], 300, async () => {
    await ensureIndexes()
    const db = await getMongoDb()
    const query: Record<string, unknown> = {}
    if (!filter.all) {
      if (filter.managerId && filter.userId) {
        query.$or = [{ user_id: filter.userId }, { manager_id: filter.managerId }]
      } else if (filter.userId) {
        query.user_id = filter.userId
      }
    }
    return db.collection<PipRecordDoc>(COL).find(query, { projection: { _id: 0 } }).sort({ created_at: -1 }).limit(100).toArray()
  })
}

export async function createPipRecord(params: {
  userId: string
  employeeName: string
  employeeEmail: string
  managerId: string | null
  initiatedById: string
  initiatedByName: string
  qualifyingMonths: PipMonthSnapshot[]
  goals: string
  startDate: string
  endDate: string
}): Promise<PipRecordDoc> {
  await ensureIndexes()
  const db = await getMongoDb()
  const now = new Date().toISOString()
  const doc: PipRecordDoc = {
    id: randomUUID(),
    user_id: params.userId,
    employee_name: params.employeeName,
    employee_email: params.employeeEmail.trim().toLowerCase(),
    manager_id: params.managerId,
    initiated_by_id: params.initiatedById,
    initiated_by_name: params.initiatedByName,
    qualifying_months: params.qualifyingMonths,
    goals: params.goals.trim(),
    start_date: params.startDate,
    end_date: params.endDate,
    status: 'active',
    created_at: now,
    updated_at: now,
  }
  await db.collection<PipRecordDoc>(COL).insertOne(doc)
  bustCacheTags(CACHE_TAGS.MONGO_PIP)
  return doc
}

export async function updatePipStatus(params: {
  id: string
  status: PipStatus
  outcomeNotes?: string | null
}): Promise<PipRecordDoc | null> {
  await ensureIndexes()
  const db = await getMongoDb()
  await db.collection<PipRecordDoc>(COL).updateOne(
    { id: params.id },
    {
      $set: {
        status: params.status,
        outcome_notes: params.outcomeNotes ?? null,
        updated_at: new Date().toISOString(),
      },
    }
  )
  bustCacheTags(CACHE_TAGS.MONGO_PIP)
  return db.collection<PipRecordDoc>(COL).findOne({ id: params.id }, { projection: { _id: 0 } })
}
