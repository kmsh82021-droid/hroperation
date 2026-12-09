import { NextResponse, type NextRequest } from 'next/server'
import { getServerAccessContext } from '@/lib/rbac-server'
import {
  getPayrollRunItemById,
  listPayrollRunItems,
  updatePayrollRunItemApproval,
  upsertPayrollRunItem,
} from '@/lib/payroll-run-mongo'
import { getSbiConfig } from '@/lib/sbi/sbi-client'

export const dynamic = 'force-dynamic'

const PAYROLL_ADMIN_LEVELS = new Set(['founder', 'admin', 'director', 'hr_admin', 'accounts'])

export async function GET(request: NextRequest) {
  const caller = await getServerAccessContext()
  if (!caller) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!PAYROLL_ADMIN_LEVELS.has(caller.access.accessLevel)) {
    return NextResponse.json(
      { error: 'Restricted to Founder, Admin, Director, HR Admin, or Accounts.' },
      { status: 403 }
    )
  }

  const month = new URL(request.url).searchParams.get('month')?.trim() || new Date().toISOString().slice(0, 7)
  const items = await listPayrollRunItems(month)
  const sbi = getSbiConfig()

  return NextResponse.json({
    month,
    items,
    sbiEnabled: sbi.enabled,
  })
}

export async function POST(request: NextRequest) {
  const caller = await getServerAccessContext()
  if (!caller) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!PAYROLL_ADMIN_LEVELS.has(caller.access.accessLevel)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const body = (await request.json().catch(() => ({}))) as {
    run_month?: string
    items?: Array<{
      user_id: string
      employee_name: string
      employee_email: string
      role_title: string
      offer_contracted_gross_inr: number
      offer_basic_inr: number
      offer_hra_inr: number
      offer_special_inr: number
      present_days: number
      working_days: number
      earned_gross_inr: number
      epf_employee_inr: number
      esic_employee_inr: number
      pt_inr: number
      tds_inr: number
      net_payable_inr: number
      bank_account_number: string
      ifsc_code: string
      consecutive_unapproved_absences?: number
    }>
  }

  const runMonth = String(body.run_month || '').trim()
  if (!/^\d{4}-\d{2}$/.test(runMonth) || !Array.isArray(body.items) || body.items.length === 0) {
    return NextResponse.json({ error: 'run_month (YYYY-MM) and non-empty items array required.' }, { status: 400 })
  }

  const autoHoldThreshold =
    Number(process.env.HR_PAYDAY_AUTOHOLD_ABSENT_DAYS) > 0
      ? Math.round(Number(process.env.HR_PAYDAY_AUTOHOLD_ABSENT_DAYS))
      : 3
  const saved = []
  for (const row of body.items) {
    const absStreak = Math.max(0, Number(row.consecutive_unapproved_absences) || 0)
    const shouldAutoHold = absStreak >= autoHoldThreshold
    const doc = await upsertPayrollRunItem({
      run_month: runMonth,
      user_id: row.user_id,
      employee_name: row.employee_name,
      employee_email: row.employee_email,
      role_title: row.role_title,
      offer_contracted_gross_inr: Number(row.offer_contracted_gross_inr) || 0,
      offer_basic_inr: Number(row.offer_basic_inr) || 0,
      offer_hra_inr: Number(row.offer_hra_inr) || 0,
      offer_special_inr: Number(row.offer_special_inr) || 0,
      present_days: Number(row.present_days) || 0,
      working_days: Number(row.working_days) || 26,
      earned_gross_inr: Number(row.earned_gross_inr) || 0,
      epf_employee_inr: Number(row.epf_employee_inr) || 0,
      esic_employee_inr: Number(row.esic_employee_inr) || 0,
      pt_inr: Number(row.pt_inr) || 0,
      tds_inr: Number(row.tds_inr) || 0,
      net_payable_inr: Number(row.net_payable_inr) || 0,
      bank_account_number: row.bank_account_number || '',
      ifsc_code: row.ifsc_code || '',
      consecutive_unapproved_absences: absStreak,
      auto_hold_reason: shouldAutoHold
        ? `Auto-held: ${absStreak} consecutive unapproved absences at month-end (Payday Buffer Guard).`
        : null,
      approval_status: shouldAutoHold ? 'hr_held' : 'pending_hr',
    })
    saved.push(doc)
  }

  return NextResponse.json({ success: true, run_month: runMonth, items: saved })
}

export async function PATCH(request: NextRequest) {
  const caller = await getServerAccessContext()
  if (!caller) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!PAYROLL_ADMIN_LEVELS.has(caller.access.accessLevel)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const body = (await request.json().catch(() => ({}))) as {
    id?: string
    action?: 'approve' | 'hold'
    note?: string
  }

  if (!body.id || !body.action || !['approve', 'hold'].includes(body.action)) {
    return NextResponse.json({ error: 'id and action (approve | hold) are required.' }, { status: 400 })
  }

  const existing = await getPayrollRunItemById(body.id)
  if (!existing) return NextResponse.json({ error: 'Payroll run item not found.' }, { status: 404 })
  if (existing.approval_status === 'disbursed') {
    return NextResponse.json({ error: 'Item has already been disbursed.' }, { status: 409 })
  }

  const updated = await updatePayrollRunItemApproval({
    id: body.id,
    approvalStatus: body.action === 'approve' ? 'hr_approved' : 'hr_held',
    approvedByName: caller.displayName,
    autoHoldReason: body.action === 'hold' ? body.note || 'Held by HR' : null,
  })

  return NextResponse.json({ success: true, item: updated })
}
