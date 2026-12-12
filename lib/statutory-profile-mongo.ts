import { getMongoDb } from '@/lib/mongodb'
import type { TaxRegime } from '@/lib/statutory-india'
import { cachedQuery, bustCacheTags, CACHE_TAGS } from '@/lib/vercel-cache'

export interface EmployeeStatutoryProfileDoc {
  user_id: string
  father_spouse_name: string | null
  pan_number: string | null
  uan_number: string | null
  esic_ip_number: string | null
  bank_name: string | null
  bank_account_number: string | null
  ifsc_code: string | null
  work_state: string
  updated_at: string
}

export interface EmployeeTaxDeclarationDoc {
  user_id: string
  financial_year: string // e.g. '2026-27'
  tax_regime: TaxRegime
  hra_rent_annual_inr: number
  sec_80c_inr: number
  sec_80d_inr: number
  home_loan_interest_inr: number
  other_exemptions_inr: number
  updated_at: string
}

export function getCurrentIndianFinancialYear(date = new Date()): string {
  const ist = new Date(date.getTime() + 5.5 * 60 * 60 * 1000)
  const y = ist.getUTCFullYear()
  const m = ist.getUTCMonth() + 1 // 1..12
  const startYear = m >= 4 ? y : y - 1
  return `${startYear}-${String((startYear + 1) % 100).padStart(2, '0')}`
}

export function maskPan(pan: string | null | undefined): string {
  const clean = String(pan || '').trim().toUpperCase()
  if (!clean) return 'Not Provided'
  if (clean.length <= 4) return clean
  return `${'X'.repeat(clean.length - 4)}${clean.slice(-4)}`
}

export function maskBankAccount(acc: string | null | undefined): string {
  const clean = String(acc || '').replace(/\s+/g, '')
  if (!clean) return 'Not Provided'
  if (clean.length <= 4) return clean
  return `${'X'.repeat(Math.max(4, clean.length - 4))}${clean.slice(-4)}`
}

let indexesReady = false
async function ensureIndexes() {
  if (indexesReady) return
  const db = await getMongoDb()
  await Promise.all([
    db.collection('hr_employee_statutory_profiles').createIndex({ user_id: 1 }, { unique: true }),
    db
      .collection('hr_tax_declarations')
      .createIndex({ user_id: 1, financial_year: 1 }, { unique: true }),
  ])
  indexesReady = true
}

export async function getEmployeeStatutoryProfile(
  userId: string
): Promise<EmployeeStatutoryProfileDoc | null> {
  return cachedQuery(
    ['mongo-statutory-profile', userId],
    [CACHE_TAGS.MONGO_STATUTORY, CACHE_TAGS.USER_STATUTORY(userId)],
    300,
    async () => {
      await ensureIndexes()
      const db = await getMongoDb()
      const doc = await db
        .collection<EmployeeStatutoryProfileDoc>('hr_employee_statutory_profiles')
        .findOne({ user_id: userId }, { projection: { _id: 0 } })
      return doc ?? null
    }
  )
}

export async function upsertEmployeeStatutoryProfile(
  userId: string,
  input: Partial<Omit<EmployeeStatutoryProfileDoc, 'user_id' | 'updated_at'>>
): Promise<EmployeeStatutoryProfileDoc> {
  await ensureIndexes()
  const db = await getMongoDb()
  const existing = await getEmployeeStatutoryProfile(userId)
  const now = new Date().toISOString()

  const next: EmployeeStatutoryProfileDoc = {
    user_id: userId,
    father_spouse_name:
      input.father_spouse_name !== undefined
        ? input.father_spouse_name?.trim() || null
        : existing?.father_spouse_name ?? null,
    pan_number:
      input.pan_number !== undefined
        ? input.pan_number?.trim().toUpperCase() || null
        : existing?.pan_number ?? null,
    uan_number:
      input.uan_number !== undefined
        ? input.uan_number?.trim() || null
        : existing?.uan_number ?? null,
    esic_ip_number:
      input.esic_ip_number !== undefined
        ? input.esic_ip_number?.trim() || null
        : existing?.esic_ip_number ?? null,
    bank_name:
      input.bank_name !== undefined
        ? input.bank_name?.trim() || null
        : existing?.bank_name ?? null,
    bank_account_number:
      input.bank_account_number !== undefined
        ? input.bank_account_number?.replace(/\s+/g, '') || null
        : existing?.bank_account_number ?? null,
    ifsc_code:
      input.ifsc_code !== undefined
        ? input.ifsc_code?.trim().toUpperCase() || null
        : existing?.ifsc_code ?? null,
    work_state:
      input.work_state !== undefined
        ? input.work_state?.trim() || 'Uttar Pradesh'
        : existing?.work_state || 'Uttar Pradesh',
    updated_at: now,
  }

  await db
    .collection<EmployeeStatutoryProfileDoc>('hr_employee_statutory_profiles')
    .updateOne({ user_id: userId }, { $set: next }, { upsert: true })

  bustCacheTags(CACHE_TAGS.MONGO_STATUTORY, CACHE_TAGS.USER_STATUTORY(userId))

  return next
}

export async function getEmployeeTaxDeclaration(
  userId: string,
  financialYear = getCurrentIndianFinancialYear()
): Promise<EmployeeTaxDeclarationDoc | null> {
  return cachedQuery(
    ['mongo-tax-declaration', userId, financialYear],
    [CACHE_TAGS.MONGO_STATUTORY, CACHE_TAGS.USER_STATUTORY(userId)],
    300,
    async () => {
      await ensureIndexes()
      const db = await getMongoDb()
      const doc = await db
        .collection<EmployeeTaxDeclarationDoc>('hr_tax_declarations')
        .findOne({ user_id: userId, financial_year: financialYear }, { projection: { _id: 0 } })
      return doc ?? null
    }
  )
}

export async function upsertEmployeeTaxDeclaration(
  userId: string,
  input: {
    financial_year?: string
    tax_regime: TaxRegime
    hra_rent_annual_inr?: number
    sec_80c_inr?: number
    sec_80d_inr?: number
    home_loan_interest_inr?: number
    other_exemptions_inr?: number
  }
): Promise<EmployeeTaxDeclarationDoc> {
  await ensureIndexes()
  const db = await getMongoDb()
  const fy = input.financial_year?.trim() || getCurrentIndianFinancialYear()
  const now = new Date().toISOString()

  const doc: EmployeeTaxDeclarationDoc = {
    user_id: userId,
    financial_year: fy,
    tax_regime: input.tax_regime === 'old' ? 'old' : 'new',
    hra_rent_annual_inr: Math.max(0, Number(input.hra_rent_annual_inr) || 0),
    sec_80c_inr: Math.min(150000, Math.max(0, Number(input.sec_80c_inr) || 0)),
    sec_80d_inr: Math.max(0, Number(input.sec_80d_inr) || 0),
    home_loan_interest_inr: Math.min(200000, Math.max(0, Number(input.home_loan_interest_inr) || 0)),
    other_exemptions_inr: Math.max(0, Number(input.other_exemptions_inr) || 0),
    updated_at: now,
  }

  await db
    .collection<EmployeeTaxDeclarationDoc>('hr_tax_declarations')
    .updateOne(
      { user_id: userId, financial_year: fy },
      { $set: doc },
      { upsert: true }
    )

  bustCacheTags(CACHE_TAGS.MONGO_STATUTORY, CACHE_TAGS.USER_STATUTORY(userId))

  return doc
}
