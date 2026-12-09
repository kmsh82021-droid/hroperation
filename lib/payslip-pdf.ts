// ============================================================
// Enterprise UP Form-IX Monthly Wage Slip / Payslip PDF Generator
// Aligned with:
// - UP Code on Wages Rules, 2026 Rule 42 (Form-IX) & Code on Wages §50(3)
// - Reliance Jio / Nectar Infotel clean 2-column layout (with corrected
//   accounting: Employer Statutory Contributions kept separate from Gross)
// - DPDP Act, 2023 masking for PAN & Bank Account
// ============================================================

import PDFDocument from 'pdfkit'
import { sanitizePdfText } from '@/lib/offer-letter-pdf'
import type { StatutoryBreakdown } from '@/lib/statutory-india'

const NAVY = '#0F172A'
const ORANGE = '#EA580C'
const SLATE = '#1E293B'
const MUTED = '#64748B'
const BORDER = '#CBD5E1'
const LIGHT_BG = '#F8FAFC'
const EMERALD = '#059669'

const COMPANY_LEGAL = 'ZIVIC NEXUS (SOLE PROPRIETORSHIP)'
const COMPANY_ADDRESS =
  '568/390, Om Nagar, Kailashpuri, Alambagh, Lucknow - 226005, Uttar Pradesh, India'
const PORTAL_URL = 'https://zivicnexus.com/company'

