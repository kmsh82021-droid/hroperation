import PDFDocument from 'pdfkit'
import { escapeHtml } from '@/lib/security-utils'

export interface HolidayCalendarEntry {
  id?: string
  title: string
  event_date: string // YYYY-MM-DD
  event_end_date?: string | null // YYYY-MM-DD
  description?: string | null
}

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
]

function formatDisplayDate(iso: string): { dateText: string; weekday: string; monthName: string } {
  const [y, m, d] = iso.split('-').map(Number)
  const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1))
  const weekday = dt.toLocaleDateString('en-IN', { weekday: 'long', timeZone: 'UTC' })
  const monthName = MONTH_NAMES[(m || 1) - 1] ?? ''
  const dateText = `${String(d || 1).padStart(2, '0')} ${monthName.slice(0, 3)} ${y}`
  return { dateText, weekday, monthName }
}

function formatDateSpan(entry: HolidayCalendarEntry): { dateRange: string; dayLabel: string; monthName: string } {
  const start = formatDisplayDate(entry.event_date)
  if (entry.event_end_date && entry.event_end_date > entry.event_date) {
    const end = formatDisplayDate(entry.event_end_date)
    return {
      dateRange: `${start.dateText} – ${end.dateText}`,
      dayLabel: `${start.weekday.slice(0, 3)} – ${end.weekday.slice(0, 3)}`,
      monthName: start.monthName,
    }
  }
  return {
    dateRange: start.dateText,
    dayLabel: start.weekday,
    monthName: start.monthName,
  }
}

