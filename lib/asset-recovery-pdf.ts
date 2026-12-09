// ============================================================
// Legal Demand Notice & Police FIR Evidence Dossier PDF
// Bharatiya Nyaya Sanhita (BNS), 2023 §316(4) (Criminal Breach
// of Trust by Employee) & §314 (Dishonest Misappropriation)
// for Absconding / Terminated Employees Retaining Company Assets.
// ============================================================

import PDFDocument from 'pdfkit'

export interface AssetRecoveryNoticeInput {
  employeeName: string
  employeeEmail: string
  employeeId?: string | null
  roleTitle?: string | null
  abscondingStartDate: string
  assetTitle: string
  assetSerialOrImei?: string | null
  assetCostInr: number
  assetIssueDate?: string | null
  returnDeadlineDate: string
  noticesSentSummary?: string | null
}

export async function generateAssetRecoveryNoticePdf(
  input: AssetRecoveryNoticeInput
): Promise<Buffer> {
  const ref = `ZN/LEGAL/BNS316/${new Date().toISOString().slice(0, 10).replace(/-/g, '')}`

  return new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margin: 48,
      info: {
        Title: `Legal Demand Notice (BNS 316(4)) - ${input.employeeName}`,
        Author: 'Zivic Nexus Legal & HR Compliance',
      },
    })
    const chunks: Buffer[] = []
    doc.on('data', (c: Buffer) => chunks.push(c))
    doc.on('end', () => resolve(Buffer.concat(chunks)))
    doc.on('error', reject)

    const w = doc.page.width - 96

    doc.rect(0, 0, doc.page.width, 64).fill('#7F1D1D')
    doc
      .font('Helvetica-Bold')
      .fontSize(14)
      .fillColor('#FFFFFF')
      .text('FINAL LEGAL DEMAND NOTICE — RETURN OF COMPANY PROPERTY', 48, 22, { width: w })
    doc
      .font('Helvetica')
      .fontSize(8.5)
      .fillColor('#FECACA')
      .text(`Ref: ${ref}  |  Under Bharatiya Nyaya Sanhita (BNS), 2023 §316(4) & §314`, 48, 42, { width: w })

    let y = 84
    doc.font('Helvetica-Bold').fontSize(10).fillColor('#0F172A').text(`To: ${input.employeeName}`, 48, y)
    y += 15
    doc
      .font('Helvetica')
      .fontSize(9.5)
      .fillColor('#334155')
      .text(
        `Email: ${input.employeeEmail}${input.employeeId ? `  |  Employee ID: ${input.employeeId}` : ''}${
          input.roleTitle ? `  |  Role: ${input.roleTitle}` : ''
        }`,
        48,
        y,
        { width: w }
      )
    y = doc.y + 16

    const paras = [
      `1. UNAUTHORIZED ABSENCE & RETENTION OF ENTRUSTED COMPANY PROPERTY: You were entrusted with company-owned IT hardware (${input.assetTitle}${input.assetSerialOrImei ? `, Serial/IMEI: ${input.assetSerialOrImei}` : ''}) valued at Rs. ${Math.round(input.assetCostInr).toLocaleString('en-IN')}/- (issued on ${input.assetIssueDate || 'Joining/Onboarding'}) strictly for official duties at Zivic Nexus.`,
      `2. ABSCONDING RECORD: You have remained absent without authorized leave since ${input.abscondingStartDate} and have failed to return the entrusted company property despite prior written notices (${input.noticesSentSummary || 'Absconding & Return-to-Work notices sent to registered email'}).`,
      `3. FINAL DEMAND (7-DAY DEADLINE): You are hereby called upon to return the aforesaid company asset in intact working condition to the Zivic Nexus Information Technology Department (Lucknow) on or before ${input.returnDeadlineDate}, or remit the full replacement value of Rs. ${Math.round(input.assetCostInr).toLocaleString('en-IN')}/- to Zivic Nexus.`,
      `4. CRIMINAL & CIVIL CONSEQUENCES ON DEFAULT: Take notice that failure to comply by ${input.returnDeadlineDate} shall compel Zivic Nexus to: (a) lodge a formal First Information Report (FIR) with the jurisdictional Police Station in Lucknow under Section 316(4) (Criminal Breach of Trust by an Employee — punishable with imprisonment up to 7 years and fine) and Section 314 of the Bharatiya Nyaya Sanhita (BNS), 2023; (b) initiate civil recovery proceedings under the Indian Contract Act, 1872 for asset cost, data loss, and legal expenses; and (c) permanently record your status as Not Eligible for Rehire (NRE) and update applicable employment verification registries.`,
    ]

    for (const p of paras) {
      doc.font('Helvetica').fontSize(9.5).fillColor('#1E293B').text(p, 48, y, { width: w, lineGap: 3.5 })
      y = doc.y + 12
    }

    y += 20
    doc.font('Helvetica-Bold').fontSize(10).fillColor('#0F172A').text('For Zivic Nexus (Legal & HR Compliance)', 48, y)
    doc.font('Helvetica').fontSize(9).fillColor('#64748B').text('Authorised Signatory — Lucknow, Uttar Pradesh, India', 48, y + 36)

    doc.end()
  })
}
