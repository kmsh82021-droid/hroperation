// ============================================================
// Monthly Payroll Run & Side-by-Side HR Approval Store (MongoDB)
// Stores Offer Letter snapshot next to Monthly Computed Payout
// so HR can verify & click Approve ("Okay") or Hold per employee
// before SBI payout executes.
// ============================================================

import { randomUUID } from 'node:crypto'
import { getMongoDb } from '@/lib/mongodb'

export type PayrollItemApprovalStatus =
  | 'pending_hr'
  | 'hr_approved'
  | 'hr_held'
  | 'disbursed'
  | 'cancelled'

export interface PayrollRunItemDoc {
  id: string
  run_month: string // YYYY-MM
  user_id: string
  employee_name: string
  employee_email: string
  role_title: string
  // Offer Letter Snapshot (Side-by-Side Comparison)
  offer_contracted_gross_inr: number
  offer_basic_inr: number
  offer_hra_inr: number
  offer_special_inr: number
  // Monthly Computed Payout
  present_days: number
  working_days: number
  earned_gross_inr: number
  epf_employee_inr: number
  esic_employee_inr: number
  pt_inr: number
  tds_inr: number
  net_payable_inr: number
  // Bank Details
  bank_account_number: string
  ifsc_code: string
  // Absconding / Payday Buffer Guard
  consecutive_unapproved_absences: number
  auto_hold_reason?: string | null
  // HR Approval & SBI Payout State
  approval_status: PayrollItemApprovalStatus
  approved_by_name?: string | null
  approved_at?: string | null
  sbi_client_ref_id?: string | null
  sbi_txn_id?: string | null
  sbi_utr?: string | null
  sbi_simulated?: boolean
  updated_at: string
}

const COL = 'hr_payroll_run_items'
let indexesReady = false

async function ensureIndexes() {
  if (indexesReady) return
  try {
    const db = await getMongoDb()
    await db.collection(COL).createIndex({ id: 1 }, { unique: true })
    await db.collection(COL).createIndex({ run_month: 1, user_id: 1 }, { unique: true })
    indexesReady = true
  } catch {
    // Non-fatal
  }
}

export async function listPayrollRunItems(runMonth: string): Promise<PayrollRunItemDoc[]> {
  await ensureIndexes()
  const db = await getMongoDb()
  return db
    .collection<PayrollRunItemDoc>(COL)
    .find({ run_month: runMonth })
    .sort({ employee_name: 1 })
    .toArray()
}

export async function getPayrollRunItemById(id: string): Promise<PayrollRunItemDoc | null> {
  await ensureIndexes()
  const db = await getMongoDb()
  return db.collection<PayrollRunItemDoc>(COL).findOne({ id })
}

export async function upsertPayrollRunItem(
  item: Omit<PayrollRunItemDoc, 'id' | 'updated_at'>
): Promise<PayrollRunItemDoc> {
  await ensureIndexes()
  const db = await getMongoDb()
  const now = new Date().toISOString()
  const existing = await db
    .collection<PayrollRunItemDoc>(COL)
    .findOne({ run_month: item.run_month, user_id: item.user_id })

  if (existing) {
    await db.collection<PayrollRunItemDoc>(COL).updateOne(
      { id: existing.id },
      { $set: { ...item, updated_at: now } }
    )
    return { ...existing, ...item, updated_at: now }
  }

  const doc: PayrollRunItemDoc = {
    ...item,
    id: randomUUID(),
    updated_at: now,
  }
  await db.collection<PayrollRunItemDoc>(COL).insertOne(doc)
  return doc
}

export async function updatePayrollRunItemApproval(params: {
  id: string
  approvalStatus: PayrollItemApprovalStatus
  approvedByName: string
  autoHoldReason?: string | null
  sbiClientRefId?: string | null
  sbiTxnId?: string | null
  sbiUtr?: string | null
  sbiSimulated?: boolean
}): Promise<PayrollRunItemDoc | null> {
  await ensureIndexes()
  const db = await getMongoDb()
  const now = new Date().toISOString()
  await db.collection<PayrollRunItemDoc>(COL).updateOne(
    { id: params.id },
    {
      $set: {
        approval_status: params.approvalStatus,
        approved_by_name: params.approvedByName,
        approved_at: now,
        ...(params.autoHoldReason !== undefined ? { auto_hold_reason: params.autoHoldReason } : {}),
        ...(params.sbiClientRefId ? { sbi_client_ref_id: params.sbiClientRefId } : {}),
        ...(params.sbiTxnId ? { sbi_txn_id: params.sbiTxnId } : {}),
        ...(params.sbiUtr !== undefined ? { sbi_utr: params.sbiUtr } : {}),
        ...(params.sbiSimulated !== undefined ? { sbi_simulated: params.sbiSimulated } : {}),
        updated_at: now,
      },
    }
  )
  return getPayrollRunItemById(params.id)
}
