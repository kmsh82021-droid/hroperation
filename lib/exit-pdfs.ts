import PDFDocument from 'pdfkit'
import { sanitizePdfText } from '@/lib/offer-letter-pdf'
import type { MisconductRecordDoc, OffboardingCaseDoc } from '@/lib/absconding-mongo'

export type ExitPdfType =
  | 'fnf_statement'
  | 'relieving_experience'
  | 'internship_certificate'
  | 'termination_order'

const NAVY = '#0F172A'
const ORANGE = '#EA580C'
const SLATE = '#1E293B'
const MUTED = '#64748B'
const BORDER = '#CBD5E1'
const LIGHT_BG = '#F8FAFC'
const EMERALD = '#059669'
const RED = '#DC2626'

const COMPANY_LEGAL = 'Zivic Nexus (Sole Proprietorship)'
const PROPRIETOR_NAME = 'Kumar Shaswat'
const PROPRIETOR_TITLE = 'Founder & Proprietor'
const COMPANY_ADDRESS =
  '568/390, Om Nagar, Kailashpuri, Alambagh, Lucknow - 226005, Uttar Pradesh, India'
const PORTAL_URL = 'https://zivicnexus.com/company'

function fmtRs(amount: number | undefined | null): string {
  const n = Math.round((Number(amount || 0) + Number.EPSILON) * 100) / 100
  return `Rs. ${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

function drawLetterhead(doc: PDFKit.PDFDocument, docTitle: string, refCode: string, issueDate: string) {
  doc.rect(0, 0, 595.28, 76).fill(NAVY)
  doc.rect(0, 76, 595.28, 4).fill(ORANGE)

  doc
    .font('Helvetica-Bold')
    .fontSize(18)
    .fillColor('#FFFFFF')
    .text('ZIVIC NEXUS', 48, 22)
  doc
    .font('Helvetica')
    .fontSize(8.5)
    .fillColor('#CBD5E1')
    .text(COMPANY_ADDRESS, 48, 44)
    .text(`Official Staff & Compliance Portal: ${PORTAL_URL}  |  contact@zivicnexus.com`, 48, 56)

  doc
    .font('Helvetica-Bold')
    .fontSize(9)
    .fillColor('#FDBA74')
    .text(`Ref: ${sanitizePdfText(refCode)}`, 360, 26, { width: 187, align: 'right' })
    .fillColor('#FFFFFF')
    .text(`Date: ${sanitizePdfText(issueDate)}`, 360, 42, { width: 187, align: 'right' })

  doc
    .font('Helvetica-Bold')
    .fontSize(13.5)
    .fillColor(NAVY)
    .text(sanitizePdfText(docTitle), 48, 102, { width: 499, align: 'center', underline: true })
}

function drawSignatoryAndFooter(doc: PDFKit.PDFDocument, startY: number) {
  const y = Math.min(startY, 710)
  doc
    .font('Helvetica-Bold')
    .fontSize(9.5)
    .fillColor(NAVY)
    .text(`For ${COMPANY_LEGAL}`, 48, y)
  doc
    .font('Helvetica-Bold')
    .fontSize(10)
    .fillColor(SLATE)
    .text(PROPRIETOR_NAME, 48, y + 34)
  doc
    .font('Helvetica')
    .fontSize(8.8)
    .fillColor(MUTED)
    .text(`${PROPRIETOR_TITLE} | Authorised Signatory`, 48, y + 48)
    .text('Lucknow, Uttar Pradesh, India', 48, y + 60)

  doc.moveTo(48, 785).lineTo(547, 785).lineWidth(0.5).strokeColor(BORDER).stroke()
  doc
    .font('Helvetica')
    .fontSize(7.8)
    .fillColor(MUTED)
    .text(
      `System-generated statutory HR record from ${PORTAL_URL} | Jurisdiction: Lucknow, Uttar Pradesh`,
      48,
      793,
      { width: 499, align: 'center' }
    )
}

export async function generateExitPdfBuffer(params: {
  type: ExitPdfType
  offboarding: OffboardingCaseDoc
  misconduct?: MisconductRecordDoc | null
}): Promise<Buffer> {
  const { type, offboarding: c, misconduct } = params
  const issueDate = new Date().toISOString().slice(0, 10)
  const empName = sanitizePdfText(c.employee_name)
  const empEmail = sanitizePdfText(c.employee_email)
  const roleTitle = sanitizePdfText(c.role_title || (c.track === 'internship' ? 'Intern' : 'Team Member'))
  const deptName = sanitizePdfText(c.department_name || 'General Operations')
  const joinedDate = sanitizePdfText(c.joined_date || 'As per Appointment Record')
  const lwd = sanitizePdfText(c.last_working_day)

  return new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 48 })
    const chunks: Buffer[] = []
    doc.on('data', (chunk: Buffer) => chunks.push(chunk))
    doc.on('end', () => resolve(Buffer.concat(chunks)))
    doc.on('error', reject)

    if (type === 'fnf_statement') {
      drawLetterhead(
        doc,
        'FULL & FINAL (F&F) STATUTORY SETTLEMENT STATEMENT',
        c.offboarding_code,
        issueDate
      )

      let y = 132
      doc.roundedRect(48, y, 499, 76, 6).fill(LIGHT_BG)
      doc.roundedRect(48, y, 499, 76, 6).lineWidth(0.7).strokeColor(BORDER).stroke()

      doc.font('Helvetica-Bold').fontSize(9).fillColor(NAVY)
      doc.text(`Employee / Intern: ${empName} (${empEmail})`, 60, y + 10)
      doc.font('Helvetica').fontSize(8.8).fillColor(SLATE)
      doc.text(`Designation & Dept: ${roleTitle}  |  ${deptName}`, 60, y + 25)
      doc.text(
        `Separation Type: ${sanitizePdfText(c.separation_type.toUpperCase())}  |  Last Working Day: ${lwd}`,
        60,
        y + 40
      )
      doc.text(
        `2-Working-Day Statutory F&F Target (Code on Wages §17(2)): ${sanitizePdfText(c.fnf_legal_deadline)}`,
        60,
        y + 55
      )

      y += 92
      const col1 = 359
      const col2 = 140
      doc.rect(48, y, col1, 22).fill(NAVY)
      doc.rect(48 + col1, y, col2, 22).fill(NAVY)
      doc.font('Helvetica-Bold').fontSize(9).fillColor('#FFFFFF')
      doc.text('Settlement Component / Statutory Reference', 56, y + 6.5)
      doc.text('Amount (INR)', 48 + col1, y + 6.5, { width: col2 - 10, align: 'right' })
      y += 22

      const f = c.fnf
      const rows: Array<{ label: string; amount: string; color?: string; bold?: boolean }> = [
        {
          label: `Base Pay Grade (${fmtRs(f.monthly_salary_inr)}/mo @ ${f.working_days_per_month} days = ${fmtRs(f.daily_rate_inr)}/day)`,
          amount: 'Reference',
          color: MUTED,
        },
        {
          label: ` (+) Earned Wages for Verified Attendance (${f.worked_days_current_month} worked days)`,
          amount: fmtRs(f.earned_wages_inr),
          color: EMERALD,
        },
        {
          label: ` (+) Unavailed Earned Leave Encashment (${f.unavailed_earned_leave_days} days — UP Shops Act §10(7))`,
          amount: fmtRs(f.leave_encashment_inr),
          color: EMERALD,
        },
      ]

      if ((f.notice_pay_in_lieu_inr ?? 0) > 0) {
        rows.push({
          label: ' (+) Employer Notice Pay in Lieu (UP Shops & Establishments Act §19)',
          amount: fmtRs(f.notice_pay_in_lieu_inr),
          color: EMERALD,
        })
      }
      if ((f.retrenchment_compensation_inr ?? 0) > 0) {
        rows.push({
          label: ' (+) Retrenchment Compensation (15 days/yr — Industrial Relations Code, 2020)',
          amount: fmtRs(f.retrenchment_compensation_inr),
          color: EMERALD,
        })
      }
      if ((f.gratuity_inr ?? 0) > 0) {
        rows.push({
          label: ' (+) Statutory Gratuity (Code on Social Security, 2020)',
          amount: fmtRs(f.gratuity_inr),
          color: EMERALD,
        })
      }

      rows.push(
        {
          label: ' (-) Employee Notice Shortfall Deduction (Capped at <= 15 days — UP Shops Act §20)',
          amount: `- ${fmtRs(f.notice_shortfall_deduction_inr)}`,
          color: f.notice_shortfall_deduction_inr > 0 ? RED : SLATE,
        },
        {
          label: ` (-) Unreturned / Damaged IT Hardware Asset Recovery (${f.unreturned_assets_count ?? 0} item(s))`,
          amount: `- ${fmtRs(f.unreturned_asset_deduction_inr ?? 0)}`,
          color: (f.unreturned_asset_deduction_inr ?? 0) > 0 ? RED : SLATE,
        },
        {
          label: ' (-) Other Authorized Statutory / Advance Recoveries',
          amount: `- ${fmtRs(f.other_deductions_inr)}`,
          color: f.other_deductions_inr > 0 ? RED : SLATE,
        },
        {
          label: 'NET PAYABLE TO EMPLOYEE / INTERN',
          amount: fmtRs(f.net_payable_inr),
          color: NAVY,
          bold: true,
        }
      )

      if ((f.recovery_balance_inr ?? 0) > 0) {
        rows.push({
          label: 'BALANCE RECOVERABLE BY COMPANY (UNRETURNED ASSET / SHORTFALL EXCESS)',
          amount: fmtRs(f.recovery_balance_inr),
          color: RED,
          bold: true,
        })
      }

      for (let i = 0; i < rows.length; i++) {
        const r = rows[i]
        const rh = 23
        doc.rect(48, y, 499, rh).fill(r.bold ? '#E2E8F0' : i % 2 === 1 ? LIGHT_BG : '#FFFFFF')
        doc.rect(48, y, col1, rh).lineWidth(0.5).strokeColor(BORDER).stroke()
        doc.rect(48 + col1, y, col2, rh).lineWidth(0.5).strokeColor(BORDER).stroke()
        doc
          .font(r.bold ? 'Helvetica-Bold' : 'Helvetica')
          .fontSize(8.5)
          .fillColor(r.color || SLATE)
          .text(sanitizePdfText(r.label), 55, y + 7, { width: col1 - 12 })
        doc.text(sanitizePdfText(r.amount), 48 + col1 + 4, y + 7, {
          width: col2 - 12,
          align: 'right',
        })
        y += rh
      }

      y += 16
      doc.font('Helvetica-Bold').fontSize(9.2).fillColor(NAVY).text('CLEARANCE & PAYOUT STATUS:', 48, y)
      y += 14
      doc.font('Helvetica').fontSize(8.7).fillColor(SLATE)
      doc.text(
        `1. Mandatory Knowledge Transfer (KT): ${c.kt_status === 'approved' ? `Approved by ${sanitizePdfText(c.kt_approved_by_name || 'Manager')}` : `Pending (Due ${sanitizePdfText(c.kt_deadline)})`}`,
        48,
        y
      )
      y += 14
      doc.text(
        `2. Company IT Assets (${sanitizePdfText(c.assigned_assets_note)}): ${c.checklist.assets_returned ? 'Returned & Cleared' : `Pending Return (Deadline ${sanitizePdfText(c.asset_return_deadline)})`}`,
        48,
        y,
        { width: 499 }
      )
      y = doc.y + 6
      doc.text(
        `3. Settlement Disbursal Status: ${f.fnf_status === 'paid' ? `PAID (Ref: ${sanitizePdfText(f.fnf_payout_ref || 'Recorded')})` : 'CALCULATED — Pending Disbursal upon Clearance'}`,
        48,
        y
      )

      drawSignatoryAndFooter(doc, doc.y + 38)
    } else if (type === 'relieving_experience') {
      drawLetterhead(
        doc,
        'RELIEVING CUM EXPERIENCE CERTIFICATE',
        c.offboarding_code,
        issueDate
      )

      let y = 148
      doc.font('Helvetica-Bold').fontSize(10.5).fillColor(NAVY).text('TO WHOMSOEVER IT MAY CONCERN', 48, y)
      y += 24

      const paragraphs = [
        `This is to certify that ${empName} (${empEmail}) was employed with ${COMPANY_LEGAL} as ${roleTitle} in the ${deptName} department from ${joinedDate} up to the close of working hours on ${lwd}.`,
        `Consequent upon separation (${sanitizePdfText(c.separation_type.replace(/_/g, ' '))}), ${empName} has completed mandatory Knowledge Transfer (KT) handover (${c.kt_status === 'approved' ? 'Verified & Approved' : 'Recorded'}) and departmental clearances, and stands formally relieved from all duties with Zivic Nexus effective ${lwd}.`,
        `During their tenure with Zivic Nexus, we found ${empName} to be professional, sincere, and diligent in executing assigned responsibilities. All perpetual Non-Disclosure and Intellectual Property obligations under the Appointment Agreement remain in effect.`,
        `We thank ${empName} for their contributions to Zivic Nexus and wish them continued success in all future career endeavors.`,
      ]

      doc.font('Helvetica').fontSize(10).fillColor(SLATE)
      for (const p of paragraphs) {
        doc.text(sanitizePdfText(p), 48, y, { width: 499, lineGap: 4, align: 'justify' })
        y = doc.y + 16
      }

      drawSignatoryAndFooter(doc, y + 36)
    } else if (type === 'internship_certificate') {
      drawLetterhead(
        doc,
        'INTERNSHIP COMPLETION CERTIFICATE',
        c.offboarding_code,
        issueDate
      )

      let y = 148
      doc.font('Helvetica-Bold').fontSize(10.5).fillColor(NAVY).text('TO WHOMSOEVER IT MAY CONCERN', 48, y)
      y += 24

      const paragraphs = [
        `This is to certify that ${empName} (${empEmail}) has successfully completed an industry internship engagement with ${COMPANY_LEGAL} in the capacity of ${roleTitle} (${deptName}) from ${joinedDate} to ${lwd}.`,
        `Throughout this structured learning and mentorship tenure, ${empName} actively contributed to practical project deliverables, demonstrated strong eagerness to learn, and completed required Knowledge Transfer and handover formalities.`,
        `We appreciate ${empName}'s dedication during the internship program and wish them the very best in their academic and professional pursuits.`,
      ]

      doc.font('Helvetica').fontSize(10).fillColor(SLATE)
      for (const p of paragraphs) {
        doc.text(sanitizePdfText(p), 48, y, { width: 499, lineGap: 4, align: 'justify' })
        y = doc.y + 16
      }

      drawSignatoryAndFooter(doc, y + 40)
    } else {
      // termination_order
      drawLetterhead(
        doc,
        'FORMAL TERMINATION ORDER & SERVICE SEPARATION NOTICE',
        c.offboarding_code,
        issueDate
      )

      let y = 142
      doc.font('Helvetica-Bold').fontSize(9.8).fillColor(NAVY)
      doc.text(`To: ${empName} (${empEmail})`, 48, y)
      doc.font('Helvetica').fontSize(9.2).fillColor(SLATE)
      doc.text(`Designation: ${roleTitle}  |  Department: ${deptName}`, 48, y + 15)
      y += 40

      const scnInfo = misconduct
        ? `Following Misconduct Case ${sanitizePdfText(misconduct.case_code)} (${sanitizePdfText(misconduct.misconduct_type.replace(/_/g, ' '))}), Show-Cause Notice issued on ${sanitizePdfText(misconduct.employee_scn_sent_at ? misconduct.employee_scn_sent_at.slice(0, 10) : issueDate)}${misconduct.inquiry_findings ? `, and recorded inquiry findings ("${sanitizePdfText(misconduct.inquiry_findings)}")` : ''}, `
        : ''

      const paragraphs = [
        `${scnInfo}your engagement with ${COMPANY_LEGAL} stands terminated effective ${lwd}. Portal credentials and internal system access have been deactivated as of the separation date.`,
        `Mandatory Return of Company Property & Knowledge Transfer: You are required to return all assigned company IT hardware and property (${sanitizePdfText(c.assigned_assets_note)}) on or before ${sanitizePdfText(c.asset_return_deadline)} and complete mandatory handover by ${sanitizePdfText(c.kt_deadline)}. In accordance with your signed terms, the full cost of any unreturned or damaged IT asset is recoverable from Full & Final dues.`,
        `Full & Final (F&F) Wages Settlement: In compliance with Section 17(2) of the Code on Wages, 2019, earned wages for verified days worked (${c.fnf.worked_days_current_month} days = ${fmtRs(c.fnf.earned_wages_inr)}) and applicable statutory credits less authorized deductions yield a calculated Net Payable of ${fmtRs(c.fnf.net_payable_inr)} (Target Settlement Date: ${sanitizePdfText(c.fnf_legal_deadline)}).`,
        `Perpetual Non-Disclosure (NDA), data deletion, and Intellectual Property obligations under your signed Appointment / Engagement Agreement remain strictly binding post-separation.`,
      ]

      doc.font('Helvetica').fontSize(9.6).fillColor(SLATE)
      for (const p of paragraphs) {
        doc.text(sanitizePdfText(p), 48, y, { width: 499, lineGap: 3.5, align: 'justify' })
        y = doc.y + 14
      }

      drawSignatoryAndFooter(doc, y + 28)
    }

    doc.end()
  })
}