export function buildAnnualHolidayCalendarEmailHtml(params: {
  year: number
  employeeName: string
  holidays: HolidayCalendarEntry[]
  portalUrl?: string
}): { subject: string; html: string; text: string } {
  const { year, employeeName, holidays, portalUrl = 'https://zivicnexus.com/company' } = params
  const sorted = [...holidays].sort((a, b) => a.event_date.localeCompare(b.event_date))
  const firstName = (employeeName || 'Team Member').trim().split(' ')[0]

  const rowsHtml = sorted
    .map((h, idx) => {
      const span = formatDateSpan(h)
      const bg = idx % 2 === 1 ? '#f8fafc' : '#ffffff'
      return `
        <tr style="background:${bg};border-bottom:1px solid #e2e8f0;">
          <td style="padding:10px 12px;font-size:13px;font-weight:700;color:#0f172a;white-space:nowrap;">${escapeHtml(span.dateRange)}</td>
          <td style="padding:10px 12px;font-size:12.5px;color:#475569;white-space:nowrap;">${escapeHtml(span.dayLabel)}</td>
          <td style="padding:10px 12px;font-size:13px;font-weight:600;color:#c2410c;">
            ${escapeHtml(h.title)}
            ${h.description ? `<div style="font-size:11.5px;font-weight:400;color:#64748b;margin-top:2px;">${escapeHtml(h.description)}</div>` : ''}
          </td>
        </tr>
      `
    })
    .join('')

  const subject = `Zivic Nexus Official Holiday Calendar ${year} (${sorted.length} Paid Festive & National Holidays)`

  const html = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;padding:0;background:#f1f5f9;font-family:Arial,Helvetica,sans-serif;color:#0f172a;">
  <table width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f1f5f9;">
    <tr>
      <td align="center" style="padding:28px 14px;">
        <table width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:640px;background:#ffffff;border-radius:14px;overflow:hidden;border:1px solid #e2e8f0;">
          <tr>
            <td style="background:#0f172a;padding:24px 28px;border-bottom:4px solid #ea580c;">
              <div style="font-size:11px;font-weight:700;letter-spacing:1.4px;color:#fb923c;text-transform:uppercase;">ZIVIC NEXUS · HR OPERATIONS</div>
              <h1 style="margin:6px 0 4px;font-size:22px;color:#ffffff;">Official Holiday Calendar ${year}</h1>
              <p style="margin:0;font-size:13px;color:#cbd5e1;">Dedicated Annual Festive &amp; National Holiday Schedule</p>
            </td>
          </tr>
          <tr>
            <td style="padding:24px 28px;">
              <p style="margin:0 0 12px;font-size:14.5px;line-height:1.6;">
                Dear <strong>${escapeHtml(firstName)}</strong>,
              </p>
              <p style="margin:0 0 16px;font-size:13.5px;line-height:1.65;color:#334155;">
                Wishing you a wonderful, healthy, and productive <strong>${year}</strong>! Below is your official <strong>Zivic Nexus Holiday Calendar for ${year}</strong> (${sorted.length} declared festive &amp; national holidays).
              </p>
              <div style="background:#ecfdf5;border:1px solid #a7f3d0;border-left:4px solid #10b981;border-radius:8px;padding:12px 14px;margin:0 0 20px;font-size:12.5px;line-height:1.6;color:#065f46;">
                <strong>Separate From Your Leave Balance:</strong> All festive and national holidays listed below are <strong>100% paid company holidays</strong> and are <strong>NOT counted or deducted</strong> from your personal Casual, Holiday, or Medical leave allowance.
              </div>
              <table width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;border:1px solid #e2e8f0;border-radius:8px;overflow:hidden;">
                <thead>
                  <tr style="background:#0f172a;color:#ffffff;text-align:left;">
                    <th style="padding:10px 12px;font-size:11.5px;text-transform:uppercase;letter-spacing:0.6px;">Date</th>
                    <th style="padding:10px 12px;font-size:11.5px;text-transform:uppercase;letter-spacing:0.6px;">Day</th>
                    <th style="padding:10px 12px;font-size:11.5px;text-transform:uppercase;letter-spacing:0.6px;">Occasion / Holiday</th>
                  </tr>
                </thead>
                <tbody>
                  ${rowsHtml || `<tr><td colspan="3" style="padding:16px;text-align:center;color:#64748b;font-size:13px;">No company holidays configured for ${year} yet.</td></tr>`}
                </tbody>
              </table>
              <p style="margin:20px 0 0;font-size:12.5px;line-height:1.6;color:#475569;">
                A printable PDF copy of this calendar is attached to this email. You can also view live company holidays and your personal leave balance anytime on the Staff Portal:
                <a href="${escapeHtml(portalUrl)}/calendar" style="color:#ea580c;font-weight:700;text-decoration:none;">Open Company Calendar →</a>
              </p>
            </td>
          </tr>
          <tr>
            <td style="background:#f8fafc;padding:14px 28px;border-top:1px solid #e2e8f0;font-size:11.5px;color:#64748b;text-align:center;">
              Zivic Nexus · Standard Schedule: Mon–Sat, 9:00 AM – 6:00 PM IST (Flexible 9h; Weekly Off: Sunday)
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`

  const textLines = [
    `Zivic Nexus Official Holiday Calendar ${year}`,
    `Dear ${firstName},`,
    '',
    `Below are the ${sorted.length} declared Festive & National Holidays for ${year} (paid holidays separate from and NOT counted in your leave allowance):`,
    '',
    ...sorted.map((h) => {
      const span = formatDateSpan(h)
      return `- ${span.dateRange} (${span.dayLabel}): ${h.title}`
    }),
    '',
    `View online: ${portalUrl}/calendar`,
  ]

  return { subject, html, text: textLines.join('\n') }
}

export async function generateAnnualHolidayCalendarPdf(params: {
  year: number
  holidays: HolidayCalendarEntry[]
}): Promise<Buffer> {
  const { year, holidays } = params
  const sorted = [...holidays].sort((a, b) => a.event_date.localeCompare(b.event_date))

  return new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margin: 46,
      info: {
        Title: `Zivic Nexus Holiday Calendar ${year}`,
        Author: 'Zivic Nexus HR Operations',
        Subject: `Official Company Festive & National Holidays ${year}`,
      },
    })

    const chunks: Buffer[] = []
    doc.on('data', (c: Buffer) => chunks.push(c))
    doc.on('end', () => resolve(Buffer.concat(chunks)))
    doc.on('error', reject)

    const PAGE_W = 595.28
    const M_L = 46
    const CONTENT_W = PAGE_W - M_L * 2

    // Header banner
    doc.rect(0, 0, PAGE_W, 88).fill('#0F172A')
    doc.rect(0, 84, PAGE_W, 4).fill('#EA580C')
    doc
      .font('Helvetica-Bold')
      .fontSize(10)
      .fillColor('#FB923C')
      .text('ZIVIC NEXUS  |  HR OPERATIONS', M_L, 22)
    doc
      .font('Helvetica-Bold')
      .fontSize(20)
      .fillColor('#FFFFFF')
      .text(`Official Holiday Calendar — ${year}`, M_L, 38)
    doc
      .font('Helvetica')
      .fontSize(9.5)
      .fillColor('#CBD5E1')
      .text(
        `${sorted.length} Paid Festive & National Holidays  |  Separate From Personal Leave Allowance`,
        M_L,
        64
      )

    let y = 108

    // Non-deduction notice box
    doc.roundedRect(M_L, y, CONTENT_W, 40, 6).fill('#ECFDF5')
    doc.roundedRect(M_L, y, CONTENT_W, 40, 6).lineWidth(0.8).strokeColor('#10B981').stroke()
    doc
      .font('Helvetica-Bold')
      .fontSize(8.8)
      .fillColor('#065F46')
      .text('FESTIVE HOLIDAY POLICY:', M_L + 12, y + 8)
    doc
      .font('Helvetica')
      .fontSize(8.4)
      .fillColor('#065F46')
      .text(
        'All festive and national holidays listed below are paid company holidays and are NOT counted against or deducted from your Casual, Holiday, or Medical leave quota.',
        M_L + 12,
        y + 20,
        { width: CONTENT_W - 24 }
      )
    y += 54

    // Table header
    const col1 = 135
    const col2 = 115
    const col3 = CONTENT_W - col1 - col2

    const drawTableHeader = () => {
      doc.rect(M_L, y, CONTENT_W, 24).fill('#0F172A')
      doc.font('Helvetica-Bold').fontSize(8.5).fillColor('#FFFFFF')
      doc.text('DATE', M_L + 10, y + 8, { width: col1 - 14 })
      doc.text('DAY', M_L + col1 + 8, y + 8, { width: col2 - 12 })
      doc.text('HOLIDAY / OCCASION', M_L + col1 + col2 + 8, y + 8, { width: col3 - 14 })
      y += 24
    }

    drawTableHeader()

    for (let i = 0; i < sorted.length; i++) {
      const h = sorted[i]
      const span = formatDateSpan(h)
      const rowH = h.description ? 34 : 24
      if (y + rowH > 770) {
        doc.addPage({ size: 'A4', margin: 46 })
        y = 50
        drawTableHeader()
      }
      const bg = i % 2 === 1 ? '#F8FAFC' : '#FFFFFF'
      doc.rect(M_L, y, CONTENT_W, rowH).fill(bg)
      doc.rect(M_L, y, CONTENT_W, rowH).lineWidth(0.4).strokeColor('#CBD5E1').stroke()

      doc.font('Helvetica-Bold').fontSize(8.8).fillColor('#0F172A').text(span.dateRange, M_L + 10, y + 7, { width: col1 - 14 })
      doc.font('Helvetica').fontSize(8.5).fillColor('#475569').text(span.dayLabel, M_L + col1 + 8, y + 7, { width: col2 - 12 })
      doc.font('Helvetica-Bold').fontSize(8.8).fillColor('#C2410C').text(h.title, M_L + col1 + col2 + 8, y + 7, { width: col3 - 14 })
      if (h.description) {
        doc
          .font('Helvetica')
          .fontSize(7.6)
          .fillColor('#64748B')
          .text(h.description, M_L + col1 + col2 + 8, y + 19, { width: col3 - 14, ellipsis: true })
      }
      y += rowH
    }

    // Footer note
    y = Math.min(790, y + 20)
    doc
      .font('Helvetica')
      .fontSize(8)
      .fillColor('#64748B')
      .text(
        `Zivic Nexus · Mon-Sat, 9:00 AM - 6:00 PM IST (Flexible 9h Daily; Weekly Off: Sunday) · Portal: https://zivicnexus.com/company/calendar`,
        M_L,
        y,
        { width: CONTENT_W, align: 'center' }
      )

    doc.end()
  })
}