function fmtRs(n: number | null | undefined): string {
  const v = Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100
  return `Rs. ${v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

export interface PayslipPdfInput {
  monthLabel: string // e.g. 'December 2026'
  monthKey: string // e.g. '2026-12'
  issueDate: string // YYYY-MM-DD
  employeeName: string
  employeeEmail: string
  employeeCode: string
  designation: string
  department: string
  joinedDate: string
  fatherSpouseName: string
  panMasked: string
  uanNumber: string
  esicNumber: string
  bankName: string
  bankAccountMasked: string
  ifscCode: string
  workState: string
  monthDays: number
  paidDays: number
  lopDays: number
  leaveBalanceDays: number
  utrReference?: string | null
  statutory: StatutoryBreakdown
}

export async function generatePayslipPdfBuffer(input: PayslipPdfInput): Promise<Buffer> {
  return new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 40 })
    const chunks: Buffer[] = []
    doc.on('data', (c: Buffer) => chunks.push(c))
    doc.on('end', () => resolve(Buffer.concat(chunks)))
    doc.on('error', reject)

    const W = 515.28 // A4 width 595.28 - 80 margins
    const X = 40

    // 1. Header Banner
    doc.rect(X, 36, W, 54).fill(NAVY)
    doc.rect(X, 90, W, 3).fill(ORANGE)
    doc
      .font('Helvetica-Bold')
      .fontSize(15)
      .fillColor('#FFFFFF')
      .text(COMPANY_LEGAL, X + 14, 46, { width: W - 28, align: 'center' })
    doc
      .font('Helvetica')
      .fontSize(8.2)
      .fillColor('#CBD5E1')
      .text(COMPANY_ADDRESS, X + 14, 66, { width: W - 28, align: 'center' })
      .text(`Portal: ${PORTAL_URL}  |  contact@zivicnexus.com`, X + 14, 77, {
        width: W - 28,
        align: 'center',
      })

    // 2. Title Bar (UP Form-IX Wage Slip)
    let y = 98
    doc.rect(X, y, W, 22).fill('#F1F5F9')
    doc.rect(X, y, W, 22).lineWidth(0.7).strokeColor(NAVY).stroke()
    doc
      .font('Helvetica-Bold')
      .fontSize(9.5)
      .fillColor(NAVY)
      .text(
        `PAYSLIP / WAGE SLIP (UP FORM-IX) FOR THE MONTH OF ${sanitizePdfText(input.monthLabel).toUpperCase()}`,
        X + 8,
        y + 6.5,
        { width: W - 16, align: 'center' }
      )
    y += 22

    // 3. Employee & Statutory Metadata Grid (2 Columns x 7 Rows)
    const halfW = W / 2
    const metaRows: Array<[string, string, string, string]> = [
      ['Employee Name', input.employeeName, 'Employee Code', input.employeeCode || '—'],
      ['Father / Spouse Name', input.fatherSpouseName || '—', 'PAN (Masked)', input.panMasked],
      ['Designation / Dept', `${input.designation} (${input.department})`, 'Month / Paid Days', `${input.monthDays} / ${input.paidDays}`],
      ['Date of Joining', input.joinedDate || '—', 'LOP / Absent Days', `${input.lopDays}`],
      ['EPF UAN No.', input.uanNumber || 'N/A', 'Leave Balance', `${input.leaveBalanceDays} Days`],
      ['ESIC IP No.', input.esicNumber || 'N/A', 'Tax Regime (§392)', input.statutory.taxRegime === 'old' ? 'Old Regime' : 'New Regime (Default)'],
      ['Bank & A/c (Masked)', `${input.bankName || '—'} · ${input.bankAccountMasked} (${input.ifscCode || '—'})`, 'Work State / Issue Date', `${input.workState} · ${input.issueDate}`],
    ]

    for (let i = 0; i < metaRows.length; i++) {
      const [l1, v1, l2, v2] = metaRows[i]
      const rh = 19
      doc.rect(X, y, W, rh).fill(i % 2 === 1 ? LIGHT_BG : '#FFFFFF')
      doc.rect(X, y, halfW, rh).lineWidth(0.5).strokeColor(BORDER).stroke()
      doc.rect(X + halfW, y, halfW, rh).lineWidth(0.5).strokeColor(BORDER).stroke()

      doc.font('Helvetica-Bold').fontSize(7.8).fillColor(MUTED).text(sanitizePdfText(l1), X + 6, y + 5.5, { width: 88 })
      doc.font('Helvetica').fontSize(8.1).fillColor(SLATE).text(sanitizePdfText(v1), X + 96, y + 5.5, { width: halfW - 102 })

      doc.font('Helvetica-Bold').fontSize(7.8).fillColor(MUTED).text(sanitizePdfText(l2), X + halfW + 6, y + 5.5, { width: 92 })
      doc.font('Helvetica').fontSize(8.1).fillColor(SLATE).text(sanitizePdfText(v2), X + halfW + 100, y + 5.5, { width: halfW - 106 })
      y += rh
    }

    y += 10

    // 4. Side-by-Side Earnings vs. Deductions Table (Part A vs Part C)
    const s = input.statutory
    doc.rect(X, y, halfW, 21).fill(NAVY)
    doc.rect(X + halfW, y, halfW, 21).fill(NAVY)
    doc.font('Helvetica-Bold').fontSize(8.8).fillColor('#FFFFFF')
    doc.text('A. GROSS EARNINGS', X + 8, y + 6)
    doc.text('AMOUNT (INR)', X + halfW - 88, y + 6, { width: 80, align: 'right' })
    doc.text('C. EMPLOYEE DEDUCTIONS', X + halfW + 8, y + 6)
    doc.text('AMOUNT (INR)', X + W - 88, y + 6, { width: 80, align: 'right' })
    y += 21

    const earningsRows: Array<[string, number]> = [
      ['Basic Pay + DA (>=50% Statutory Base)', s.basicPlusDaInr],
      ['House Rent Allowance (HRA)', s.hraInr],
      ['Special & Operational Allowance', s.specialAllowanceInr],
    ]
    const deductionRows: Array<[string, number]> = [
      ['Employee Provident Fund (EPF 12%)', s.epfEmployeeInr],
      ['Employee State Insurance (ESIC 0.75%)', s.esicEmployeeInr],
      ['Professional Tax (State PT)', s.professionalTaxInr],
      ['Income Tax TDS (u/s 392)', s.tdsMonthlyInr],
    ]

    const maxRows = Math.max(earningsRows.length, deductionRows.length)
    for (let i = 0; i < maxRows; i++) {
      const rh = 21
      const e = earningsRows[i]
      const d = deductionRows[i]
      doc.rect(X, y, W, rh).fill(i % 2 === 1 ? LIGHT_BG : '#FFFFFF')
      doc.rect(X, y, halfW, rh).lineWidth(0.5).strokeColor(BORDER).stroke()
      doc.rect(X + halfW, y, halfW, rh).lineWidth(0.5).strokeColor(BORDER).stroke()

      if (e) {
        doc.font('Helvetica').fontSize(8.3).fillColor(SLATE).text(sanitizePdfText(e[0]), X + 8, y + 6, { width: halfW - 96 })
        doc.text(fmtRs(e[1]), X + halfW - 88, y + 6, { width: 80, align: 'right' })
      }
      if (d) {
        doc.font('Helvetica').fontSize(8.3).fillColor(SLATE).text(sanitizePdfText(d[0]), X + halfW + 8, y + 6, { width: halfW - 96 })
        doc.text(fmtRs(d[1]), X + W - 88, y + 6, { width: 80, align: 'right' })
      }
      y += rh
    }

    // Totals Row
    doc.rect(X, y, W, 23).fill('#E2E8F0')
    doc.rect(X, y, halfW, 23).lineWidth(0.7).strokeColor(NAVY).stroke()
    doc.rect(X + halfW, y, halfW, 23).lineWidth(0.7).strokeColor(NAVY).stroke()
    doc.font('Helvetica-Bold').fontSize(8.8).fillColor(NAVY)
    doc.text('Total Gross Earnings (A)', X + 8, y + 7)
    doc.text(fmtRs(s.grossMonthlyInr), X + halfW - 88, y + 7, { width: 80, align: 'right' })
    doc.text('Total Deductions (C)', X + halfW + 8, y + 7)
    doc.text(fmtRs(s.totalEmployeeDeductionsInr), X + W - 88, y + 7, { width: 80, align: 'right' })
    y += 23

    // 5. Highlighted Net Payable Band (Part D = A - C)
    y += 8
    doc.rect(X, y, W, 42).fill('#ECFDF5')
    doc.rect(X, y, W, 42).lineWidth(1).strokeColor(EMERALD).stroke()
    doc.font('Helvetica-Bold').fontSize(10.5).fillColor(NAVY).text('D. NET PAYABLE (A - C):', X + 10, y + 8)
    doc
      .font('Helvetica-Bold')
      .fontSize(12)
      .fillColor(EMERALD)
      .text(fmtRs(s.netTakeHomeEstimateInr), X + W - 150, y + 7, { width: 140, align: 'right' })
    doc
      .font('Helvetica-Bold')
      .fontSize(8.5)
      .fillColor(SLATE)
      .text(`In Words: ${sanitizePdfText(s.netTakeHomeWords)}`, X + 10, y + 25, { width: W - 20 })
    y += 50

    // 6. Separate Informational Box: Part B Employer Statutory Contributions (Not Deducted from Gross)
    doc.rect(X, y, W, 46).fill(LIGHT_BG)
    doc.rect(X, y, W, 46).lineWidth(0.6).strokeColor(BORDER).stroke()
    doc
      .font('Helvetica-Bold')
      .fontSize(8.2)
      .fillColor(NAVY)
      .text('B. EMPLOYER STATUTORY CONTRIBUTIONS (INFORMATIONAL — NOT DEDUCTED FROM GROSS PAY)', X + 8, y + 6)
    doc
      .font('Helvetica')
      .fontSize(8)
      .fillColor(SLATE)
      .text(
        `Employer EPF (3.67%): ${fmtRs(s.epfEmployerInr)}  |  Employer EPS (8.33%): ${fmtRs(s.epsEmployerInr)}  |  EDLI + Admin: ${fmtRs(s.edliEmployerInr + s.epfAdminEmployerInr)}  |  Employer ESIC (3.25%): ${fmtRs(s.esicEmployerInr)}`,
        X + 8,
        y + 20,
        { width: W - 16 }
      )
    doc
      .font('Helvetica-Bold')
      .fontSize(8)
      .fillColor(MUTED)
      .text(
        `Total Employer Statutory Outlay (B): ${fmtRs(s.totalEmployerContribInr)}   |   Total Monthly CTC (A + B): ${fmtRs(s.totalCtcMonthlyInr)}${input.utrReference ? `   |   Bank UTR: ${sanitizePdfText(input.utrReference)}` : ''}`,
        X + 8,
        y + 33,
        { width: W - 16 }
      )
    y += 58

    // 7. System-Generated Legal Footer
    doc.moveTo(X, y).lineTo(X + W, y).lineWidth(0.5).strokeColor(BORDER).stroke()
    doc
      .font('Helvetica')
      .fontSize(8)
      .fillColor(MUTED)
      .text(
        'This is an electronically generated UP Form-IX Wage Slip (Code on Wages, 2019 §50(3) & UP Code on Wages Rules, 2026 Rule 42) and does not require a physical signature.',
        X,
        y + 8,
        { width: W, align: 'center' }
      )

    doc.end()
  })
}
