// ============================================================
// Enterprise Multi-Page Offer Cum Appointment Letter PDF Generator
// Generates an 8-9 page branded Zivic Nexus Offer Pack (matching
// enterprise corporate offer structure) using pdfkit — zero external
// browser dependencies, attaches directly to Lark Mail SMTP emails
// and serves downloadable Draft / Countersigned PDFs on demand.
// ============================================================

import fs from 'node:fs'
import path from 'node:path'
import PDFDocument from 'pdfkit'
import type { OfferAcceptanceRecord } from '@/lib/offers-d1'

function sanitizePdfMeetUrl(raw: string | null | undefined): string | null {
  const trimmed = String(raw || '').trim()
  if (!trimmed) return null
  try {
    const parsed = new URL(trimmed)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.toString() : null
  } catch {
    return null
  }
}

// ── Brand Palette ────────────────────────────────────────────
const NAVY = '#0F172A'
const DARK_BG = '#0B1120'
const ORANGE = '#EA580C'
const ORANGE_LIGHT = '#FFF7ED'
const ORANGE_BORDER = '#FDBA74'
const RED = '#DC2626'
const EMERALD = '#059669'
const EMERALD_BG = '#ECFDF5'
const EMERALD_BORDER = '#6EE7B7'
const SLATE_TEXT = '#1E293B'
const MUTED = '#64748B'
const LIGHT_BG = '#F8FAFC'
const BORDER = '#CBD5E1'
const ROW_ALT = '#F1F5F9'

// ── Company Legal Constants (Env-overridable) ────────────────
const COMPANY_NAME = process.env.COMPANY_LEGAL_NAME?.trim() || 'Zivic Nexus'
const COMPANY_LEGAL = process.env.COMPANY_LEGAL_ENTITY?.trim() || 'Zivic Nexus (Sole Proprietorship)'
const PROPRIETOR_NAME = process.env.COMPANY_PROPRIETOR_NAME?.trim() || 'Kumar Shaswat'
const PROPRIETOR_TITLE = process.env.COMPANY_PROPRIETOR_TITLE?.trim() || 'Founder & Proprietor'
const COMPANY_ADDRESS =
  '568/390, Om Nagar, Kailashpuri, Alambagh, Lucknow - 226005, Uttar Pradesh, India'
const COMPANY_EMAIL = 'founder@team.zivicnexus.com'
const COMPANY_SUPPORT_EMAIL = 'contact@zivicnexus.com'
const COMPANY_WEBSITE = 'https://zivicnexus.com'
const PORTAL_URL = 'https://company.zivicnexus.com'

// ── Helpers ──────────────────────────────────────────────────

/**
 * Standard PDF Helvetica uses WinAnsi encoding which lacks U+20B9 (₹), ✓, →, etc.
 * Sanitize every dynamic string so no garbled glyph ever appears in any PDF viewer.
 */
export function sanitizePdfText(input: string | null | undefined): string {
  if (!input) return ''
  return String(input)
    .replace(/₹\s*/g, 'Rs. ')
    .replace(/✓|✔|✅/g, '[Verified]')
    .replace(/→/g, '->')
    .replace(/←/g, '<-')
    .replace(/•|·/g, ' - ')
    .replace(/—/g, ' - ')
    .replace(/–/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2026/g, '...')
    // Strip remaining characters outside printable Latin-1 / newlines
    .replace(/[^\x09\x0A\x0D\x20-\x7E\xA0-\xFF]/g, '')
    .trim()
}

/**
 * Convert a non-negative integer into Indian numbering words (Lakh / Crore).
 */
export function numberToIndianWords(num: number): string {
  const n = Math.round(Math.max(0, Number(num) || 0))
  if (n === 0) return 'Zero Only'

  const ones = [
    '',
    'One',
    'Two',
    'Three',
    'Four',
    'Five',
    'Six',
    'Seven',
    'Eight',
    'Nine',
    'Ten',
    'Eleven',
    'Twelve',
    'Thirteen',
    'Fourteen',
    'Fifteen',
    'Sixteen',
    'Seventeen',
    'Eighteen',
    'Nineteen',
  ]
  const tens = [
    '',
    '',
    'Twenty',
    'Thirty',
    'Forty',
    'Fifty',
    'Sixty',
    'Seventy',
    'Eighty',
    'Ninety',
  ]

  const twoDigits = (x: number): string => {
    if (x === 0) return ''
    if (x < 20) return ones[x]
    const t = Math.floor(x / 10)
    const o = x % 10
    return o ? `${tens[t]} ${ones[o]}` : tens[t]
  }

  const threeDigits = (x: number): string => {
    const h = Math.floor(x / 100)
    const rem = x % 100
    const parts: string[] = []
    if (h > 0) parts.push(`${ones[h]} Hundred`)
    if (rem > 0) parts.push(twoDigits(rem))
    return parts.join(' ')
  }

  const parts: string[] = []
  const crore = Math.floor(n / 10000000)
  const lakh = Math.floor((n % 10000000) / 100000)
  const thousand = Math.floor((n % 100000) / 1000)
  const rest = n % 1000

  if (crore > 0) parts.push(`${twoDigits(crore)} Crore`)
  if (lakh > 0) parts.push(`${twoDigits(lakh)} Lakh`)
  if (thousand > 0) parts.push(`${twoDigits(thousand)} Thousand`)
  if (rest > 0) parts.push(threeDigits(rest))

  return `${parts.join(' ')} Only`
}

function formatInr(amount: number): string {
  const n = Math.round(Number(amount) || 0)
  return `Rs. ${n.toLocaleString('en-IN')}/-`
}

function formatDateLong(isoOrYmd: string | null | undefined): string {
  if (!isoOrYmd) return 'As Mutually Agreed'
  const d = new Date(isoOrYmd.includes('T') ? isoOrYmd : `${isoOrYmd}T00:00:00+05:30`)
  if (Number.isNaN(d.getTime())) return sanitizePdfText(isoOrYmd)
  return d.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  })
}

function formatDateShort(isoOrYmd: string | null | undefined): string {
  if (!isoOrYmd) return ''
  const d = new Date(isoOrYmd.includes('T') ? isoOrYmd : `${isoOrYmd}T00:00:00+05:30`)
  if (Number.isNaN(d.getTime())) return sanitizePdfText(isoOrYmd)
  return d.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  })
}

function formatIstTimestamp(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return sanitizePdfText(iso)
  return `${d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
    timeZone: 'Asia/Kolkata',
  })} IST`
}

function loadPublicAsset(filename: string): Buffer | null {
  try {
    const full = path.join(process.cwd(), 'public', filename)
    if (fs.existsSync(full)) {
      return fs.readFileSync(full)
    }
  } catch {
    // Non-fatal fallback
  }
  return null
}

export function buildOfferRef(offer: Pick<OfferAcceptanceRecord, 'id' | 'offer_ref' | 'created_at'>): string {
  if (offer.offer_ref && offer.offer_ref.trim()) return sanitizePdfText(offer.offer_ref)
  const d = new Date(offer.created_at || Date.now())
  const yyyy = d.getUTCFullYear()
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0')
  const dd = String(d.getUTCDate()).padStart(2, '0')
  const code = (offer.id || '0000').replace(/[^a-zA-Z0-9]/g, '').slice(0, 6).toUpperCase()
  return `ZN/OFFER/${yyyy}${mm}${dd}/${code}`
}

export function getOfferExpiryIso(offer: Pick<OfferAcceptanceRecord, 'expires_at' | 'created_at'>): string {
  if (offer.expires_at) return offer.expires_at
  const base = new Date(offer.created_at || Date.now())
  base.setDate(base.getDate() + 10)
  return base.toISOString()
}

// ── Main PDF Generator ───────────────────────────────────────

export interface OfferItAssetInfo {
  title: string
  description?: string | null
  costInr?: number
  collectionDate: string
  collectionLocation?: string | null
}

