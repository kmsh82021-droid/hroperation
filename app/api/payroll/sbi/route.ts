import { NextResponse, type NextRequest } from 'next/server'
import { getServerAccessContext } from '@/lib/rbac-server'
import {
  getPayrollRunItemById,
  listPayrollRunItems,
  updatePayrollRunItemApproval,
} from '@/lib/payroll-run-mongo'
import {
  sbiBalanceEnquiry,
  sbiCancelPayment,
  sbiFileBasedPayment,
  sbiFormBasedPayment,
  sbiMisReport,
  sbiOtp,
  sbiStatusEnquiry,
} from '@/lib/sbi/sbi-client'

export const dynamic = 'force-dynamic'

const PAYOUT_ADMIN_LEVELS = new Set(['founder', 'admin', 'director', 'hr_admin', 'accounts'])

export async function POST(request: NextRequest) {
  const caller = await getServerAccessContext()
  if (!caller) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!PAYOUT_ADMIN_LEVELS.has(caller.access.accessLevel)) {
    return NextResponse.json(
      { error: 'Restricted to Founder, Admin, Director, HR Admin, or Accounts.' },
      { status: 403 }
    )
  }

  const body = (await request.json().catch(() => ({}))) as {
    action?: 'balance' | 'otp' | 'pay_single' | 'pay_batch' | 'status' | 'cancel' | 'mis'
    item_id?: string
    run_month?: string
    client_ref_id?: string
    reason?: string
    from_date?: string
    to_date?: string
    otp_action?: 'request' | 'verify'
    otp_ref_id?: string
    otp_code?: string
  }

  try {
    if (body.action === 'balance') {
      const data = await sbiBalanceEnquiry()
      return NextResponse.json({ success: true, data })
    }

    if (body.action === 'otp') {
      const data = await sbiOtp({
        action: body.otp_action === 'verify' ? 'verify' : 'request',
        purpose: 'MONTHLY_SALARY_PAYOUT',
        otpRefId: body.otp_ref_id,
        otpCode: body.otp_code,
      })
      return NextResponse.json({ success: true, data })
    }

    if (body.action === 'status' && body.client_ref_id) {
      const data = await sbiStatusEnquiry(body.client_ref_id)
      return NextResponse.json({ success: true, data })
    }

    if (body.action === 'cancel' && body.client_ref_id) {
      const data = await sbiCancelPayment(body.client_ref_id, body.reason || 'Cancelled by HR/Accounts')
      if (body.item_id) {
        await updatePayrollRunItemApproval({
          id: body.item_id,
          approvalStatus: 'cancelled',
          approvedByName: caller.displayName,
        })
      }
      return NextResponse.json({ success: true, data })
    }

    if (body.action === 'mis') {
      const today = new Date().toISOString().slice(0, 10)
      const data = await sbiMisReport(body.from_date || today, body.to_date || today)
      return NextResponse.json({ success: true, data })
    }

    if (body.action === 'pay_single' && body.item_id) {
      const item = await getPayrollRunItemById(body.item_id)
      if (!item) return NextResponse.json({ error: 'Payroll run item not found.' }, { status: 404 })
      if (item.approval_status !== 'hr_approved') {
        return NextResponse.json(
          { error: 'HR must explicitly Approve ("Okay") this employee payout before SBI disbursement.' },
          { status: 403 }
        )
      }
      const clientRefId = `ZN_${item.run_month.replace('-', '')}_${item.id.slice(0, 8).toUpperCase()}`
      const res = await sbiFormBasedPayment({
        clientRefId,
        beneficiaryName: item.employee_name,
        beneficiaryAccount: item.bank_account_number,
        beneficiaryIfsc: item.ifsc_code,
        amountInr: item.net_payable_inr,
        mode: item.net_payable_inr >= 200000 ? 'RTGS' : 'NEFT',
        narration: `Zivic Nexus Salary ${item.run_month}`,
        otpRefId: body.otp_ref_id,
        otpCode: body.otp_code,
      })
      const updated = await updatePayrollRunItemApproval({
        id: item.id,
        approvalStatus: res.status === 'SUCCESS' || res.status === 'INITIATED' ? 'disbursed' : 'hr_approved',
        approvedByName: caller.displayName,
        sbiClientRefId: clientRefId,
        sbiTxnId: res.sbiTxnId,
        sbiUtr: res.utrNumber,
        sbiSimulated: res.simulated,
      })
      return NextResponse.json({ success: true, payment: res, item: updated })
    }

    if (body.action === 'pay_batch' && body.run_month) {
      const allItems = await listPayrollRunItems(body.run_month)
      const approved = allItems.filter((i) => i.approval_status === 'hr_approved' && i.net_payable_inr > 0)
      if (approved.length === 0) {
        return NextResponse.json(
          { error: 'No HR-approved items ready for batch disbursement in this month.' },
          { status: 400 }
        )
      }
      const batchId = `ZN_BATCH_${body.run_month.replace('-', '')}_${Date.now()}`
      const instructions = approved.map((item) => ({
        clientRefId: `ZN_${item.run_month.replace('-', '')}_${item.id.slice(0, 8).toUpperCase()}`,
        beneficiaryName: item.employee_name,
        beneficiaryAccount: item.bank_account_number,
        beneficiaryIfsc: item.ifsc_code,
        amountInr: item.net_payable_inr,
        mode: (item.net_payable_inr >= 200000 ? 'RTGS' : 'NEFT') as 'RTGS' | 'NEFT',
        narration: `Zivic Nexus Salary ${item.run_month}`,
      }))
      const batchRes = await sbiFileBasedPayment(batchId, instructions)
      for (let i = 0; i < approved.length; i++) {
        const payRes = batchRes.items[i]
        if (payRes) {
          await updatePayrollRunItemApproval({
            id: approved[i].id,
            approvalStatus: 'disbursed',
            approvedByName: caller.displayName,
            sbiClientRefId: payRes.clientRefId,
            sbiTxnId: payRes.sbiTxnId,
            sbiUtr: payRes.utrNumber,
            sbiSimulated: payRes.simulated,
          })
        }
      }
      return NextResponse.json({ success: true, batch: batchRes })
    }

    return NextResponse.json({ error: 'Invalid action.' }, { status: 400 })
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'SBI payout operation failed.' },
      { status: 500 }
    )
  }
}
