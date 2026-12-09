import { NextResponse, type NextRequest } from 'next/server'
import { getServerAccessContext } from '@/lib/rbac-server'
import { generateInternCertificateAndDossierPdf } from '@/lib/intern-dossier-pdf'
import { sendEmail } from '@/lib/email'
import { escapeHtml } from '@/lib/security-utils'

export const dynamic = 'force-dynamic'

const HR_ADMIN_LEVELS = new Set(['founder', 'admin', 'director', 'hr_admin'])

export async function POST(request: NextRequest) {
  const caller = await getServerAccessContext()
  if (!caller) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!HR_ADMIN_LEVELS.has(caller.access.accessLevel)) {
    return NextResponse.json({ error: 'Restricted to Founder / Admin / Director / HR Admin.' }, { status: 403 })
  }

  const body = (await request.json().catch(() => ({}))) as {
    intern_name?: string
    intern_email?: string
    employee_id?: string
    role_title?: string
    department?: string
    start_date?: string
    end_date?: string
    overall_efficiency_pct?: number
    present_days?: number
    completed_tasks?: string[]
    manager_name?: string
    send_email?: boolean
  }

  const internName = String(body.intern_name || '').trim()
  const roleTitle = String(body.role_title || 'Intern').trim()
  const startDate = String(body.start_date || '').trim()
  const endDate = String(body.end_date || new Date().toISOString().slice(0, 10)).trim()

  if (!internName || !startDate) {
    return NextResponse.json({ error: 'intern_name and start_date are required.' }, { status: 400 })
  }

  const eff = Math.max(0, Math.min(100, Number(body.overall_efficiency_pct) || 0))
  const pdf = await generateInternCertificateAndDossierPdf({
    internName,
    employeeId: body.employee_id ?? null,
    roleTitle,
    department: body.department ?? null,
    startDate,
    endDate,
    overallEfficiencyPct: eff,
    presentDays: Math.max(0, Number(body.present_days) || 0),
    completedTasks: Array.isArray(body.completed_tasks) ? body.completed_tasks : [],
    managerName: body.manager_name ?? caller.displayName,
  })

  if (body.send_email && body.intern_email) {
    const isDistinction = eff > 80
    await sendEmail({
      to: body.intern_email.trim().toLowerCase(),
      subject: isDistinction
        ? `Internship Completion Certificate (With Distinction!) & Performance Dossier — Zivic Nexus`
        : `Internship Completion Certificate & Performance Dossier — Zivic Nexus`,
      html: `
        <div style="font-family:Segoe UI,Arial,sans-serif;max-width:600px;margin:0 auto;color:#111827;line-height:1.6;">
          <div style="background:#0f172a;color:#fff;padding:18px 22px;border-radius:10px 10px 0 0;">
            <h2 style="margin:0;font-size:17px;">Congratulations, ${escapeHtml(internName)}!</h2>
          </div>
          <div style="border:1px solid #e5e7eb;border-top:none;padding:22px;border-radius:0 0 10px 10px;">
            <p>Thank you for your hard work and dedication during your internship as <strong>${escapeHtml(roleTitle)}</strong> (${escapeHtml(startDate)} to ${escapeHtml(endDate)}) at <strong>Zivic Nexus</strong>.</p>
            ${
              isDistinction
                ? `<p style="background:#fef3c7;border:1px solid #f59e0b;padding:10px 14px;border-radius:8px;color:#92400e;"><strong>Distinction Honours Awarded!</strong> Your verified efficiency of <strong>${Math.round(eff)}%</strong> exceeded our 80% excellence benchmark.</p>`
                : ''
            }
            <p>Please find attached your official <strong>Internship Completion Certificate &amp; Performance Work Dossier PDF</strong>.</p>
          </div>
        </div>
      `,
      attachments: [
        {
          filename: `Zivic_Nexus_Internship_Certificate_${internName.replace(/[^a-zA-Z0-9]+/g, '_')}.pdf`,
          content: pdf,
        },
      ],
    })
    return NextResponse.json({ success: true, emailed: true, distinction: isDistinction })
  }

  return new NextResponse(new Uint8Array(pdf), {
    status: 200,
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="Zivic_Nexus_Internship_Certificate_${internName.replace(/[^a-zA-Z0-9]+/g, '_')}.pdf"`,
      'Cache-Control': 'no-store',
    },
  })
}