export async function generateOfferLetterPdf(
  offer: OfferAcceptanceRecord,
  itAsset?: OfferItAssetInfo | null
): Promise<Buffer> {
  const logoBuf = loadPublicAsset('zivic-logo-pdf.png') || loadPublicAsset('logo.png')
  const stampBuf = loadPublicAsset('zivic-stamp-signature.png')

  const candidateName = sanitizePdfText(offer.candidate_name) || 'Candidate'
  const candidateEmail = sanitizePdfText(offer.candidate_email)
  const candidatePhone = sanitizePdfText(offer.candidate_phone)
  const roleTitle = sanitizePdfText(offer.role_title)
  const track = sanitizePdfText(offer.track || 'Internship')
  const rawDept = sanitizePdfText(offer.department || '')
  const department = rawDept && rawDept.toLowerCase() !== 'general' ? rawDept : ''
  const location = sanitizePdfText(offer.joining_location || offer.location || 'Lucknow / Hybrid')
  const duration = sanitizePdfText(offer.duration)
  const probationDays = Math.max(
    0,
    Number(offer.probation_period_days ?? (track.toLowerCase().includes('intern') ? 0 : 90))
  )
  const probationNoticeDays = Math.max(0, Number(offer.probation_notice_days ?? 15))
  const monthlyRegularizations = Math.max(0, Number(offer.monthly_regularizations ?? 2))
  const basicPct = Math.max(50, Math.min(100, Number(offer.basic_pct ?? 50)))
  const hraPct = Math.max(0, Math.min(100 - basicPct, Number(offer.hra_pct ?? 25)))
  const specialPct = Math.max(0, 100 - basicPct - hraPct)
  const rawTimings = (offer.work_timings || '').trim()
  const isLegacyDefaultTimings =
    !rawTimings || /10:00\s*AM\s*[-–—]\s*6:30\s*PM/i.test(rawTimings)
  const workTimings = sanitizePdfText(
    isLegacyDefaultTimings
      ? 'Mon-Sat, 9:00 AM - 6:00 PM IST (incl. 45m + 30m breaks; Flex Hours post-probation >90% eff.)'
      : rawTimings
  )
  const leaveClauses = sanitizePdfText(offer.leave_clauses)
  const jobTerms = sanitizePdfText(offer.terms_conditions)
  const offerRef = buildOfferRef(offer)
  const issueDateLong = formatDateLong(offer.created_at)
  const issueDateShort = formatDateShort(offer.created_at)
  const expiryIso = getOfferExpiryIso(offer)
  const expiryDateLong = formatDateLong(expiryIso)
  const joiningDateLong = formatDateLong(offer.joined_date)
  const lastWorkingDateLong = offer.last_working_date ? formatDateLong(offer.last_working_date) : ''
  const onboardingDateLong = offer.onboarding_date ? formatDateLong(offer.onboarding_date) : ''
  const onboardingTime = sanitizePdfText(offer.onboarding_time || '')
  const onboardingMeetLink = sanitizePdfText(sanitizePdfMeetUrl(offer.onboarding_meet_link) || '')
  const issuedMs = new Date(offer.created_at || Date.now()).getTime()
  const expiryMs = new Date(expiryIso).getTime()
  const validDays =
    !Number.isNaN(issuedMs) && !Number.isNaN(expiryMs) && expiryMs > issuedMs
      ? Math.max(1, Math.round((expiryMs - issuedMs) / (24 * 60 * 60 * 1000)))
      : 10

  const monthlySalary = Math.max(0, Number(offer.monthly_salary) || 0)
  const annualSalary = monthlySalary * 12
  const dailyHours = Math.max(1, Number(offer.daily_target_hours) || 9)
  const workingDays = Math.max(1, Number(offer.working_days_per_month) || 26)
  const dailyPay = monthlySalary > 0 ? Math.round(monthlySalary / workingDays) : 0
  const hourlyPay = monthlySalary > 0 ? Math.round(monthlySalary / workingDays / dailyHours) : 0
  const noticeDays = Math.max(0, Number(offer.notice_period_days ?? 15))
  const casualLeaves = Math.max(0, Number(offer.casual_leaves) || 0)
  const holidayLeaves = Math.max(0, Number(offer.holiday_leaves) || 0)
  const medicalLeaves = Math.max(0, Number(offer.medical_leaves) || 0)
  const totalLeaves = casualLeaves + holidayLeaves + medicalLeaves
  const isInternship = track.toLowerCase().includes('intern')
  const isUnpaid = monthlySalary <= 0
  const docTitle = isInternship
    ? 'INTERNSHIP OFFER CUM ENGAGEMENT LETTER'
    : 'OFFER CUM APPOINTMENT LETTER'

  const PAGE_W = 595.28
  const PAGE_H = 841.89
  const M_L = 46
  const M_R = 46
  const CONTENT_W = PAGE_W - M_L - M_R
  const FOOTER_Y = 782
  const SAFE_BOTTOM_Y = 758

  // Track section label for running headers on every page
  const pageMeta: Array<{ style: 'cover' | 'welcome' | 'title' | 'formal'; sectionLabel: string }> = []

  return new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margin: 0,
      bufferPages: true,
      info: {
        Title: `${docTitle} - ${candidateName} (${roleTitle})`,
        Author: `${PROPRIETOR_NAME}, ${COMPANY_NAME}`,
        Subject: `Official Offer Letter - ${offerRef}`,
        Creator: 'Zivic Nexus HR Operations Platform',
      },
    })

    const chunks: Buffer[] = []
    doc.on('data', (c: Buffer) => chunks.push(c))
    doc.on('end', () => resolve(Buffer.concat(chunks)))
    doc.on('error', reject)

    // Helper: start a new page and register its header/footer style
    function addTrackedPage(style: 'cover' | 'welcome' | 'title' | 'formal', sectionLabel: string) {
      if (pageMeta.length > 0) {
        doc.addPage({ size: 'A4', margin: 0 })
      }
      pageMeta.push({ style, sectionLabel })
    }

    // Helper: draw the dark gradient-like top corporate banner (Pages 2 & 3)
    function drawWelcomeBanner(title: string, subtitle: string) {
      doc.save()
      doc.rect(0, 0, PAGE_W, 88).clip()
      doc.rect(0, 0, PAGE_W, 88).fill(NAVY)
      // Accent diagonal ribbon
      doc.polygon([0, 88], [PAGE_W, 88], [PAGE_W, 82], [0, 82]).fill(ORANGE)
      doc.circle(PAGE_W - 75, 22, 58).fillOpacity(0.14).fill(ORANGE)
      doc.circle(PAGE_W - 25, 68, 42).fillOpacity(0.14).fill('#38BDF8')
      doc.fillOpacity(1)
      doc.restore()

      if (logoBuf) {
        try {
          doc.roundedRect(PAGE_W - 118, 16, 72, 52, 8).fill('#FFFFFF')
          doc.image(logoBuf, PAGE_W - 112, 22, { fit: [60, 40], align: 'center', valign: 'center' })
        } catch {
          // ignore
        }
      }

      doc
        .font('Helvetica-Bold')
        .fontSize(17)
        .fillColor('#FFFFFF')
        .text(title, M_L, 22, { width: CONTENT_W - 95 })
      doc
        .font('Helvetica')
        .fontSize(9.5)
        .fillColor('#FDBA74')
        .text(subtitle, M_L, 46, { width: CONTENT_W - 95 })
    }

    // Helper: draw Jio-style section strip bar (Navy left fading into Orange accent)
    function drawSectionStrip(y: number, label: string): number {
      doc.rect(M_L, y, CONTENT_W, 20).fill(NAVY)
      doc.rect(M_L + CONTENT_W - 90, y, 90, 20).fill(ORANGE)
      doc.polygon(
        [M_L + CONTENT_W - 108, y + 20],
        [M_L + CONTENT_W - 90, y],
        [M_L + CONTENT_W - 90, y + 20]
      ).fill(ORANGE)
      doc
        .font('Helvetica-Bold')
        .fontSize(9.5)
        .fillColor('#FFFFFF')
        .text(label, M_L + 10, y + 5, { width: CONTENT_W - 20 })
      return y + 28
    }

    // Helper: draw stamp + signatory block cleanly
    function drawProprietorStampBlock(x: number, y: number, compact = false): number {
      doc
        .font('Helvetica')
        .fontSize(compact ? 8.5 : 9.5)
        .fillColor(SLATE_TEXT)
        .text(compact ? 'For Zivic Nexus' : 'Sincerely yours,', x, y)
      let curY = y + (compact ? 12 : 14)
      if (!compact) {
        doc.font('Helvetica-Bold').fontSize(9.5).fillColor(NAVY).text(`For ${COMPANY_NAME}`, x, curY)
        curY += 14
      }
      if (stampBuf) {
        try {
          const w = compact ? 102 : 122
          const h = compact ? 68 : 81
          doc.image(stampBuf, x - 4, curY, { fit: [w, h] })
          curY += h + 4
        } catch {
          curY += 32
        }
      } else {
        curY += 32
      }
      doc
        .font('Helvetica-Bold')
        .fontSize(compact ? 8.5 : 9)
        .fillColor(NAVY)
        .text('AUTHORISED SIGNATORY', x, curY)
      curY += 11
      doc
        .font('Helvetica')
        .fontSize(compact ? 8 : 8.5)
        .fillColor(MUTED)
        .text(`${PROPRIETOR_NAME} - ${PROPRIETOR_TITLE}`, x, curY)
      return curY + 14
    }

    // =====================================================================
    // PAGE 1 — EXECUTIVE BRAND COVER PAGE
    // =====================================================================
    addTrackedPage('cover', 'Cover')

    // White top header with brand lockup & geometric accents
    doc.rect(0, 0, PAGE_W, 120).fill('#FFFFFF')
    if (logoBuf) {
      try {
        doc.image(logoBuf, M_L, 26, { fit: [82, 56] })
      } catch {
        // ignore
      }
    }
    doc
      .font('Helvetica-Bold')
      .fontSize(18)
      .fillColor(NAVY)
      .text('ZIVIC NEXUS', M_L + 92, 34)
    doc
      .font('Helvetica')
      .fontSize(8.5)
      .fillColor(ORANGE)
      .text('AI-ORIENTED DIGITAL PLATFORM & BUSINESS GROWTH ENGINE', M_L + 92, 57)

    // Top-right origami geometric triangles (Jio cover homage in Zivic palette)
    doc.polygon([PAGE_W - 95, 0], [PAGE_W, 0], [PAGE_W, 75]).fill(NAVY)
    doc.polygon([PAGE_W - 60, 0], [PAGE_W, 0], [PAGE_W - 15, 58]).fill(ORANGE)
    doc.polygon([PAGE_W - 120, 0], [PAGE_W - 85, 0], [PAGE_W - 95, 42]).fill('#CBD5E1')

    // Thin fiery orange accent bar separating header and hero
    doc.rect(0, 114, PAGE_W, 4).fill(ORANGE)

    // Full-bleed Midnight AI Network Hero Canvas (y = 118 to 590)
    const heroY = 118
    const heroH = 472
    doc.rect(0, heroY, PAGE_W, heroH).fill(DARK_BG)

    // Subtle atmospheric radial glow circles (clipped strictly to hero canvas)
    doc.save()
    doc.rect(0, heroY, PAGE_W, heroH).clip()
    doc.circle(130, 260, 170).fillOpacity(0.11).fill(ORANGE)
    doc.circle(475, 445, 195).fillOpacity(0.1).fill(RED)
    doc.circle(315, 340, 130).fillOpacity(0.06).fill('#38BDF8')
    doc.fillOpacity(1)

    // Procedural AI Neural Constellation Graph across the dark hero
    const nodes: Array<[number, number, number, string]> = [
      [58, 175, 3.5, '#F97316'],
      [142, 158, 2.5, '#38BDF8'],
      [230, 195, 4.0, '#F59E0B'],
      [345, 162, 3.0, '#F97316'],
      [455, 188, 4.2, '#38BDF8'],
      [540, 165, 3.0, '#F97316'],
      [95, 275, 3.0, '#38BDF8'],
      [185, 255, 5.0, '#F97316'],
      [410, 250, 4.5, '#F59E0B'],
      [518, 285, 3.5, '#38BDF8'],
      [72, 475, 3.5, '#F97316'],
      [175, 515, 4.2, '#F59E0B'],
      [290, 495, 3.2, '#38BDF8'],
      [415, 520, 4.8, '#F97316'],
      [525, 470, 3.5, '#F59E0B'],
      [115, 558, 2.5, '#38BDF8'],
      [350, 555, 3.0, '#F97316'],
      [485, 552, 2.8, '#38BDF8'],
    ]
    const edges: Array<[number, number]> = [
      [0, 1], [1, 2], [2, 3], [3, 4], [4, 5],
      [0, 6], [1, 7], [2, 7], [3, 8], [4, 8], [5, 9], [6, 7], [8, 9],
      [10, 11], [11, 12], [12, 13], [13, 14],
      [10, 15], [11, 15], [12, 16], [13, 16], [13, 17], [14, 17],
      [6, 10], [9, 14],
    ]
    doc.lineWidth(0.75)
    for (const [a, b] of edges) {
      doc
        .strokeColor('#475569')
        .strokeOpacity(0.42)
        .moveTo(nodes[a][0], nodes[a][1])
        .lineTo(nodes[b][0], nodes[b][1])
        .stroke()
    }
    doc.strokeOpacity(1)
    for (const [nx, ny, r, color] of nodes) {
      doc.circle(nx, ny, r * 2.4).fillOpacity(0.18).fill(color)
      doc.circle(nx, ny, r).fillOpacity(0.95).fill(color)
    }
    doc.fillOpacity(1)
    doc.restore()

    // Centered Hero Card Text Overlay
    doc
      .roundedRect(M_L + 120, 286, CONTENT_W - 240, 22, 11)
      .fillOpacity(0.2)
      .fill(ORANGE)
      .fillOpacity(1)
    doc
      .roundedRect(M_L + 120, 286, CONTENT_W - 240, 22, 11)
      .lineWidth(0.8)
      .strokeColor('#F97316')
      .stroke()
    doc
      .font('Helvetica-Bold')
      .fontSize(8.5)
      .fillColor('#FDBA74')
      .text('OFFICIAL OFFER & WELCOME PACK', M_L + 120, 293, {
        width: CONTENT_W - 240,
        align: 'center',
      })

    doc
      .font('Helvetica-Bold')
      .fontSize(26)
      .fillColor('#FFFFFF')
      .text('AUTOMATE EVERYTHING.', M_L, 326, { width: CONTENT_W, align: 'center' })
    doc
      .font('Helvetica-Bold')
      .fontSize(26)
      .fillColor('#F97316')
      .text('GROW WITHOUT LIMITS.', M_L, 358, { width: CONTENT_W, align: 'center' })

    doc
      .font('Helvetica')
      .fontSize(10.5)
      .fillColor('#CBD5E1')
      .text(
        'AI-Oriented B2B & B2C Digital Marketplace  -  Digital Presence  -  AI Lead Discovery\nDeep AI Business Calculator  -  Intelligent Client-to-Vendor Matching',
        M_L + 24,
        402,
        { width: CONTENT_W - 48, align: 'center', lineGap: 4 }
      )

    // Prepared for ribbon inside hero
    doc
      .roundedRect(M_L + 70, 452, CONTENT_W - 140, 34, 8)
      .fillOpacity(0.12)
      .fill('#FFFFFF')
      .fillOpacity(1)
    doc
      .font('Helvetica')
      .fontSize(8.5)
      .fillColor('#94A3B8')
      .text('PREPARED EXCLUSIVELY FOR', M_L + 70, 458, { width: CONTENT_W - 140, align: 'center' })
    doc
      .font('Helvetica-Bold')
      .fontSize(11)
      .fillColor('#FFFFFF')
      .text(`${candidateName}  |  ${roleTitle}`, M_L + 70, 470, {
        width: CONTENT_W - 140,
        align: 'center',
      })

    // Bottom White Welcome Section (y = 590 to 842)
    doc.rect(0, 590, PAGE_W, PAGE_H - 590).fill('#FFFFFF')

    // Bottom-left geometric accent shards (Jio Page 1 motif — clean clearance above footer)
    doc.polygon([0, 590], [118, 590], [56, 688], [0, 646]).fill(ORANGE)
    doc.polygon([0, 662], [84, 718], [32, 768], [0, 752]).fill(NAVY)
    doc.polygon([76, 642], [140, 684], [94, 738]).fill('#E2E8F0')
    doc.polygon([105, 728], [156, 756], [116, 772]).fill('#F97316')

    doc
      .font('Helvetica-Bold')
      .fontSize(31)
      .fillColor(NAVY)
      .text('Welcome to Zivic Nexus', 175, 650, { width: PAGE_W - 210, align: 'right' })
    doc
      .font('Helvetica-Bold')
      .fontSize(12.5)
      .fillColor(ORANGE)
      .text('A step towards building the AI-powered future', 175, 692, {
        width: PAGE_W - 210,
        align: 'right',
      })
    doc
      .font('Helvetica')
      .fontSize(9)
      .fillColor(MUTED)
      .text(`Offer Reference: ${offerRef}`, 175, 718, { width: PAGE_W - 210, align: 'right' })

    // =====================================================================
    // PAGE 2 — PERSONAL WELCOME LETTER & 3-STEP ONBOARDING ROADMAP
    // =====================================================================
    addTrackedPage('welcome', 'Welcome')
    drawWelcomeBanner(
      'Ushering in an AI-Powered Business Revolution',
      'Automating Growth. Empowering Businesses. Freeing Clients.'
    )

    let y = 118
    doc.font('Helvetica-Bold').fontSize(11).fillColor(NAVY).text(`Dear ${candidateName},`, M_L, y)
    y += 22

    const welcomeParas = [
      'We are delighted to welcome you to the Zivic Nexus family!',
      `Zivic Nexus is on an ambitious mission to transform how businesses grow and how clients experience services across India. Following your application and interaction with our team, it gives us immense pleasure to offer you the role of ${roleTitle} (${track})${department ? ` in our ${department} team` : ' at Zivic Nexus'}.`,
      'As a fast-moving, AI-first technology company, every single team member at Zivic Nexus directly shapes live products, automation pipelines, and real customer outcomes. You are not joining as a passive spectator - you are joining as a builder.',
    ]
    for (const p of welcomeParas) {
      doc.font('Helvetica').fontSize(10).fillColor(SLATE_TEXT).text(p, M_L, y, {
        width: CONTENT_W,
        lineGap: 4,
      })
      y = doc.y + 12
    }

    // 3-Step Roadmap Box (dynamically sized so wrapped copy never overlaps or clips)
    y += 6
    const roadTop = y
    const steps = [
      {
        num: '1',
        title: `Accept Digitally & Reply to ${COMPANY_SUPPORT_EMAIL} (Within ${validDays} Days)`,
        desc: `Sign via your Offer Portal link AND send a mandatory confirmation email to ${COMPANY_SUPPORT_EMAIL} on or before ${expiryDateLong} stating: "I accept this offer in my full consciousness and agree to all terms, conditions, and company compliances." You must also include your Full Name, Application Email, and Phone Number used during your internship/full-time application submission.`,
      },
      {
        num: '2',
        title: itAsset?.title
          ? `IT Asset Collection (Before HR Onboarding — ${formatDateLong(itAsset.collectionDate)})`
          : 'IT Assets & Staff Portal Verification',
        desc: itAsset?.title
          ? `Collect your assigned company IT asset(s) from the Information Technology Department on ${formatDateLong(itAsset.collectionDate)}${
              itAsset.collectionLocation ? ` at ${sanitizePdfText(itAsset.collectionLocation)}` : ''
            }: ${sanitizePdfText(itAsset.title)}${
              itAsset.description ? ` (${sanitizePdfText(itAsset.description)})` : ''
            }${
              itAsset.costInr && itAsset.costInr > 0
                ? ` | Asset Value: Rs. ${Math.round(itAsset.costInr).toLocaleString('en-IN')}`
                : ''
            }. Mandatory Responsibility Clause: All company assets remain Zivic Nexus property and are your full personal responsibility; mandatory 100% full-cost recovery applies in case of theft, loss, or damage, and if any assigned IT asset is not collected/returned to the Information Technology Department prior to offboarding, the full asset amount shall be automatically deducted from your Full & Final (F&F) settlement (with any remaining balance legally recoverable). Also complete Staff Portal (${PORTAL_URL}) Face ID, Work Address (requires Manager approval for attendance), and 6 pre-boarding documents.`
          : `Company IT Assets Assigned: 0 (No company IT hardware required for this role). Log in to the Zivic Nexus Staff Portal (${PORTAL_URL}), enroll your Face ID and verified work location (requires Manager approval before marking attendance), and upload your 6 pre-boarding documents (10th, 12th, Graduation/College ID, Aadhaar, PAN, and Character Certificate).`,
      },
      {
        num: '3',
        title: 'Orientation, Workspace Setup & Role Kickoff',
        desc: `On your joining date (${joiningDateLong}), you will meet your Reporting Manager, receive your project briefs and AI toolchain access, and begin contributing directly to live Zivic Nexus initiatives.${
          onboardingDateLong || onboardingTime || onboardingMeetLink
            ? ` Onboarding Session: ${onboardingDateLong || joiningDateLong}${
                onboardingTime ? ` at ${onboardingTime}` : ''
              }${onboardingMeetLink ? ` | Meet Link: ${onboardingMeetLink}` : ''}.`
            : ''
        }`,
      },
    ]

    const stepHeights = steps.map((s) => {
      const titleH = doc.font('Helvetica-Bold').fontSize(9.8).heightOfString(s.title, { width: CONTENT_W - 64 })
      const descH = doc.font('Helvetica').fontSize(8.7).heightOfString(s.desc, {
        width: CONTENT_W - 64,
        lineGap: 2.2,
      })
      return Math.max(54, titleH + 4 + descH + 10)
    })
    const roadBoxH = 38 + stepHeights.reduce((sum, h) => sum + h, 0) + 6

    doc.roundedRect(M_L, roadTop, CONTENT_W, roadBoxH, 10).fill(ORANGE_LIGHT)
    doc.roundedRect(M_L, roadTop, CONTENT_W, roadBoxH, 10).lineWidth(1).strokeColor(ORANGE_BORDER).stroke()

    doc
      .font('Helvetica-Bold')
      .fontSize(11)
      .fillColor(ORANGE)
      .text('YOUR 3-STEP PRE-BOARDING & ONBOARDING ROADMAP', M_L + 16, roadTop + 14)

    let sy = roadTop + 38
    for (let idx = 0; idx < steps.length; idx++) {
      const s = steps[idx]
      doc.circle(M_L + 28, sy + 10, 11).fill(NAVY)
      doc
        .font('Helvetica-Bold')
        .fontSize(10)
        .fillColor('#FFFFFF')
        .text(s.num, M_L + 17, sy + 5.5, { width: 22, align: 'center' })
      doc
        .font('Helvetica-Bold')
        .fontSize(9.8)
        .fillColor(NAVY)
        .text(s.title, M_L + 48, sy, { width: CONTENT_W - 64 })
      const descTop = doc.y + 2
      doc
        .font('Helvetica')
        .fontSize(8.7)
        .fillColor(SLATE_TEXT)
        .text(s.desc, M_L + 48, descTop, { width: CONTENT_W - 64, lineGap: 2.2 })
      sy += stepHeights[idx]
    }

    y = roadTop + roadBoxH + 16
    doc
      .font('Helvetica')
      .fontSize(10)
      .fillColor(SLATE_TEXT)
      .text(
        `Please complete Step 1 and Step 2 in a timely manner so your onboarding and day-one access are seamless. If you have any questions regarding your role, schedule, or pre-boarding steps, feel free to write directly to ${PROPRIETOR_NAME} at ${COMPANY_EMAIL} or ${COMPANY_SUPPORT_EMAIL}.`,
        M_L,
        y,
        { width: CONTENT_W, lineGap: 4 }
      )
    y = doc.y + 14

    doc
      .font('Helvetica')
      .fontSize(10)
      .fillColor(SLATE_TEXT)
      .text(
        'Zivic Nexus offers steep learning, hands-on AI & engineering ownership, and real career acceleration for people who bring curiosity, speed, and discipline. We are confident you will prove to be a strong asset to the team.',
        M_L,
        y,
        { width: CONTENT_W, lineGap: 4 }
      )
    y = doc.y + 20

    doc.font('Helvetica-Bold').fontSize(10).fillColor(NAVY).text('Wish you great success and an exciting journey at Zivic Nexus!', M_L, y)
    y += 22
    doc.font('Helvetica').fontSize(10).fillColor(MUTED).text('With warmth and ambition,', M_L, y)
    doc.font('Helvetica-Bold').fontSize(10.5).fillColor(ORANGE).text(`Team ${COMPANY_NAME}`, M_L, y + 14)

    // =====================================================================
    // PAGE 3 — ABOUT ZIVIC NEXUS: AI DIGITAL PLATFORM MODEL, VISION & VALUES
    // =====================================================================
    addTrackedPage('welcome', 'About Zivic Nexus')
    drawWelcomeBanner(
      'About Zivic Nexus',
      'Our AI-Oriented Digital Platform Model, Vision & Core Values'
    )

    y = 108

    // Vision Hero Callout
    doc.roundedRect(M_L, y, CONTENT_W, 84, 8).fill(NAVY)
    doc.rect(M_L, y, 5, 84).fill(ORANGE)
    doc
      .font('Helvetica-Bold')
      .fontSize(8.5)
      .fillColor('#FDBA74')
      .text('OUR VISION & PLATFORM PHILOSOPHY', M_L + 16, y + 11)
    doc
      .font('Helvetica-Bold')
      .fontSize(10.5)
      .fillColor('#FFFFFF')
      .text(
        'Provide Everything for Business Growth - and Automate Everything That Can Be Automated.',
        M_L + 16,
        y + 25,
        { width: CONTENT_W - 28 }
      )
    doc
      .font('Helvetica')
      .fontSize(8.8)
      .fillColor('#CBD5E1')
      .text(
        'Zivic Nexus is an AI-oriented B2B and B2C digital marketplace and business growth engine. We unify intelligent vendor discovery, modern digital presence, automated lead pipelines, and deep AI business intelligence into one seamless platform - eliminating manual guesswork for both clients and service providers.',
        M_L + 16,
        y + 42,
        { width: CONTENT_W - 28, lineGap: 2.5 }
      )

    y += 98

    // Two-Sided AI Platform Model (2 Equal Columns)
    const colGap = 14
    const colW = (CONTENT_W - colGap) / 2
    const cardH = 266

    // Left Card: For Clients
    doc.roundedRect(M_L, y, colW, cardH, 8).fill(LIGHT_BG)
    doc.roundedRect(M_L, y, colW, cardH, 8).lineWidth(0.8).strokeColor(BORDER).stroke()
    doc.rect(M_L, y, colW, 28).fill(ORANGE)
    doc
      .font('Helvetica-Bold')
      .fontSize(9.5)
      .fillColor('#FFFFFF')
      .text('FOR CLIENTS: TOTAL FREEDOM', M_L + 12, y + 9, { width: colW - 24 })

    const clientBullets = [
      {
        h: 'No Keyword Mastery Needed',
        b: 'Clients never have to struggle with complex search queries or guessing the right keywords to locate reliable service providers.',
      },
      {
        h: 'Intelligent AI Vendor Matching',
        b: 'Clients simply explain their requirements in depth to Zivic Nexus AI. Our AI evaluates scope, budget, and quality to match them with the single best verified vendor.',
      },
      {
        h: 'Freedom From Manual Execution',
        b: 'Clients gain freedom from the stress and responsibility of researching, vetting, and coordinating services on their own.',
      },
      {
        h: 'Milestone Trust & Accountability',
        b: 'Structured requirements, verified vendors, and milestone-based workflows keep every project transparent and safe.',
      },
    ]
    let cy = y + 38
    for (const item of clientBullets) {
      doc.circle(M_L + 14, cy + 4.5, 2.5).fill(ORANGE)
      doc.font('Helvetica-Bold').fontSize(8.8).fillColor(NAVY).text(item.h, M_L + 22, cy, { width: colW - 32 })
      doc
        .font('Helvetica')
        .fontSize(8.2)
        .fillColor(SLATE_TEXT)
        .text(item.b, M_L + 22, cy + 11.5, { width: colW - 32, lineGap: 2 })
      cy = doc.y + 8
    }

    // Right Card: For Vendors & Businesses
    const rightX = M_L + colW + colGap
    doc.roundedRect(rightX, y, colW, cardH, 8).fill(LIGHT_BG)
    doc.roundedRect(rightX, y, colW, cardH, 8).lineWidth(0.8).strokeColor(BORDER).stroke()
    doc.rect(rightX, y, colW, 28).fill(NAVY)
    doc
      .font('Helvetica-Bold')
      .fontSize(9.5)
      .fillColor('#FFFFFF')
      .text('FOR BUSINESSES: AUTOMATED GROWTH', rightX + 12, y + 9, { width: colW - 24 })

    const vendorBullets = [
      {
        h: 'Modern Digital Presence',
        b: 'High-speed, SEO-optimized Next.js websites, hosting, ongoing maintenance, and AI-crafted digital business profiles.',
      },
      {
        h: 'Automated Leads & Opportunities',
        b: 'Verified client inquiries, AI Internet Lead Finder discovering live buyer demand across the web, and AI GeM / Government Tender Radar.',
      },
      {
        h: 'Deep AI Business Calculator & Insights',
        b: 'Free deep AI business calculator for unit economics, margins, pricing, and ROI - paired with actionable AI growth insights.',
      },
      {
        h: 'AI Deal-Closing & Workflow Suite',
        b: 'AI-assisted proposals, milestone payment protection, and automation tools built to turn leads into recurring revenue.',
      },
    ]
    cy = y + 38
    for (const item of vendorBullets) {
      doc.circle(rightX + 14, cy + 4.5, 2.5).fill(NAVY)
      doc.font('Helvetica-Bold').fontSize(8.8).fillColor(NAVY).text(item.h, rightX + 22, cy, { width: colW - 32 })
      doc
        .font('Helvetica')
        .fontSize(8.2)
        .fillColor(SLATE_TEXT)
        .text(item.b, rightX + 22, cy + 11.5, { width: colW - 32, lineGap: 2 })
      cy = doc.y + 8
    }

    y += cardH + 18

    // Our Core Values Section (6 Pillars in 2x3 Grid)
    doc.font('Helvetica-Bold').fontSize(11).fillColor(NAVY).text('OUR CORE VALUES - THE BLUEPRINT OF HOW WE BUILD', M_L, y)
    y += 18

    const values = [
      {
        title: 'AUTOMATE EVERYTHING POSSIBLE',
        desc: 'If a task is repeatable, we build software or AI to automate it so human talent focuses on high-impact innovation.',
      },
      {
        title: 'OWNERSHIP MINDSET',
        desc: 'Act like a founder. Take complete responsibility from idea to production without waiting to be micromanaged.',
      },
      {
        title: 'CLIENT & VENDOR OBSESSION',
        desc: 'Every line of code, campaign, and support response exists to remove friction and deliver measurable business results.',
      },
      {
        title: 'UNCOMPROMISING EXCELLENCE',
        desc: 'We never create, ship, or pass on mediocre work. Speed matters, and high craft is non-negotiable.',
      },
      {
        title: 'RADICAL INTEGRITY',
        desc: 'Zero deception, full transparency, strict data protection, and ethical execution in every partnership.',
      },
      {
        title: 'ONE TEAM, ONE VISION',
        desc: 'Engineering, AI, marketing, testing, and operations move as one unified force to win together.',
      },
    ]

    const valW = (CONTENT_W - 12) / 2
    const valH = 66
    for (let i = 0; i < values.length; i++) {
      const col = i % 2
      const row = Math.floor(i / 2)
      const vx = M_L + col * (valW + 12)
      const vy = y + row * (valH + 10)
      doc.roundedRect(vx, vy, valW, valH, 6).fill('#FFFFFF')
      doc.roundedRect(vx, vy, valW, valH, 6).lineWidth(0.75).strokeColor(BORDER).stroke()
      doc.rect(vx, vy, 4, valH).fill(i % 2 === 0 ? ORANGE : NAVY)
      doc
        .font('Helvetica-Bold')
        .fontSize(8.5)
        .fillColor(i % 2 === 0 ? ORANGE : NAVY)
        .text(values[i].title, vx + 12, vy + 9, { width: valW - 20 })
      doc
        .font('Helvetica')
        .fontSize(8)
        .fillColor(SLATE_TEXT)
        .text(values[i].desc, vx + 12, vy + 23, { width: valW - 20, lineGap: 2 })
    }

    // =====================================================================
    // PAGE 4 — FORMAL OFFER COVER / TITLE SHEET (Jio Page 5 Style)
    // =====================================================================
    addTrackedPage('title', 'Offer Title')

    // Top geometric architectural hero block (y = 0 to 335)
    doc.rect(0, 0, PAGE_W, 335).fill(NAVY)
    doc.polygon([0, 335], [PAGE_W, 260], [PAGE_W, 335]).fill('#1E293B')
    doc.polygon([0, 328], [PAGE_W, 328], [PAGE_W, 335], [0, 335]).fill(ORANGE)
    doc.save()
    doc.circle(PAGE_W - 70, 95, 115).fillOpacity(0.14).fill(ORANGE)
    doc.circle(90, 265, 95).fillOpacity(0.08).fill('#38BDF8')
    doc.fillOpacity(1)
    doc.restore()

    if (logoBuf) {
      try {
        doc.roundedRect(PAGE_W / 2 - 58, 66, 116, 78, 12).fill('#FFFFFF')
        doc.image(logoBuf, PAGE_W / 2 - 48, 74, { fit: [96, 62], align: 'center', valign: 'center' })
      } catch {
        // ignore
      }
    }
    doc
      .font('Helvetica-Bold')
      .fontSize(24)
      .fillColor('#FFFFFF')
      .text('ZIVIC NEXUS', M_L, 168, { width: CONTENT_W, align: 'center' })
    doc
      .font('Helvetica')
      .fontSize(10)
      .fillColor('#FDBA74')
      .text('AI-ORIENTED DIGITAL MARKETPLACE & BUSINESS GROWTH PLATFORM', M_L, 200, {
        width: CONTENT_W,
        align: 'center',
      })
    doc
      .font('Helvetica')
      .fontSize(9)
      .fillColor('#94A3B8')
      .text('LUCKNOW, UTTAR PRADESH, INDIA  -  ZIVICNEXUS.COM', M_L, 222, {
        width: CONTENT_W,
        align: 'center',
      })

    // Soft tinted lower formal cover panel (y = 335 to 772)
    doc.rect(0, 335, PAGE_W, 437).fill('#F1F5F9')
    doc.rect(M_L, 382, 5, 315).fill(ORANGE)

    const tx = M_L + 24
    doc
      .font('Helvetica-Bold')
      .fontSize(22)
      .fillColor(NAVY)
      .text(docTitle, tx, 386, { width: CONTENT_W - 36, lineGap: 4 })

    let ty = doc.y + 28
    doc.font('Helvetica-Bold').fontSize(14).fillColor(NAVY).text(candidateName, tx, ty)
    ty += 22
    doc.font('Helvetica').fontSize(10.5).fillColor(SLATE_TEXT).text(`Email: ${candidateEmail}`, tx, ty)
    ty += 16
    if (candidatePhone) {
      doc.font('Helvetica').fontSize(10.5).fillColor(SLATE_TEXT).text(`Phone: ${candidatePhone}`, tx, ty)
      ty += 16
    }
    doc
      .font('Helvetica')
      .fontSize(10.5)
      .fillColor(SLATE_TEXT)
      .text(`Position: ${roleTitle}  (${track}${department ? `  -  ${department}` : ''})`, tx, ty, { width: CONTENT_W - 36 })
    ty = doc.y + 8
    doc.font('Helvetica').fontSize(10.5).fillColor(SLATE_TEXT).text(`Posting Location: ${location}`, tx, ty)

    ty += 28
    doc.moveTo(tx, ty).lineTo(PAGE_W - M_R, ty).lineWidth(1.5).strokeColor(NAVY).stroke()
    ty += 18

    const metaRows: Array<[string, string]> = [
      ['Offer Reference No.', offerRef],
      ['Date of Issue', issueDateLong],
      ['Offer Valid Until', `${expiryDateLong} (${validDays} Calendar Days)`],
      ['Tentative Joining Date', joiningDateLong],
      ...(lastWorkingDateLong ? [['Last Date of Work', lastWorkingDateLong] as [string, string]] : []),
      ['Document Status', offer.status === 'accepted' ? 'EXECUTED - DIGITALLY ACCEPTED' : 'ISSUED FOR CANDIDATE ACCEPTANCE'],
    ]
    for (const [k, v] of metaRows) {
      doc.font('Helvetica-Bold').fontSize(9.5).fillColor(MUTED).text(k, tx, ty, { width: 150 })
      doc
        .font('Helvetica-Bold')
        .fontSize(9.8)
        .fillColor(k === 'Document Status' && offer.status === 'accepted' ? EMERALD : NAVY)
        .text(`:  ${v}`, tx + 150, ty, { width: CONTENT_W - 186 })
      ty += 18
    }

    // =====================================================================
    // PAGE 5 — FORMAL OFFER LETTER (Clauses 01-04 + Official PNG Stamp)
    // =====================================================================
    addTrackedPage('formal', 'Offer Letter')

    y = 98
    doc.font('Helvetica-Bold').fontSize(10.5).fillColor(NAVY).text(`Dear ${candidateName},`, M_L, y)
    y += 16

    doc
      .font('Helvetica')
      .fontSize(9.4)
      .fillColor(SLATE_TEXT)
      .text(
        `With reference to your application and subsequent evaluation/interview with us, we are pleased to offer you ${
          isInternship ? 'an internship engagement' : 'employment'
        } with ${COMPANY_LEGAL}${department ? ` in the ${department} department` : ''} as ${roleTitle} (${track}) on the following terms and conditions:`,
        M_L,
        y,
        { width: CONTENT_W, lineGap: 2.6 }
      )
    y = doc.y + 10

    // 01. ROLE & PLACE OF POSTING
    y = drawSectionStrip(y, '01. ROLE, DEPARTMENT & PLACE OF POSTING')
    const durationPhrase =
      duration && !/^permanent|full[- ]?time$/i.test(duration)
        ? ` for an engagement duration of ${duration}`
        : ''
    doc
      .font('Helvetica')
      .fontSize(9.1)
      .fillColor(SLATE_TEXT)
      .text(
        `Your initial posting will be at ${location}${durationPhrase}. Depending on business and project needs, you may be assigned to work remotely, in hybrid mode, or at any designated Zivic Nexus office or project location without additional remuneration.`,
        M_L,
        y,
        { width: CONTENT_W, lineGap: 2.6 }
      )
    y = doc.y + 5
    doc
      .font('Helvetica-Bold')
      .fontSize(9.1)
      .fillColor(NAVY)
      .text(
        `Expected Joining Date: You are requested to join on or before ${joiningDateLong}.${
          lastWorkingDateLong ? ` Scheduled Last Date of Work: ${lastWorkingDateLong}.` : ''
        }`,
        M_L,
        y,
        {
          width: CONTENT_W,
        }
      )
    y = doc.y + 10

    // 02. COMPENSATION / STIPEND
    y = drawSectionStrip(y, isUnpaid ? '02. STIPEND, AICTE NON-FEE UNDERTAKING & RECOGNITION' : '02. COMPENSATION & PAY GRADE')
    if (isUnpaid) {
      doc
        .font('Helvetica-Bold')
        .fontSize(9.4)
        .fillColor(NAVY)
        .text('Stipend: Unpaid Internship - Rs. 0/- (Rupees Zero Only) per month.', M_L, y, {
          width: CONTENT_W,
        })
      y = doc.y + 4
      doc
        .font('Helvetica')
        .fontSize(9.1)
        .fillColor(SLATE_TEXT)
        .text(
          'Zero-Fee Confirmation: In strict accordance with AICTE National Internship Portal guidelines and Zivic Nexus ethics, Zivic Nexus does NOT charge any fee, training cost, or monetary amount from students or interns for participating in this internship program. Upon successful completion of your assigned deliverables and tenure, you will receive an official Internship Completion Certificate and performance evaluation (with consideration for future paid opportunities based on merit).',
          M_L,
          y,
          { width: CONTENT_W, lineGap: 2.6 }
        )
    } else {
      doc
        .font('Helvetica-Bold')
        .fontSize(9.4)
        .fillColor(NAVY)
        .text(
          `Monthly ${isInternship ? 'Stipend' : 'Fixed Salary'}: ${formatInr(monthlySalary)} (Rupees ${numberToIndianWords(monthlySalary)}) per month`,
          M_L,
          y,
          { width: CONTENT_W }
        )
      y = doc.y + 3.5
      doc
        .font('Helvetica-Bold')
        .fontSize(9.1)
        .fillColor(ORANGE)
        .text(
          `Annualized Total Compensation: ${formatInr(annualSalary)} (Rupees ${numberToIndianWords(annualSalary)}) per annum`,
          M_L,
          y,
          { width: CONTENT_W }
        )
      y = doc.y + 4.5
      doc
        .font('Helvetica')
        .fontSize(8.9)
        .fillColor(SLATE_TEXT)
        .text(
          `Your compensation follows Zivic Nexus's transparent Daily Pay Grade framework (${workingDays} working days/month, ${dailyHours} hours/day full-day target -> Rs. ${dailyPay.toLocaleString('en-IN')}/day, Rs. ${hourlyPay.toLocaleString('en-IN')}/hour pro-rata), detailed in Annexure I. In the month of joining or separation, pay is pro-rated strictly on verified days/hours worked and manager-approved paid leaves. All payments are subject to prevailing Indian tax regulations.`,
          M_L,
          y,
          { width: CONTENT_W, lineGap: 2.5 }
        )
    }
    y = doc.y + 10

    // 03. WORK TIMINGS, BREAKS, FLEXIBLE HOURS, LEAVES & NOTICE PERIOD
    y = drawSectionStrip(y, '03. CORE WORK SCHEDULE, 45m + 30m BREAKS, FLEXIBLE HOURS & LEAVES')
    doc
      .font('Helvetica')
      .fontSize(8.5)
      .fillColor(SLATE_TEXT)
      .text(
        `Core Schedule, 45m + 30m Breaks & Flex Gate: Mon-Sat, 9:00 AM - 6:00 PM IST (Sunday off; ${workingDays} days/mo) - ${workTimings}. Includes Break 1 (45m) + Break 2 (30m) = 75m/day (7h 45m active/day, 46.5h/week; no clock-out needed). Flexible hours are NOT allowed in probation and require post-probation >90% efficiency, long-term autonomous work, written Manager approval & 100% deadline adherence (auto-revoked <90%). Max ${dailyHours}.0h span/day; >= 8.5h span mandatory for a Full Day.`,
        M_L,
        y,
        { width: CONTENT_W, lineGap: 1.9 }
      )
    y = doc.y + 3.5
    doc
      .font('Helvetica')
      .fontSize(8.9)
      .fillColor(SLATE_TEXT)
      .text(
        `Leave Entitlement & Festive Holidays: Total ${totalLeaves} Allowed Leaves (${casualLeaves} Casual, ${holidayLeaves} Holiday, ${medicalLeaves} Medical), subject to manager approval on the Staff Portal Leave Calendar. Apart from these leaves, Zivic Nexus also observes Festive & National Holidays (such as Republic Day, Holi, Independence Day, Gandhi Jayanti, Dussehra, Diwali, etc.), which are separate paid holidays and are NOT counted or deducted in your leaves. Mandatory Notice Period: ${noticeDays} Days written notice (detailed in Annexure II).`,
        M_L,
        y,
        { width: CONTENT_W, lineGap: 2.3 }
      )
    y = doc.y + 10

    // 04. OFFER VALIDITY & CONDITIONS PRECEDENT
    y = drawSectionStrip(y, '04. OFFER VALIDITY, MANDATORY EMAIL REVERT & CONDITIONS PRECEDENT')
    doc
      .font('Helvetica')
      .fontSize(8.7)
      .fillColor(SLATE_TEXT)
      .text(
        `This offer shall automatically stand withdrawn if we do not receive BOTH (a) your digital acceptance on the Offer Portal AND (b) your mandatory confirmation email sent to ${COMPANY_SUPPORT_EMAIL} stating "I accept this offer in my full consciousness and agree to all terms, conditions, and company compliances." along with your Full Name, Application Email, and Phone Number used during your internship/full-time application submission (quoting Offer Reference ${offerRef}) within ${validDays} calendar days from issue (on or before ${expiryDateLong}). Joining is subject to timely acceptance, Staff Portal onboarding, and verification of pre-boarding documents in Annexure II.`,
        M_L,
        y,
        { width: CONTENT_W, lineGap: 2.2 }
      )
    y = doc.y + 10

    // Authorised Signatory + Stamp PNG on left, Quick Acceptance Summary on right
    // Automatically use compact signature layout (or break page on extreme wrap) so footer at y=782 is never overlapped
    let sigRowY = y
    let compactSig = sigRowY > 622
    let ackH = compactSig ? 114 : 130
    if (sigRowY + Math.max(ackH, compactSig ? 112 : 138) > 770) {
      addTrackedPage('formal', 'Offer Letter')
      sigRowY = 104
      compactSig = false
      ackH = 130
    }
    drawProprietorStampBlock(M_L, sigRowY, compactSig)

    // Right side: Quick Acknowledgement Box
    const ackX = M_L + 245
    const ackW = CONTENT_W - 245
    if (offer.status === 'accepted') {
      doc.roundedRect(ackX, sigRowY, ackW, ackH, 8).fill(EMERALD_BG)
      doc.roundedRect(ackX, sigRowY, ackW, ackH, 8).lineWidth(1.2).strokeColor(EMERALD_BORDER).stroke()
      doc
        .font('Helvetica-Bold')
        .fontSize(compactSig ? 8.5 : 9)
        .fillColor(EMERALD)
        .text('DIGITALLY ACCEPTED & SIGNED', ackX + 12, sigRowY + (compactSig ? 9 : 11))
      doc
        .font('Helvetica')
        .fontSize(compactSig ? 7.8 : 8.2)
        .fillColor(SLATE_TEXT)
        .text(
          `Signed By: ${sanitizePdfText(offer.signed_name || candidateName)}\nAccepted On: ${formatIstTimestamp(
            offer.accepted_at
          )}\nIP Address: ${sanitizePdfText(offer.accepted_ip || 'Logged')}\nReporting Date: ${joiningDateLong}\nCloudflare D1 Audit ID: ${offer.id}`,
          ackX + 12,
          sigRowY + (compactSig ? 23 : 27),
          { width: ackW - 24, lineGap: compactSig ? 2.2 : 3 }
        )
    } else {
      doc.roundedRect(ackX, sigRowY, ackW, ackH, 8).fill(LIGHT_BG)
      doc.roundedRect(ackX, sigRowY, ackW, ackH, 8).lineWidth(0.8).strokeColor(BORDER).stroke()
      doc
        .font('Helvetica-Bold')
        .fontSize(compactSig ? 8.4 : 8.8)
        .fillColor(NAVY)
        .text('ACKNOWLEDGEMENT & ACCEPTANCE', ackX + 12, sigRowY + (compactSig ? 8 : 10))
      doc
        .font('Helvetica')
        .fontSize(compactSig ? 7.6 : 8)
        .fillColor(SLATE_TEXT)
        .text(
          'I have read and understood all terms and conditions relating to my engagement/employment and unconditionally accept the same.',
          ackX + 12,
          sigRowY + (compactSig ? 21 : 24),
          { width: ackW - 24, lineGap: compactSig ? 1.8 : 2.2 }
        )
      doc
        .font('Helvetica')
        .fontSize(compactSig ? 7.9 : 8.2)
        .fillColor(MUTED)
        .text('Reporting Date: _______________________', ackX + 12, sigRowY + (compactSig ? 58 : 66))
        .text('Signature: ____________________________', ackX + 12, sigRowY + (compactSig ? 76 : 87))
        .text('Date: _________________________________', ackX + 12, sigRowY + (compactSig ? 94 : 108))
    }

    // =====================================================================
    // PAGE 6 — ANNEXURE I: COMPENSATION, PAY GRADE & LEAVE BREAK-UP
    // =====================================================================
    addTrackedPage('formal', 'Annexure - I')

    y = 104
    y = drawSectionStrip(y, 'ANNEXURE I - COMPENSATION, DAILY PAY GRADE & LEAVE STRUCTURE')
    y += 2

    // Bordered Enterprise Compensation Table (Jio Page 8 style)
    const tblX = M_L
    const tblW = CONTENT_W
    const col1W = tblW - 180
    const col2W = 90
    const col3W = 90

    // Top Candidate Banner Row
    doc.rect(tblX, y, tblW, 22).fill(ORANGE_LIGHT)
    doc.rect(tblX, y, tblW, 22).lineWidth(0.8).strokeColor(NAVY).stroke()
    doc
      .font('Helvetica-Bold')
      .fontSize(9.2)
      .fillColor(NAVY)
      .text(`Candidate Name: ${candidateName}   |   Role: ${roleTitle} (${track})`, tblX + 8, y + 6.5, {
        width: tblW - 16,
      })
    y += 22

    // Column Headers
    doc.rect(tblX, y, col1W, 24).fill(NAVY)
    doc.rect(tblX + col1W, y, col2W, 24).fill(NAVY)
    doc.rect(tblX + col1W + col2W, y, col3W, 24).fill(NAVY)
    doc.rect(tblX, y, tblW, 24).lineWidth(0.8).strokeColor(NAVY).stroke()
    doc.font('Helvetica-Bold').fontSize(9).fillColor('#FFFFFF').text('Compensation / Pay-Grade Component', tblX + 8, y + 7.5)
    doc.text('Monthly (INR)', tblX + col1W, y + 7.5, { width: col2W - 8, align: 'right' })
    doc.text('Annual (INR)', tblX + col1W + col2W, y + 7.5, { width: col3W - 8, align: 'right' })
    y += 24

    const basicMonthly = Math.round((monthlySalary * basicPct) / 100)
    const hraMonthly = Math.round((monthlySalary * hraPct) / 100)
    const specialMonthly = Math.max(0, monthlySalary - basicMonthly - hraMonthly)
    const basicAnnual = basicMonthly * 12
    const hraAnnual = hraMonthly * 12
    const specialAnnual = specialMonthly * 12
    // EPF = Rs. 0 while active headcount < 20; ESIC checked on contracted gross <= Rs. 21,000; UP PT = Rs. 0; TDS New Regime = Rs. 0 up to Rs. 12.75L/yr
    const epfEmployeeInr = 0
    const esicEmployeeInr = !isInternship && monthlySalary > 0 && monthlySalary <= 21000 ? Math.ceil(monthlySalary * 0.0075) : 0
    const professionalTaxInr = 0
    const annualTaxable = Math.max(0, annualSalary - 75000)
    const tdsMonthlyInr = annualTaxable <= 1200000 ? 0 : Math.round(((annualTaxable - 1200000) * 0.15 * 1.04) / 12)
    const statPreview = { epfEmployeeInr, esicEmployeeInr, professionalTaxInr, tdsMonthlyInr }
    const netMonthly = Math.max(0, monthlySalary - epfEmployeeInr - esicEmployeeInr - professionalTaxInr - tdsMonthlyInr)
    const netAnnual = netMonthly * 12

    const compRows: Array<{ label: string; monthly: string; annual: string; bold?: boolean; bg?: string }> = isUnpaid
      ? [
          { label: '1. Monthly Internship Stipend', monthly: 'Rs. 0/-', annual: 'Rs. 0/-' },
          { label: '2. Student / Intern Fee Charged (AICTE Policy)', monthly: 'Rs. 0/- (Free)', annual: 'Rs. 0/- (Free)' },
          { label: `3. Standard Work Schedule (${workingDays} days/mo, ${dailyHours} hrs/day)`, monthly: `${workingDays} Days`, annual: duration || 'Per Tenure' },
          { label: '4. Structured Mentorship & Internship Completion Certificate', monthly: 'Included', annual: 'Included' },
          { label: '5. Performance-Based Paid Conversion / PPO Review', monthly: 'Merit-Based', annual: 'Merit-Based' },
          {
            label: 'Total Stipend / Monetary Engagement',
            monthly: 'Rs. 0/- (Unpaid)',
            annual: 'Rs. 0/- (Unpaid)',
            bold: true,
            bg: '#E2E8F0',
          },
        ]
      : isInternship
        ? [
            {
              label: '1. Fixed Monthly Internship Stipend (Training Allowance)',
              monthly: formatInr(monthlySalary),
              annual: formatInr(annualSalary),
            },
            {
              label: '2. Standard Training Days per Month',
              monthly: `${workingDays} Days`,
              annual: `${workingDays * 12} Days`,
            },
            {
              label: '3. Daily Target Training Hours (100% Full-Day Stipend)',
              monthly: `${dailyHours} Hrs / Day`,
              annual: `${dailyHours} Hrs / Day`,
            },
            {
              label: '4. Daily Stipend Grade (Monthly / Working Days)',
              monthly: `Rs. ${dailyPay.toLocaleString('en-IN')} / day`,
              annual: 'Pro-Rata Basis',
            },
            {
              label: '5. Pro-Rata Hourly Rate (Daily Grade / Target Hours)',
              monthly: `Rs. ${hourlyPay.toLocaleString('en-IN')} / hr`,
              annual: 'Pro-Rata Basis',
            },
            {
              label: '6. Manager-Approved Paid Leaves & Structured Mentorship',
              monthly: 'Included',
              annual: `${totalLeaves} Days`,
            },
            {
              label: 'Total Cost to Company (Internship Stipend)',
              monthly: formatInr(monthlySalary),
              annual: formatInr(annualSalary),
              bold: true,
              bg: '#E2E8F0',
            },
          ]
        : [
            {
              label: `1a. Basic Wage + DA (${basicPct}% Statutory Base — Code on Wages §2(y))`,
              monthly: formatInr(basicMonthly),
              annual: formatInr(basicAnnual),
            },
            {
              label: `1b. House Rent Allowance — HRA (${hraPct}% of Gross)`,
              monthly: formatInr(hraMonthly),
              annual: formatInr(hraAnnual),
            },
            {
              label: `1c. Special & Operational Allowance (${specialPct}% of Gross)`,
              monthly: formatInr(specialMonthly),
              annual: formatInr(specialAnnual),
            },
            {
              label: '2. Monthly Gross Earnings (Part A)',
              monthly: formatInr(monthlySalary),
              annual: formatInr(annualSalary),
              bold: true,
              bg: '#F8FAFC',
            },
            {
              label: '3a. Employee EPF (12% capped at Rs. 25k; Rs. 0 while org < 20 staff)',
              monthly: formatInr(statPreview.epfEmployeeInr),
              annual: formatInr(statPreview.epfEmployeeInr * 12),
            },
            {
              label: '3b. Employee ESIC (0.75% if Contracted Gross <= Rs. 21,000)',
              monthly: formatInr(statPreview.esicEmployeeInr),
              annual: formatInr(statPreview.esicEmployeeInr * 12),
            },
            {
              label: '3c. Professional Tax (UP: Rs. 0) & Est. TDS u/s 392 (New Regime)',
              monthly: formatInr(statPreview.professionalTaxInr + statPreview.tdsMonthlyInr),
              annual: formatInr((statPreview.professionalTaxInr + statPreview.tdsMonthlyInr) * 12),
            },
            {
              label: `4. Estimated Monthly Net Take-Home Pay (Part D — ${workingDays}d x ${dailyHours}h)`,
              monthly: formatInr(netMonthly),
              annual: formatInr(netAnnual),
              bold: true,
              bg: '#E2E8F0',
            },
          ]

    for (let i = 0; i < compRows.length; i++) {
      const row = compRows[i]
      const rowH = compRows.length >= 8 ? 22 : 24
      const bg = row.bg || (i % 2 === 1 ? ROW_ALT : '#FFFFFF')
      doc.rect(tblX, y, tblW, rowH).fill(bg)
      doc.rect(tblX, y, col1W, rowH).lineWidth(0.5).strokeColor(BORDER).stroke()
      doc.rect(tblX + col1W, y, col2W, rowH).lineWidth(0.5).strokeColor(BORDER).stroke()
      doc.rect(tblX + col1W + col2W, y, col3W, rowH).lineWidth(0.5).strokeColor(BORDER).stroke()

      doc
        .font(row.bold ? 'Helvetica-Bold' : 'Helvetica')
        .fontSize(8.8)
        .fillColor(row.bold ? NAVY : SLATE_TEXT)
        .text(row.label, tblX + 8, y + 7.5, { width: col1W - 14 })
      doc.text(row.monthly, tblX + col1W + 4, y + 7.5, { width: col2W - 10, align: 'right' })
      doc.text(row.annual, tblX + col1W + col2W + 4, y + 7.5, { width: col3W - 10, align: 'right' })
      y += rowH
    }

    if (!isUnpaid) {
      y += 6
      doc
        .font('Helvetica-Bold')
        .fontSize(8.4)
        .fillColor(ORANGE)
        .text(
          `In Words: Gross Monthly Rupees ${numberToIndianWords(monthlySalary)} | Est. Net Take-Home Rupees ${numberToIndianWords(netMonthly)} / month.`,
          M_L,
          y,
          { width: CONTENT_W }
        )
    }

    // Leave Entitlement Summary Box
    y = doc.y + 18
    y = drawSectionStrip(y, 'LEAVE ALLOWANCE & ROLE LEAVE CLAUSES')

    const boxW = (CONTENT_W - 24) / 4
    const leaveCards = [
      { label: 'CASUAL LEAVES', value: `${casualLeaves} Days`, color: ORANGE },
      { label: 'HOLIDAY LEAVES', value: `${holidayLeaves} Days`, color: EMERALD },
      { label: 'MEDICAL LEAVES', value: `${medicalLeaves} Days`, color: RED },
      { label: 'TOTAL ALLOWED', value: `${totalLeaves} Days`, color: NAVY },
    ]
    for (let i = 0; i < leaveCards.length; i++) {
      const bx = M_L + i * (boxW + 8)
      doc.roundedRect(bx, y, boxW, 48, 6).fill(LIGHT_BG)
      doc.roundedRect(bx, y, boxW, 48, 6).lineWidth(0.8).strokeColor(BORDER).stroke()
      doc.rect(bx, y, boxW, 4).fill(leaveCards[i].color)
      doc
        .font('Helvetica-Bold')
        .fontSize(7.5)
        .fillColor(MUTED)
        .text(leaveCards[i].label, bx + 6, y + 12, { width: boxW - 12, align: 'center' })
      doc
        .font('Helvetica-Bold')
        .fontSize(13)
        .fillColor(leaveCards[i].color)
        .text(leaveCards[i].value, bx + 6, y + 26, { width: boxW - 12, align: 'center' })
    }
    y += 58

    // Exact Role Leave Clauses (always includes Festive Holidays non-deduction guarantee)
    const festiveClause =
      'Festive & National Holidays: Apart from your personal leave allowance, Zivic Nexus observes Festive & National Holidays (such as Republic Day, Holi, Independence Day, Gandhi Jayanti, Dussehra, Diwali, etc.), which are NOT counted against or deducted from your leave balance.'
    const baseLeaveClauses =
      leaveClauses ||
      'Leaves must be applied in advance via the Staff Portal Leave Calendar (selecting Casual, Holiday, or Medical leave). Approved dates turn green on the calendar upon Direct Manager approval. Unapproved absences are treated as Loss of Pay (LOP).'
    const clausesText = /festive|holi|diwali/i.test(baseLeaveClauses)
      ? baseLeaveClauses
      : `${baseLeaveClauses} ${festiveClause}`
    const clausesH = doc.heightOfString(clausesText, { width: CONTENT_W - 24, lineGap: 2.5 }) + 28
    doc.roundedRect(M_L, y, CONTENT_W, clausesH, 6).fill(ORANGE_LIGHT)
    doc.roundedRect(M_L, y, CONTENT_W, clausesH, 6).lineWidth(0.8).strokeColor(ORANGE_BORDER).stroke()
    doc.font('Helvetica-Bold').fontSize(8.5).fillColor(ORANGE).text('ROLE LEAVE CLAUSES:', M_L + 12, y + 8)
    doc
      .font('Helvetica')
      .fontSize(8.5)
      .fillColor(SLATE_TEXT)
      .text(clausesText, M_L + 12, y + 21, { width: CONTENT_W - 24, lineGap: 2.5 })
    y += clausesH + 16

    // Payroll & Attendance Computation Notes
    doc.font('Helvetica-Bold').fontSize(9.5).fillColor(NAVY).text('ATTENDANCE & PAYROLL COMPUTATION RULES:', M_L, y)
    y += 14
    const notes = [
      `1. Core Hours, 45m + 30m Breaks & Flex Gate: Mon-Sat, 9:00 AM - 6:00 PM IST (Sunday off), incl. 45m + 30m daily wellness/stretch breaks (7h 45m active/day, 46.5h/week; no clock-out needed). Flex hours require post-probation >90% eff., long-term autonomous work, written Manager approval & 100% deadline adherence (auto-revoked <90%). Logged on Staff Portal (${PORTAL_URL}) via Face ID + GPS.`,
      `2. 9-Hour Daily Cap & 8.5-Hour Full-Day Minimum: If attendance marked on any day exceeds ${dailyHours} hours, at most ${dailyHours}.0 hours are counted. At least 8.5 verified work hours are required for a Full Day (100% daily pay grade); attendance under 8.5 hours does NOT count as a Full Day and is pro-rated strictly to hours worked.`,
      '3. Approved Leave Pay & Festive Holidays: Only leaves formally approved by your Direct Reporting Manager qualify for paid leave credit within your allowed quota. Company Festive & National Holidays (Holi, Diwali, Republic Day, Independence Day, etc.) are observed separately and are NOT deducted from your leave quota.',
      '4. Monthly Payday Buffer & Statutory Disbursement (Code on Wages, 2019 §17(1)(iii)): Monthly salary/stipend is disbursed between the 5th and 7th of the following calendar month via bank transfer. Payout is automatically placed on temporary HR hold if an employee has 3 or more consecutive unapproved absences at month-end until attendance/asset status is verified.',
      isInternship
        ? `5. Joining Location (${location}) & Structured Training: Stipend (if applicable) is a learning/training allowance subject to applicable TDS u/s 392; interns receive structured mentorship and an Internship Completion Certificate + Performance Dossier upon clean completion.`
        : `5. Joining Location (${location}), Probation & Statutory Taxes: Full-time appointments carry a ${probationDays}-day probation period (${probationNoticeDays}-day notice during probation; ${noticeDays}-day notice post-confirmation). Basic Wage + DA is >= 50% (Code on Wages §2(y)). EPF applies automatically once company headcount reaches 20+ (ceiling Rs. 25,000/mo); ESIC applies if Contracted Gross <= Rs. 21,000/mo; Tax Regime (New default / Old optional) is declared on /payroll under Income-tax Act, 2025 §392.`,
    ]
    for (const note of notes) {
      doc.font('Helvetica').fontSize(8.3).fillColor(SLATE_TEXT).text(note, M_L, y, {
        width: CONTENT_W,
        lineGap: 1.9,
      })
      y = doc.y + 4
    }

    // =====================================================================
    // PAGES 7-9 — ANNEXURE II: TERMS & CONDITIONS OF EMPLOYMENT / ENGAGEMENT
    // (Auto-paginates cleanly across 2-3 pages with zero orphan headers)
    // =====================================================================
    addTrackedPage('formal', 'Annexure - II')
    y = 104
    y = drawSectionStrip(
      y,
      `ANNEXURE II - TERMS AND CONDITIONS OF ${isInternship ? 'INTERNSHIP ENGAGEMENT' : 'EMPLOYMENT'}`
    )

    function ensureSpace(neededHeight: number) {
      if (y + neededHeight > SAFE_BOTTOM_Y) {
        addTrackedPage('formal', 'Annexure - II')
        y = 104
      }
    }

    // SECTION A: EXACT JOB-SPECIFIC TERMS & CONDITIONS (Verbatim from career_roles)
    const displayJobTerms =
      jobTerms ||
      `This role is governed by Zivic Nexus's verified attendance policy (${dailyHours}h daily target), ${noticeDays}-day mandatory notice period, strict confidentiality of company/client data, and adherence to assigned KPIs and deliverables.`

    doc.font('Helvetica').fontSize(8.8)
    const jobTermsHeight = doc.heightOfString(displayJobTerms, { width: CONTENT_W - 24, lineGap: 2.8 })
    const boxTotalH = Math.min(jobTermsHeight + 36, 560)
    ensureSpace(Math.min(boxTotalH, 160))

    // Draw Part A header bar + bordered content
    doc.rect(M_L, y, CONTENT_W, 20).fill(ORANGE)
    doc
      .font('Helvetica-Bold')
      .fontSize(8.8)
      .fillColor('#FFFFFF')
      .text(`PART A - ROLE-SPECIFIC TERMS & CONDITIONS (${roleTitle.toUpperCase()})`, M_L + 10, y + 5.5, {
        width: CONTENT_W - 20,
      })
    y += 20

    // Render job-specific terms line-by-line so even very long terms paginate safely
    const jobLines = displayJobTerms.split(/\r?\n/)
    let boxStartY = y
    y += 8
    for (const rawLine of jobLines) {
      const line = rawLine.trim()
      if (!line) {
        y += 6
        continue
      }
      const h = doc.font('Helvetica').fontSize(8.8).heightOfString(line, { width: CONTENT_W - 22, lineGap: 2.5 })
      if (y + h + 8 > SAFE_BOTTOM_Y) {
        // Close current box border before page break
        doc
          .rect(M_L, boxStartY, CONTENT_W, y - boxStartY + 6)
          .lineWidth(0.8)
          .strokeColor(ORANGE_BORDER)
          .stroke()
        addTrackedPage('formal', 'Annexure - II')
        boxStartY = 104
        y = 112
      }
      doc
        .font('Helvetica')
        .fontSize(8.8)
        .fillColor(SLATE_TEXT)
        .text(line, M_L + 11, y, { width: CONTENT_W - 22, lineGap: 2.5 })
      y = doc.y + 4
    }
    doc
      .rect(M_L, boxStartY, CONTENT_W, Math.max(26, y - boxStartY + 6))
      .lineWidth(0.8)
      .strokeColor(ORANGE_BORDER)
      .stroke()
    y += 18

    // SECTION B: STANDARD ZIVIC NEXUS LEGAL CLAUSES
    ensureSpace(34)
    y = drawSectionStrip(y, 'PART B - GENERAL TERMS & CONDITIONS OF ENGAGEMENT')

    const legalClauses: Array<{ num: string; title: string; paragraphs: string[] }> = [
      {
        num: '1.',
        title: 'VERIFICATION OF PARTICULARS & REPRESENTATIONS',
        paragraphs: [
          'Your appointment/engagement is strictly contingent upon the accuracy and authenticity of all educational credentials, identity proofs, prior experience details, and representations submitted during your application and pre-boarding.',
          'If any particulars or documents furnished by you are found to be false, forged, misleading, or incomplete at any stage, your services shall be liable for immediate termination without notice or compensation in lieu thereof.',
        ],
      },
      {
        num: '2.',
        title: isInternship
          ? 'STRUCTURED LEARNING, TENURE SHIFT ON DEFERRED JOINING & CONFLICT OF INTEREST'
          : 'PROBATION, DEFERRED JOINING, EXCLUSIVITY & CONFLICT OF INTEREST',
        paragraphs: [
          isInternship
            ? 'Structured Educational & Skill-Development Objective: This internship engagement is primarily designed to provide structured hands-on industry training, live project exposure, and supervised mentorship under your assigned Reporting Manager, culminating in a formal Internship Completion Certificate upon satisfactory completion.'
            : `Initial Probation Period (${probationDays} Days): Full-time employees serve an initial ${probationDays}-day probation period from the Date of Joining at ${location}, during which performance, conduct, and attendance are evaluated prior to confirmation. During probation, Zivic Nexus reserves the right to terminate employment with ${probationNoticeDays} days' written notice or pay in lieu thereof if performance, conduct, or role fit is found unsatisfactory.`,
          isInternship
            ? `Joining Date Deferral & Automatic Tenure Shift: Your engagement tenure (${duration || '3 Months'}) is calculated strictly from your actual Date of Joining. If your Date of Joining is mutually deferred or rescheduled in writing by Zivic Nexus (including for college examinations or academic schedules), your scheduled Last Date of Work and internship end date shall automatically shift forward by the corresponding number of calendar days from your actual Date of Joining - without requiring re-issuance of this Offer Letter - so that the complete stipulated tenure is duly served prior to Internship Completion Certificate eligibility.`
            : `Joining Date Deferral & Probation Shift: If your Date of Joining is mutually deferred or rescheduled in writing by Zivic Nexus, your ${probationDays}-day probation period and all tenure-linked milestones shall automatically commence and shift forward from your actual Date of Joining without requiring re-issuance of this Offer Letter.`,
          'You agree to perform all assigned duties, responsibilities, and deliverables efficiently, diligently, and to the best of your ability, in full compliance with Zivic Nexus policies and directives from your Reporting Manager and the Proprietor. During your working hours and active tenure with Zivic Nexus, you shall not take up any competing employment, freelance contract, or business activity that conflicts with the interests of Zivic Nexus, its clients, or its marketplace vendors without prior written approval from the Proprietor.',
        ],
      },
      {
        num: '3.',
        title: 'NON-DISCLOSURE & STRICT CONFIDENTIALITY (NDA)',
        paragraphs: [
          'You shall maintain absolute confidentiality regarding all proprietary and non-public information accessed during your engagement, including: (a) source code, AI models, prompt architectures, client/vendor databases, GeM/tender leads, pricing, and financial records; (b) the internal architecture, workflows, screenshots, URLs, and operational mechanics of the Zivic Nexus Staff Portal (/company); (c) your assigned physical place of work / office location details where restricted for security; (d) personal phone numbers, contact details, and private records of colleagues, managers, clients, and workers (strictly protected under the Digital Personal Data Protection Act, 2023); and (e) internal organizational discussions, HR matters, and internal disputes or grievances.',
          'You shall not copy, screenshot, share, export, post on social media, or disclose any confidential information to any unauthorized person or third party during your engagement or at any time thereafter. This confidentiality obligation survives the termination or completion of your tenure indefinitely. Any breach constitutes grave misconduct, grounds for immediate termination, Not Eligible for Rehire (NRE) classification, and civil/criminal remedies under the IT Act, 2000 and Indian Contract Act, 1872.',
        ],
      },
      {
        num: '4.',
        title: 'INTELLECTUAL PROPERTY & PROPRIETARY RIGHTS',
        paragraphs: [
          'All software code, UI/UX designs, websites, AI workflows, prompts, marketing scripts, datasets, business calculators, processes, documentation, and inventions conceived, developed, or improved by you (solely or jointly) during your engagement with Zivic Nexus shall constitute work-made-for-hire and belong exclusively and perpetually to Zivic Nexus.',
          'You hereby irrevocably assign to Zivic Nexus all global intellectual property rights, copyrights, and titles in such work and agree to execute any documents reasonably required to protect or register such rights at the Company expense.',
        ],
      },
      {
        num: '5.',
        title: 'SAFE-KEEPING & RETURN OF COMPANY PROPERTY AND RECORDS',
        paragraphs: [
          'You are responsible for the safe custody of all company devices, software accounts, code repositories, digital assets, documents, and credentials entrusted to you.',
          'Upon resignation, completion, or termination of your engagement, you shall immediately return all Zivic Nexus property, files, source code, access tokens, and records in any physical or electronic format, and permanently delete any local copies without retaining duplicates.',
        ],
      },
      {
        num: '6.',
        title: 'CORE SCHEDULE, 45m + 30m BREAKS, PERFORMANCE-GATED FLEXIBLE HOURS, TASK GATES & EFFICIENCY',
        paragraphs: [
          `Core Schedule & Performance-Gated Flexible Hours: Standard hours are Mon-Sat, 9:00 AM - 6:00 PM IST (Sunday off; ${workingDays} days/mo; ${workTimings}). Flexible working hours are an earned privilege - NOT permitted during the Probation Period or for roles requiring live calls, field visits, or active sync - and unlock ONLY when ALL conditions are met: (i) Probation cleared with average verified efficiency strictly above 90% (>90%); (ii) assignment to independent long-term work needing minimal interference; and (iii) written Direct Manager approval. Approved flex staff must still log a full ${dailyHours}-hour daily span, submit daily plans & EOD verification, attend required meetings, and maintain 100% on-time deadline adherence; missing any deadline or dropping below 90% (<90%) efficiency automatically revokes flexible working hours back to fixed 9:00 AM - 6:00 PM IST.`,
          `Wellness & Stretch Breaks (45m + 30m | 46.5 Active Hrs/Week) & Full-Day Cap: Every ${dailyHours}-hour daily span includes two breaks - Break 1 of forty-five (45) minutes and Break 2 of thirty (30) minutes (75 min total -> 7h 45m active/day, 46.5 active working hours per week; UP Shops Act 1962 8h/48h ceiling & AICTE Policy §2.1 40-45h floor compliant; no clock-out required). Core-hours staff follow the two daily stretch notifications (adjustable around calls/meetings); approved flex staff self-pace both breaks within their ${dailyHours}-hour shift (max 5 continuous hrs without a break; core-hour broadcast pings confer no extra break/overtime rights). Credited daily span is capped at ${dailyHours}.0h; >= 8.5h verified span is mandatory for a Full Day (<8.5h is pro-rated). Company Festive & National Holidays (Republic Day, Holi, Diwali, etc.) are separate paid holidays and NOT deducted from leaves. Monthly efficiency uses only completed Clock-In/Clock-Out days.`,
          'Daily Task & Clock-Out/Clock-In Governance: All operational staff (IC, L1, and L2 levels) must log daily work subtasks for end-of-day True/False verification by their Reporting Manager, and must submit between one (1) and five (5) next-working-day daily tasks and obtain Manager approval prior to clocking out (any rejected task must be redefined and resubmitted for approval before Clock-Out unlocks). Reporting Managers must approve or reject their team’s planned daily tasks and verify completions before their own next Clock-In. L3+ and executive/HR leadership tiers are evaluated solely on duration-weighted Assigned Tasks (100% weight).',
          'Monthly Efficiency Formula & Example (100 Marks Scale): For IC/L1/L2 staff and interns, Overall Monthly Efficiency = 70% Duration-Weighted Assigned Tasks + 30% Manager-Verified Daily Subtasks (for L3+ tiers, 100% Assigned Tasks). Example: If you complete 80% of your duration-weighted Assigned Tasks (80% of 70 marks = 56 marks) and your Manager approves 100% of your Daily Subtasks (100% of 30 marks = 30 marks), your Monthly Efficiency = 56 + 30 = 86%. Conversely, if Assigned Tasks are 0% done and Daily Subtasks are 100% done, Monthly Efficiency = 0 + 30 = 30%. Interns sustaining above 80% verified efficiency earn a Certificate of Distinction & Excellence.',
          `Attendance Regularization (${monthlyRegularizations}/Month), Missed Clock-Out & PIP Governance: If you are genuinely unable to clock out on a working day, your attendance row remains open (0 credited hours, temporarily excluded from full-day pay and efficiency) and an automated 8:15 PM IST reminder/Admin flag is triggered. You may still Clock In normally the next working day and submit an Attendance Regularization request (Full Day or Half Day) within your monthly quota of ${monthlyRegularizations} regularization(s) per calendar month; upon Direct Reporting Manager approval, your work hours, pay, and efficiency for that day are restored. Misusing regularizations as unapproved leave is strictly prohibited, shall be recorded as formal misconduct, may be reported to National Employment Verification Registries, and constitutes grounds for termination. Sustaining below 60% monthly efficiency for three (3) consecutive months qualifies an employee for a formal Performance Improvement Plan (PIP).`,
          'If you remain absent without approved leave for consecutive working days, Zivic Nexus shall issue written Absconding / Return-to-Work notices to your registered email. Failure to report back or submit a satisfactory written explanation within the stipulated notice window shall constitute voluntary abandonment of engagement and trigger formal offboarding and legal asset recovery (including BNS §316(4) criminal breach of trust proceedings if company assets are retained).',
        ],
      },
      {
        num: '7.',
        title: `MANDATORY NOTICE PERIOD (${isInternship ? `${noticeDays} DAYS` : `${noticeDays} DAYS CONFIRMED / ${probationNoticeDays} DAYS PROBATION`}), KT, F&F, NRE & BACKGROUND WATCH`,
        paragraphs: [
          isInternship
            ? `Separation & Notice (Internship): Either party may conclude this internship prior to its end date by providing ${noticeDays} days written notice via the Zivic Nexus Staff Portal Resignation module or official email (or pay in lieu thereof where applicable, unless mutually waived in writing by both parties).`
            : `Separation & Statutory Notice (UP Shops & Commercial Establishments Act, 1962 §19–20): Either party may terminate employment without cause by providing ${noticeDays} Days written notice post-confirmation (${probationNoticeDays} Days during the ${probationDays}-day probation period) via the Zivic Nexus Staff Portal Resignation module or official email. If Zivic Nexus elects to relieve you earlier than your notice period, wages in lieu of the unserved notice period shall be paid unless early release without notice pay is mutually agreed in writing. Conversely, any deduction from unpaid wages for employee unserved notice shortfall shall strictly not exceed fifteen (15) days' wages (§20).`,
          'Mandatory 2nd-Last-Week Knowledge Transfer (KT) & Non-Cooperation Consequences: Completing full, Manager-approved Knowledge Transfer (KT) in the second-last week prior to your Last Working Day is mandatory. Refusal or failure to complete KT entitles Zivic Nexus to: (i) withhold the No Dues Certificate (NDC); (ii) freeze Full & Final (F&F) settlement payouts pending clearance; (iii) withhold clean Relieving & Experience Letters; (iv) convert the separation to Termination for Insubordination / Misconduct; and (v) recover notice pay/damages, issue a formal legal notice, or initiate a civil suit under the Indian Contract Act, 1872 (§73) for direct business loss.',
          'IT Asset Return, 2-Working-Day F&F & NRE Classification: Return of all assigned IT hardware assets to the Information Technology Department prior to your Last Working Day is mandatory; the full replacement/repair cost of any unreturned or damaged IT asset shall be recovered from F&F dues. Earned wages due shall be settled within two (2) working days of clean separation (Code on Wages, 2019 §17(2)), along with statutory encashment of unavailed Earned Leave (UP Shops Act §10(7)) and Letter of Completion. Violation of any terms and conditions, NDA breach, absconding, or misconduct may permanently classify you as Not Eligible for Rehire (NRE).',
          'Background Verification & Official Employment Watch: You acknowledge that Zivic Nexus logs verified employment exit dates and reasons on official statutory and industry compliance ecosystems, including: (a) the EPFO Unified Portal (UAN) Date & Reason of Exit (where applicable); and (b) National Employment Verification Registries (such as the NASSCOM National Skills Registry — NSR) to maintain verified employment records and flag serious corporate fraud, absconding, or severe breaches of contract.',
        ],
      },
      {
        num: '8.',
        title: 'ETHICS, ANTI-HARASSMENT & SAFE WORKPLACE POLICY',
        paragraphs: [
          'Zivic Nexus maintains a zero-tolerance policy toward harassment, discrimination, bullying, or unethical conduct of any nature (physical, verbal, or digital). Every employee and intern is entitled to a safe, dignified, and professional work environment. Any violation shall result in immediate disciplinary action up to termination and applicable legal remedies.',
        ],
      },
      {
        num: '9.',
        title: 'NON-SOLICITATION, LAWFUL TRADE MOBILITY & MEDIA POLICY',
        paragraphs: [
          'During your tenure and for twelve (12) months following separation, you shall not directly or indirectly solicit or induce any Zivic Nexus employee, intern, client, or marketplace vendor to leave or discontinue business with Zivic Nexus. In compliance with Section 27 of the Indian Contract Act, 1872, nothing in this agreement imposes a post-separation restraint on lawful employment or profession, subject strictly to your perpetual Non-Disclosure (Clause 3) and Intellectual Property (Clause 4) obligations.',
          'You shall not make derogatory or defamatory statements about Zivic Nexus, its team, clients, or partners, nor interact with press/media or publish official statements on behalf of Zivic Nexus without express prior written consent from the Proprietor.',
        ],
      },
      {
        num: '10.',
        title: 'MANDATORY PRE-BOARDING DOCUMENTATION CHECKLIST',
        paragraphs: [
          `Before or upon joining, you must upload clear digital scans of the following verification documents in the Zivic Nexus Staff Portal (${PORTAL_URL}) Onboarding flow:`,
          'i. 10th Class Marksheet / Certificate (Proof of Date of Birth)    ii. 12th Class Marksheet / Certificate\niii. Graduation Marksheet / Degree / Current College ID Card       iv. Aadhaar Card (Identity & Address Proof)\nv. PAN Card (Tax & Payroll Compliance)                             vi. Character Certificate (College / Gazetted Officer)\nvii. Recent Passport-Size Photograph (clear front-facing photo for Staff Portal profile & Face ID verification).',
        ],
      },
      {
        num: '11.',
        title: 'DISPUTE JURISDICTION, SEVERABILITY & ENTIRE AGREEMENT',
        paragraphs: [
          'This Offer Cum Appointment Letter and its Annexures I & II constitute the complete and entire agreement between you and Zivic Nexus, superseding all prior oral or written discussions. If any single clause is held unenforceable under applicable law, all remaining clauses shall remain in full force and effect.',
          'This agreement shall be governed by and construed in accordance with the laws of India. It is expressly agreed that any dispute, claim, or legal proceeding arising out of or relating to this engagement shall be subject to the exclusive jurisdiction of the competent courts at Lucknow, Uttar Pradesh, India.',
        ],
      },
    ]

    for (const clause of legalClauses) {
      // Measure first paragraph + heading so heading is never orphaned
      const firstParaH = doc
        .font('Helvetica')
        .fontSize(8.7)
        .heightOfString(clause.paragraphs[0], { width: CONTENT_W - 18, lineGap: 2.5 })
      ensureSpace(16 + firstParaH + 8)

      doc
        .font('Helvetica-Bold')
        .fontSize(9.2)
        .fillColor(NAVY)
        .text(`${clause.num}  ${clause.title}`, M_L, y, { width: CONTENT_W })
      y = doc.y + 4

      for (const para of clause.paragraphs) {
        const ph = doc
          .font('Helvetica')
          .fontSize(8.6)
          .heightOfString(para, { width: CONTENT_W - 18, lineGap: 2.1 })
        ensureSpace(ph + 6)
        doc
          .font('Helvetica')
          .fontSize(8.6)
          .fillColor(SLATE_TEXT)
          .text(para, M_L + 18, y, { width: CONTENT_W - 18, lineGap: 2.1 })
        y = doc.y + 4
      }
      y += 5
    }

    // =====================================================================
    // FINAL COUNTER-SIGNATURE & DIGITAL AUDIT BLOCK (End of Annexure II)
    // =====================================================================
    ensureSpace(185)
    y += 8
    doc.moveTo(M_L, y).lineTo(PAGE_W - M_R, y).lineWidth(1).strokeColor(ORANGE).stroke()
    y += 12

    doc
      .font('Helvetica-Bold')
      .fontSize(9.5)
      .fillColor(NAVY)
      .text('FINAL ACCEPTANCE & COUNTER-SIGNATURE', M_L, y)
    y += 14
    doc
      .font('Helvetica')
      .fontSize(8.8)
      .fillColor(SLATE_TEXT)
      .text(
        'I confirm that this Offer Cum Appointment Letter along with Annexure I and Annexure II accurately sets out our mutual understanding, and I unconditionally and irrevocably accept all terms and conditions stated herein.',
        M_L,
        y,
        { width: CONTENT_W, lineGap: 2.5 }
      )
    y = doc.y + 14

    // Left: Zivic Nexus Stamp + Signatory
    drawProprietorStampBlock(M_L, y, true)

    // Right: Candidate Final Acceptance Block
    const finX = M_L + 245
    const finW = CONTENT_W - 245
    if (offer.status === 'accepted') {
      doc.roundedRect(finX, y, finW, 118, 8).fill(EMERALD_BG)
      doc.roundedRect(finX, y, finW, 118, 8).lineWidth(1.2).strokeColor(EMERALD_BORDER).stroke()
      doc
        .font('Helvetica-Bold')
        .fontSize(8.8)
        .fillColor(EMERALD)
        .text('[Verified] DIGITALLY EXECUTED BY CANDIDATE', finX + 10, y + 9)
      doc
        .font('Helvetica-Bold')
        .fontSize(10.5)
        .fillColor(NAVY)
        .text(sanitizePdfText(offer.signed_name || candidateName), finX + 10, y + 25)
      doc
        .font('Helvetica')
        .fontSize(8)
        .fillColor(SLATE_TEXT)
        .text(
          `Email: ${candidateEmail}\nAccepted Timestamp: ${formatIstTimestamp(offer.accepted_at)}\nIP Address: ${sanitizePdfText(
            offer.accepted_ip || 'Recorded'
          )}\nCloudflare D1 Record: ${offer.id}`,
          finX + 10,
          y + 42,
          { width: finW - 20, lineGap: 2.8 }
        )
    } else {
      doc.roundedRect(finX, y, finW, 118, 8).fill(LIGHT_BG)
      doc.roundedRect(finX, y, finW, 118, 8).lineWidth(0.8).strokeColor(BORDER).stroke()
      doc
        .font('Helvetica-Bold')
        .fontSize(8.8)
        .fillColor(NAVY)
        .text('ACCEPTED BY CANDIDATE', finX + 12, y + 10)
      doc
        .font('Helvetica')
        .fontSize(8.5)
        .fillColor(SLATE_TEXT)
        .text(`Candidate Name: ${candidateName}`, finX + 12, y + 28, { width: finW - 24 })
        .text('Signature: ____________________________', finX + 12, y + 54)
        .text('Date: _________________________________', finX + 12, y + 76)
        .fontSize(7.5)
        .fillColor(MUTED)
        .text('Or sign digitally via your secure Zivic Nexus Offer Portal link.', finX + 12, y + 98, {
          width: finW - 24,
        })
    }

    // =====================================================================
    // PASS 2: STAMP RUNNING HEADERS & FOOTERS ON EVERY PAGE (Page X of Y)
    // =====================================================================
    const totalPages = doc.bufferedPageRange().count
    for (let i = 0; i < totalPages; i++) {
      doc.switchToPage(i)
      const meta = pageMeta[i] || { style: 'formal', sectionLabel: 'Offer Letter' }

      // Running Top Letterhead on all 'formal' pages (Page 5 onwards)
      if (meta.style === 'formal') {
        // Subtle dotted accent bar at top (inspired by Jio's clean letterhead top bar)
        doc.rect(0, 0, PAGE_W, 5).fill(NAVY)
        doc.rect(PAGE_W * 0.65, 0, PAGE_W * 0.35, 5).fill(ORANGE)

        if (logoBuf) {
          try {
            doc.image(logoBuf, M_L, 14, { fit: [52, 34] })
          } catch {
            // ignore
          }
        }
        doc
          .font('Helvetica-Bold')
          .fontSize(12)
          .fillColor(NAVY)
          .text('ZIVIC NEXUS', M_L + 58, 18)
        doc
          .font('Helvetica')
          .fontSize(7.5)
          .fillColor(ORANGE)
          .text('AI-ORIENTED DIGITAL PLATFORM', M_L + 58, 33)

        // Right-aligned section & date
        doc
          .font('Helvetica-Bold')
          .fontSize(9.5)
          .fillColor(NAVY)
          .text(meta.sectionLabel, M_L, 18, { width: CONTENT_W, align: 'right' })
        doc
          .font('Helvetica')
          .fontSize(8)
          .fillColor(MUTED)
          .text(`Date: ${issueDateShort}`, M_L, 32, { width: CONTENT_W, align: 'right' })

        // Candidate + Offer Ref sub-strip
        doc.moveTo(M_L, 54).lineTo(PAGE_W - M_R, 54).lineWidth(0.6).strokeColor(BORDER).stroke()
        doc
          .font('Helvetica-Bold')
          .fontSize(8.5)
          .fillColor(SLATE_TEXT)
          .text(candidateName, M_L, 60)
        doc
          .font('Helvetica')
          .fontSize(8)
          .fillColor(MUTED)
          .text(`Ref: ${offerRef}`, M_L, 73)
        doc
          .font('Helvetica')
          .fontSize(8)
          .fillColor(offer.status === 'accepted' ? EMERALD : MUTED)
          .text(
            offer.status === 'accepted' ? 'STATUS: DIGITALLY ACCEPTED' : `VALID UNTIL: ${formatDateShort(expiryIso)}`,
            M_L,
            66,
            { width: CONTENT_W, align: 'right' }
          )
        doc.moveTo(M_L, 88).lineTo(PAGE_W - M_R, 88).lineWidth(0.5).strokeColor('#E2E8F0').stroke()
      }

      // Running Footer on EVERY page
      doc.moveTo(M_L, FOOTER_Y).lineTo(PAGE_W - M_R, FOOTER_Y).lineWidth(0.6).strokeColor(ORANGE_BORDER).stroke()

      doc
        .font('Helvetica')
        .fontSize(7.8)
        .fillColor(MUTED)
        .text(`Date: ${issueDateShort}`, M_L, FOOTER_Y + 6, { lineBreak: false })

      doc
        .font('Helvetica-Bold')
        .fontSize(7.8)
        .fillColor(NAVY)
        .text(`Page ${i + 1} of ${totalPages}`, PAGE_W - M_R - 80, FOOTER_Y + 6, {
          width: 80,
          align: 'right',
          lineBreak: false,
        })

      if (meta.style !== 'cover') {
        doc
          .font('Helvetica-Bold')
          .fontSize(7.2)
          .fillColor(SLATE_TEXT)
          .text(
            `${COMPANY_LEGAL}  -  ${COMPANY_WEBSITE}  -  ${COMPANY_SUPPORT_EMAIL}`,
            M_L,
            FOOTER_Y + 18,
            { width: CONTENT_W, align: 'center', lineBreak: false }
          )
        doc
          .font('Helvetica')
          .fontSize(6.8)
          .fillColor(MUTED)
          .text(`Registered Office: ${COMPANY_ADDRESS}`, M_L, FOOTER_Y + 29, {
            width: CONTENT_W,
            align: 'center',
            lineBreak: false,
          })
      }
    }

    doc.end()
  })
}
