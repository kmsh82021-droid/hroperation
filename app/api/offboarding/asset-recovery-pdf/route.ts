import { NextResponse, type NextRequest } from 'next/server'
import { getServerAccessContext } from '@/lib/rbac-server'
import { generateAssetRecoveryNoticePdf } from '@/lib/asset-recovery-pdf'
import { sendEmail } from '@/lib/email'
import { escapeHtml } from '@/lib/security-utils'

export const dynamic = 'force-dynamic'

const HR_ADMIN_LEVELS = new Set(['founder', 'admin', 'director', 'hr_admin'])

export async function POST(request: NextRequest) {
  const caller = await getServerAccessContext()
  if (!caller) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!HR_ADMIN_LEVELS.has(caller.access.accessLevel)) {
    return NextResponse.json(
      { error: 'Restricted to Founder, Admin, Director, or HR Admin.' },
      { status: 403 }
    )
  }

  const body = (await request.json().catch(() => ({}))) as {
    employee_name?: string
    employee_email?: string
    employee_id?: string
    role_title?: string
    absconding_start_date?: string
    asset_title?: string
    asset_serial_or_imei?: string
    asset_cost_inr?: number
    asset_issue_date?: string
    return_deadline_date?: string
    notices_sent_summary?: string
    send_email?: boolean
  }

  const employeeName = String(body.employee_name || '').trim()
  const employeeEmail = String(body.employee_email || '').trim().toLowerCase()
  const assetTitle = String(body.asset_title || '').trim()
  const assetCostInr = Math.max(0, Number(body.asset_cost_inr) || 0)

  if (!employeeName || !employeeEmail || !assetTitle) {
    return NextResponse.json(
      { error: 'employee_name, employee_email, and asset_title are required.' },
      { status: 400 }
    )
  }

  const deadlineDays =
    Number(process.env.HR_ASSET_RECOVERY_DEADLINE_DAYS) > 0
      ? Math.round(Number(process.env.HR_ASSET_RECOVERY_DEADLINE_DAYS))
      : 7
  const defaultDeadline = new Date(Date.now() + deadlineDays * 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
  const pdf = await generateAssetRecoveryNoticePdf({
    employeeName,
    employeeEmail,
    employeeId: body.employee_id ?? null,
    roleTitle: body.role_title ?? null,
    abscondingStartDate: body.absconding_start_date || new Date().toISOString().slice(0, 10),
    assetTitle,
    assetSerialOrImei: body.asset_serial_or_imei ?? null,
    assetCostInr,
    assetIssueDate: body.asset_issue_date ?? null,
    returnDeadlineDate: body.return_deadline_date || defaultDeadline,
    noticesSentSummary: body.notices_sent_summary ?? null,
  })

  if (body.send_email) {
    await sendEmail({
      to: employeeEmail,
      subject: `FINAL LEGAL DEMAND NOTICE (BNS §316(4)) — Return of Company Property (${assetTitle})`,
      html: `
        <div style="font-family:Segoe UI,Arial,sans-serif;max-width:600px;margin:0 auto;color:#111827;line-height:1.6;">
          <div style="background:#7f1d1d;color:#fff;padding:18px 22px;border-radius:10px 10px 0 0;">
            <h2 style="margin:0;font-size:17px;">FINAL LEGAL DEMAND NOTICE — Zivic Nexus</h2>
          </div>
          <div style="border:1px solid #e5e7eb;border-top:none;padding:22px;border-radius:0 0 10px 10px;">
            <p>Dear <strong>${escapeHtml(employeeName)}</strong>,</p>
            <p>Please find attached the formal <strong>Legal Demand Notice under BNS §316(4) &amp; §314</strong> regarding the unreturned company asset: <strong>${escapeHtml(assetTitle)}</strong> (Valued at ₹${Math.round(assetCostInr).toLocaleString('en-IN')}).</p>
            <p>You are required to return the asset or settle its replacement cost on or before <strong>${escapeHtml(body.return_deadline_date || defaultDeadline)}</strong> to avoid Police FIR and civil recovery proceedings.</p>
          </div>
        </div>
      `,
      attachments: [
        {
          filename: `Zivic_Nexus_Legal_Demand_Notice_BNS316_${employeeName.replace(/[^a-zA-Z0-9]+/g, '_')}.pdf`,
          content: pdf,
        },
      ],
    })
    return NextResponse.json({ success: true, emailed: true })
  }

  return new NextResponse(new Uint8Array(pdf), {
    status: 200,
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="Zivic_Nexus_Legal_Demand_Notice_BNS316_${employeeName.replace(/[^a-zA-Z0-9]+/g, '_')}.pdf"`,
      'Cache-Control': 'no-store',
    },
  })
}
