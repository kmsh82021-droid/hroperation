// ============================================================
// Intern Completion Certificate + Performance & Work Dossier PDF
// - Page 1: Official Internship Completion Certificate
//           (Awards Distinction & Excellence Honours if efficiency > 80%)
// - Page 2: Zivic Nexus Performance & Work Dossier (duration,
//           efficiency %, completed deliverables, signatory)
// ============================================================

import PDFDocument from 'pdfkit'

export interface InternDossierInput {
  internName: string
  employeeId?: string | null
  roleTitle: string
  department?: string | null
  startDate: string
  endDate: string
  overallEfficiencyPct: number
  presentDays: number
  completedTasks: string[]
  managerName?: string | null
  certificateRef?: string
}

const NAVY = '#0F172A'
const ORANGE = '#EA580C'
const GOLD = '#B45309'
const SLATE = '#334155'
const MUTED = '#64748B'
const BORDER = '#CBD5E1'

export async function generateInternCertificateAndDossierPdf(
  input: InternDossierInput
): Promise<Buffer> {
  const distinctionThreshold =
    typeof process !== 'undefined' && Number(process.env?.HR_INTERN_DISTINCTION_PCT) > 0
      ? Number(process.env.HR_INTERN_DISTINCTION_PCT)
      : 80
  const isDistinction = Number(input.overallEfficiencyPct) > distinctionThreshold
  const ref =
    input.certificateRef ||
    `ZN/INTERN/${new Date().toISOString().slice(0, 10).replace(/-/g, '')}/${Math.random()
      .toString(36)
      .slice(2, 6)
      .toUpperCase()}`

  return new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margin: 48,
      info: {
        Title: `Internship Certificate & Dossier - ${input.internName}`,
        Author: 'Zivic Nexus HR Operations',
      },
    })
    const chunks: Buffer[] = []
    doc.on('data', (c: Buffer) => chunks.push(c))
    doc.on('end', () => resolve(Buffer.concat(chunks)))
    doc.on('error', reject)

    const pageW = doc.page.width
    const contentW = pageW - 96

    // ── PAGE 1: OFFICIAL CERTIFICATE ─────────────────────────────
    doc.rect(24, 24, pageW - 48, doc.page.height - 48).lineWidth(2).strokeColor(NAVY).stroke()
    doc.rect(30, 30, pageW - 60, doc.page.height - 60).lineWidth(0.8).strokeColor(ORANGE).stroke()

    doc.font('Helvetica-Bold').fontSize(22).fillColor(NAVY).text('ZIVIC NEXUS', 48, 62, {
      width: contentW,
      align: 'center',
    })
    doc
      .font('Helvetica')
      .fontSize(9)
      .fillColor(ORANGE)
      .text('AI-ORIENTED DIGITAL PLATFORM & BUSINESS GROWTH ENGINE  |  LUCKNOW, INDIA', 48, 88, {
        width: contentW,
        align: 'center',
      })

    doc.moveTo(96, 112).lineTo(pageW - 96, 112).lineWidth(1).strokeColor(BORDER).stroke()

    doc
      .font('Helvetica-Bold')
      .fontSize(19)
      .fillColor(isDistinction ? GOLD : NAVY)
      .text(
        isDistinction
          ? 'CERTIFICATE OF INTERNSHIP COMPLETION WITH DISTINCTION'
          : 'CERTIFICATE OF INTERNSHIP COMPLETION',
        48,
        136,
        { width: contentW, align: 'center' }
      )

    if (isDistinction) {
      doc
        .roundedRect(pageW / 2 - 140, 186, 280, 24, 12)
        .fill('#FEF3C7')
        .strokeColor(GOLD)
        .lineWidth(0.8)
        .stroke()
      doc
        .font('Helvetica-Bold')
        .fontSize(9)
        .fillColor(GOLD)
        .text(
          `HONOURS COMMENDATION — ${Math.round(input.overallEfficiencyPct)}% VERIFIED EFFICIENCY`,
          pageW / 2 - 140,
          193,
          { width: 280, align: 'center' }
        )
    }

    const bodyStartY = isDistinction ? 236 : 208
    doc
      .font('Helvetica')
      .fontSize(11)
      .fillColor(SLATE)
      .text('This is to certify that', 48, bodyStartY, { width: contentW, align: 'center' })

    doc
      .font('Helvetica-Bold')
      .fontSize(20)
      .fillColor(NAVY)
      .text(input.internName, 48, bodyStartY + 24, { width: contentW, align: 'center' })

    if (input.employeeId) {
      doc
        .font('Helvetica')
        .fontSize(9.5)
        .fillColor(MUTED)
        .text(`Employee / Intern ID: ${input.employeeId}`, 48, bodyStartY + 50, {
          width: contentW,
          align: 'center',
        })
    }

    const bodyText =
      `has successfully completed their structured internship with Zivic Nexus as ${input.roleTitle}` +
      `${input.department ? ` in the ${input.department} Department` : ''} ` +
      `from ${input.startDate} to ${input.endDate}.`

    doc
      .font('Helvetica')
      .fontSize(11)
      .fillColor(SLATE)
      .text(bodyText, 64, bodyStartY + 78, { width: contentW - 32, align: 'center', lineGap: 5 })

    const praiseText = isDistinction
      ? `Throughout the engagement, ${input.internName} demonstrated exceptional dedication, technical ownership, and consistent hard work, achieving an outstanding verified efficiency score of ${Math.round(input.overallEfficiencyPct)}% (exceeding our 80% Distinction benchmark). We proudly award this Certificate of Distinction and strongly recommend ${input.internName} for future professional roles.`
      : `Throughout the engagement, ${input.internName} demonstrated sincere hard work, professionalism, and commitment to assigned deliverables under structured mentorship. We appreciate their contributions to Zivic Nexus and wish them every success in their future career.`

    doc
      .font('Helvetica')
      .fontSize(10.5)
      .fillColor(SLATE)
      .text(praiseText, 64, doc.y + 18, { width: contentW - 32, align: 'center', lineGap: 4.5 })

    // Footer Signature Block on Page 1
    const sigY = 660
    doc.font('Helvetica-Bold').fontSize(10).fillColor(NAVY).text('For Zivic Nexus', 64, sigY)
    doc.font('Helvetica-Bold').fontSize(9.5).fillColor(SLATE).text('AUTHORISED SIGNATORY', 64, sigY + 42)
    doc.font('Helvetica').fontSize(8.5).fillColor(MUTED).text('Human Resources & Proprietor', 64, sigY + 56)

    doc
      .font('Helvetica')
      .fontSize(8.5)
      .fillColor(MUTED)
      .text(`Certificate Ref: ${ref}`, pageW - 260, sigY + 42, { width: 196, align: 'right' })
      .text(`Issued On: ${new Date().toISOString().slice(0, 10)}`, pageW - 260, sigY + 56, {
        width: 196,
        align: 'right',
      })

    // ── PAGE 2: PERFORMANCE & WORK DOSSIER ───────────────────────
    doc.addPage({ size: 'A4', margin: 48 })
    doc.rect(0, 0, pageW, 64).fill(NAVY)
    doc.font('Helvetica-Bold').fontSize(14).fillColor('#FFFFFF').text('ZIVIC NEXUS — INTERN PERFORMANCE & WORK DOSSIER', 48, 24)

    let y = 86
    const metaRows: Array<[string, string]> = [
      ['Intern Name', input.internName],
      ['Intern ID', input.employeeId || 'N/A'],
      ['Role & Department', `${input.roleTitle}${input.department ? ` (${input.department})` : ''}`],
      ['Internship Duration', `${input.startDate} to ${input.endDate}`],
      ['Verified Present Days', `${input.presentDays} Days`],
      ['Overall Verified Efficiency', `${Math.round(input.overallEfficiencyPct)}%${isDistinction ? ' (DISTINCTION > 80%)' : ''}`],
      ['Reporting Manager', input.managerName || 'Assigned Mentor'],
      ['Dossier Reference', ref],
    ]

    for (const [k, v] of metaRows) {
      doc.rect(48, y, contentW, 22).lineWidth(0.5).strokeColor(BORDER).stroke()
      doc.font('Helvetica-Bold').fontSize(9).fillColor(NAVY).text(k, 56, y + 6, { width: 170 })
      doc.font('Helvetica').fontSize(9).fillColor(SLATE).text(v, 232, y + 6, { width: contentW - 192 })
      y += 22
    }

    y += 18
    doc.font('Helvetica-Bold').fontSize(11).fillColor(NAVY).text('KEY DELIVERABLES & WORK COMPLETED', 48, y)
    y += 18

    const tasks = input.completedTasks.length > 0
      ? input.completedTasks
      : ['Completed all assigned internship modules, daily deliverables, and mentor reviews.']

    for (let i = 0; i < Math.min(tasks.length, 20); i++) {
      doc
        .font('Helvetica')
        .fontSize(9.5)
        .fillColor(SLATE)
        .text(`${i + 1}. ${tasks[i]}`, 56, y, { width: contentW - 16, lineGap: 2.5 })
      y = doc.y + 6
      if (y > 740) break
    }

    doc
      .font('Helvetica')
      .fontSize(8)
      .fillColor(MUTED)
      .text(
        'This Performance & Work Dossier is electronically generated by Zivic Nexus HR Operations (zivicnexus.com/company).',
        48,
        785,
        { width: contentW, align: 'center' }
      )

    doc.end()
  })
}
