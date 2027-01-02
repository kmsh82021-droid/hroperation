import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { generateOfferLetterPdf } from '../lib/offer-letter-pdf.ts'
import { sanitizeHttpUrl } from '../lib/security-utils.ts'

/**
 * Extract readable text per page from all FlateDecode content streams in a pdfkit Buffer.
 * pdfkit writes Helvetica text runs as hex strings `<...>` inside TJ arrays (and occasionally `(...)`).
 */
function extractPdfPagesText(pdfBuffer) {
  const raw = pdfBuffer.toString('latin1')
  const pageMatches = raw.match(/\/Type\s*\/Page\b(?!s)/g) || []
  const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g
  const pages = []
  let match
  while ((match = streamRegex.exec(raw)) !== null) {
    const streamBytes = Buffer.from(match[1], 'latin1')
    try {
      const inflated = zlib.inflateSync(streamBytes).toString('latin1')
      if (!inflated.includes('TJ') && !inflated.includes('Tj')) continue
      // Decode hex strings inside TJ/Tj operators; join within a TJ array directly, space across lines
      const tjBlocks = inflated.match(/\[[^\]]*\]\s*TJ|<[0-9a-fA-F]+>\s*Tj|\([^)]*\)\s*Tj/g) || []
      const lines = tjBlocks.map((block) => {
        const parts = []
        const tokenRe = /<([0-9a-fA-F]+)>|\(([^)\\]*(?:\\.[^)\\]*)*)\)/g
        let tok
        while ((tok = tokenRe.exec(block)) !== null) {
          if (tok[1]) {
            parts.push(Buffer.from(tok[1], 'hex').toString('latin1'))
          } else if (tok[2]) {
            parts.push(tok[2].replace(/\\([()\\])/g, '$1'))
          }
        }
        return parts.join('')
      })
      pages.push(lines.join(' ').replace(/\s+/g, ' ').trim())
    } catch {
      // Non-FlateDecode stream (e.g., embedded image) — ignore
    }
  }
  return {
    pageCount: pageMatches.length,
    pages,
  }
}

/**
 * Computes the maximum body text Y coordinate (top-down, A4 height = 841.89pt, footer divider at 782pt)
 * on a 1-indexed page, excluding the running footer text below y=785.
 */
function getPageBodyMaxY(pdfBuffer, targetPageOneBased) {
  const raw = pdfBuffer.toString('latin1')
  const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g
  let match
  let pageNum = 0
  while ((match = streamRegex.exec(raw)) !== null) {
    try {
      const inflated = zlib.inflateSync(Buffer.from(match[1], 'latin1')).toString('latin1')
      if (!inflated.includes('BT') || !inflated.includes('Tm')) continue
      pageNum++
      if (pageNum !== targetPageOneBased) continue

      let maxBodyY = 0
      const tmRe = /1 0 0 1 ([0-9.-]+) ([0-9.-]+) Tm/g
      let t
      while ((t = tmRe.exec(inflated)) !== null) {
        const docY = 841.89 - parseFloat(t[2])
        // Running footer sits at y >= 788 (line at FOOTER_Y = 782)
        if (docY < 785 && docY > maxBodyY) {
          maxBodyY = docY
        }
      }
      return maxBodyY
    } catch {
      // Non-FlateDecode stream
    }
  }
  return 0
}

function makeSampleOffer(overrides = {}) {
  return {
    id: '11111111-2222-3333-4444-555555555555',
    token: 'sample-token-1234',
    offer_ref: 'ZN/OFFER/20261204/111111',
    expires_at: '2026-12-14T18:29:59.000Z',
    lark_record_id: null,
    candidate_name: 'Aarav Sharma',
    candidate_email: 'aarav.sharma@example.com',
    candidate_phone: '+91 9876543210',
    career_role_id: 'role-1',
    role_title: 'Full-Stack Engineering Intern',
    track: 'Internship',
    department: 'Engineering',
    location: 'Lucknow / Hybrid',
    duration: '6 Months',
    compensation_label: '₹15,000 / month',
    monthly_salary: 15000,
    daily_target_hours: 9,
    working_days_per_month: 26,
    work_timings: 'Mon–Sat, 10:00 AM – 6:30 PM IST',
    notice_period_days: 15,
    casual_leaves: 6,
    holiday_leaves: 4,
    medical_leaves: 4,
    leave_clauses: 'Standard leave approval rules apply.',
    terms_conditions: 'Deliver weekly sprint goals and maintain attendance.',
    joined_date: '2026-12-15',
    status: 'sent',
    signed_name: null,
    accepted_at: null,
    accepted_ip: null,
    user_agent: null,
    sent_by_name: 'Kumar Shaswat',
    created_at: '2026-12-04T08:00:00.000Z',
    ...overrides,
  }
}

test('generateOfferLetterPdf includes mandatory acceptance declaration + Full Name, Application Email, and Phone Number on Page 2 and Page 5', async () => {
  const paidPdf = await generateOfferLetterPdf(makeSampleOffer())
  assert.equal(paidPdf.subarray(0, 5).toString('ascii'), '%PDF-')
  assert.ok(paidPdf.length > 5000, 'PDF buffer should be non-trivial')

  const { pageCount, pages } = extractPdfPagesText(paidPdf)
  assert.ok(pageCount >= 8 && pageCount <= 10, `Expected 8-10 pages without runaway overflow, got ${pageCount}`)
  assert.ok(pages.length >= 5, `Expected at least 5 text pages, got ${pages.length}`)

  const page2Text = pages[1]
  const page5Text = pages[4]

  // Both Page 2 Step 1 and Page 5 Clause 04 must require Name, Email, and Phone Number + declaration
  for (const [label, pageText] of [
    ['Page 2 Step 1', page2Text],
    ['Page 5 Clause 04', page5Text],
  ]) {
    assert.ok(
      pageText.includes('Full Name, Application Email, and Phone Number'),
      `${label} must explicitly require Full Name, Application Email, and Phone Number`
    )
    assert.ok(
      pageText.includes('I accept this offer in my full consciousness and agree to all terms, conditions, and company compliances.'),
      `${label} must include the exact mandatory acceptance declaration`
    )
    assert.ok(
      pageText.includes('contact@zivicnexus.com'),
      `${label} must instruct candidate to email contact@zivicnexus.com`
    )
  }

  // Also verify unpaid internship + null phone + accepted countersigned variant render cleanly
  const unpaidAcceptedPdf = await generateOfferLetterPdf(
    makeSampleOffer({
      monthly_salary: 0,
      candidate_phone: null,
      status: 'accepted',
      signed_name: 'Aarav Sharma',
      accepted_at: '2026-12-05T10:00:00.000Z',
      accepted_ip: '203.0.113.10',
    })
  )
  assert.equal(unpaidAcceptedPdf.subarray(0, 5).toString('ascii'), '%PDF-')
  const unpaidInfo = extractPdfPagesText(unpaidAcceptedPdf)
  assert.ok(unpaidInfo.pageCount >= 8 && unpaidInfo.pageCount <= 10)
})

test('offer email route and public offer acceptance page include Full Name, Application Email, and Application Phone in instructions and mailto body', () => {
  const root = process.cwd()
  const adminRoute = fs.readFileSync(path.join(root, 'app/api/admin/offers/route.ts'), 'utf8')
  const publicPage = fs.readFileSync(path.join(root, 'app/offer/[token]/page.tsx'), 'utf8')

  for (const [label, src] of [
    ['app/api/admin/offers/route.ts', adminRoute],
    ['app/offer/[token]/page.tsx', publicPage],
  ]) {
    assert.ok(src.includes('Full Name:'), `${label} mailtoBody must include Full Name`)
    assert.ok(src.includes('Application Email:'), `${label} mailtoBody must include Application Email`)
    assert.ok(src.includes('Application Phone:'), `${label} mailtoBody must include Application Phone`)
    assert.ok(
      src.includes('[Phone number used in application]'),
      `${label} must fall back to [Phone number used in application] when candidate_phone is absent`
    )
    assert.ok(src.includes('Track:'), `${label} mailtoBody must include Track`)
    assert.ok(
      /internship\/full-time application submission/i.test(src),
      `${label} must instruct candidate to include details used during internship/full-time application submission`
    )
  }

  assert.ok(
    /candidate_phone\?:\s*string\s*\|\s*null/.test(publicPage),
    'OfferData in app/offer/[token]/page.tsx must declare candidate_phone?: string | null'
  )

  // Security & validity consistency: offer routes must escape HTML and compute validity dynamically
  const publicRoute = fs.readFileSync(path.join(root, 'app/api/offers/[token]/route.ts'), 'utf8')
  assert.ok(adminRoute.includes('escapeHtml('), 'app/api/admin/offers/route.ts must HTML-escape dynamic email fields')
  assert.ok(publicRoute.includes('escapeHtml('), 'app/api/offers/[token]/route.ts must HTML-escape untrusted signedName and offer fields')
  assert.ok(!publicRoute.includes('10-day validity window'), 'app/api/offers/[token]/route.ts must not hardcode 10-day validity')
  assert.ok(!publicPage.includes('valid for 10 days'), 'app/offer/[token]/page.tsx must not hardcode 10 days validity')
})

test('generateOfferLetterPdf keeps Page 2 and Page 5 strictly above footer line (y <= 770) even with long fields', async () => {
  const worstCasePaidAccepted = await generateOfferLetterPdf(
    makeSampleOffer({
      id: 'offer-test-long-99999999-aaaa-bbbb-cccc',
      offer_ref: 'ZN/OFFER/20261204/LONGREF99',
      candidate_name: 'Venkateshwar Subramanian Krishnamurthy',
      candidate_email: 'venkateshwar.krishnamurthy.longemail@example.com',
      role_title: 'Principal Full-Stack AI Systems & Digital Marketing Automation Architect',
      track: 'Full-Time',
      department: 'Engineering, Product & AI Growth Operations',
      location: 'Lucknow / Hybrid (Headquarters & Remote Client Sites)',
      duration: '6 Months Probation + Full-Time Conversion',
      last_working_date: '2027-06-10',
      monthly_salary: 125450,
      work_timings: 'Monday to Saturday, 10:00 AM to 6:30 PM IST with Alternate Saturday Half-Day',
      notice_period_days: 60,
      status: 'accepted',
      signed_name: 'Venkateshwar Subramanian Krishnamurthy',
      accepted_at: '2026-12-05T10:30:00.000Z',
      accepted_ip: '2401:4900:1c2a:9b40:1234:5678:9abc:def0',
    })
  )

  const page2MaxY = getPageBodyMaxY(worstCasePaidAccepted, 2)
  const page5MaxY = getPageBodyMaxY(worstCasePaidAccepted, 5)
  assert.ok(page2MaxY > 0 && page2MaxY <= 770, `Page 2 body bottom (${page2MaxY}) must stay clear of footer at y=782`)
  assert.ok(page5MaxY > 0 && page5MaxY <= 770, `Page 5 body bottom (${page5MaxY}) must stay clear of footer at y=782`)

  const worstCasePending = await generateOfferLetterPdf(
    makeSampleOffer({
      role_title: 'Principal Full-Stack AI Systems & Digital Marketing Automation Architect',
      track: 'Full-Time',
      department: 'Engineering, Product & AI Growth Operations',
      location: 'Lucknow / Hybrid (Headquarters & Remote Client Sites)',
      duration: '6 Months Probation + Full-Time Conversion',
      last_working_date: '2027-06-10',
      monthly_salary: 125450,
      work_timings: 'Monday to Saturday, 10:00 AM to 6:30 PM IST with Alternate Saturday Half-Day',
      status: 'sent',
    })
  )
  const pendingPage5MaxY = getPageBodyMaxY(worstCasePending, 5)
  assert.ok(
    pendingPage5MaxY > 0 && pendingPage5MaxY <= 770,
    `Pending Page 5 body bottom (${pendingPage5MaxY}) must stay clear of footer at y=782`
  )
})

test('sanitizeHttpUrl accepts only http(s) URLs and rejects unsafe schemes', () => {
  assert.equal(sanitizeHttpUrl('https://meet.google.com/abc-defg-hij'), 'https://meet.google.com/abc-defg-hij')
  assert.equal(sanitizeHttpUrl('  http://vc.larksuite.com/j/12345  '), 'http://vc.larksuite.com/j/12345')
  assert.equal(sanitizeHttpUrl('javascript:alert(1)'), null)
  assert.equal(sanitizeHttpUrl('data:text/html,<script>alert(1)</script>'), null)
  assert.equal(sanitizeHttpUrl('not-a-valid-url'), null)
  assert.equal(sanitizeHttpUrl(''), null)
  assert.equal(sanitizeHttpUrl(null), null)
})

test('onboarding date, timings, and meet link are included in offer acceptance email, PDF, and portal UI', async () => {
  const pdfWithOnboarding = await generateOfferLetterPdf(
    makeSampleOffer({
      joined_date: '2026-12-10',
      onboarding_date: '2026-12-08',
      onboarding_time: '11:00 AM - 12:00 PM IST',
      onboarding_meet_link: 'https://meet.google.com/znx-onboard-123',
      status: 'accepted',
      signed_name: 'Aarav Sharma',
      accepted_at: '2026-12-05T10:30:00.000Z',
    })
  )
  const { pages } = extractPdfPagesText(pdfWithOnboarding)
  const page2Text = pages[1] || ''
  assert.ok(page2Text.includes('8 December 2026'), 'Page 2 PDF must include Onboarding Date')
  assert.ok(page2Text.includes('11:00 AM - 12:00 PM IST'), 'Page 2 PDF must include Onboarding Timings')
  assert.ok(
    page2Text.includes('https://meet.google.com/znx-onboard-123'),
    'Page 2 PDF must include Onboarding Meet Link'
  )
  const page2MaxY = getPageBodyMaxY(pdfWithOnboarding, 2)
  assert.ok(page2MaxY > 0 && page2MaxY <= 770, `Page 2 with onboarding info (${page2MaxY}) must stay clear of footer`)

  const root = path.resolve(import.meta.dirname, '..')
  const acceptRoute = fs.readFileSync(path.join(root, 'app/api/offers/[token]/route.ts'), 'utf8')
  const adminOfferRoute = fs.readFileSync(path.join(root, 'app/api/admin/offers/route.ts'), 'utf8')
  const rolesRoute = fs.readFileSync(path.join(root, 'app/api/admin/roles/route.ts'), 'utf8')
  const offerPage = fs.readFileSync(path.join(root, 'app/offer/[token]/page.tsx'), 'utf8')

  for (const [name, src] of [
    ['app/api/offers/[token]/route.ts', acceptRoute],
    ['app/api/admin/offers/route.ts', adminOfferRoute],
  ]) {
    assert.ok(src.includes('Joining Date:'), `${name} email must display Joining Date`)
    assert.ok(src.includes('Onboarding Date:'), `${name} email must display Onboarding Date`)
    assert.ok(src.includes('Onboarding Meeting Timings:'), `${name} email must display Onboarding Meeting Timings`)
    assert.ok(src.includes('Onboarding Meet Link:'), `${name} email must display Onboarding Meet Link`)
    assert.ok(src.includes('sanitizeHttpUrl('), `${name} must sanitize meet link with sanitizeHttpUrl`)
  }
  assert.ok(rolesRoute.includes('upsertRoleScheduleInD1'), 'roles route must persist onboarding schedules in D1')
  assert.ok(offerPage.includes('Join Onboarding Meeting'), 'public offer page must show onboarding meeting CTA')
})

test('last_working_date is included in Offer PDF, emails, credentials email, and offer portal', async () => {
  const pdfWithEnd = await generateOfferLetterPdf(
    makeSampleOffer({
      joined_date: '2026-12-10',
      last_working_date: '2027-06-10',
      status: 'accepted',
      signed_name: 'Aarav Sharma',
    })
  )
  const { pages } = extractPdfPagesText(pdfWithEnd)
  const allText = pages.join(' ')
  assert.ok(allText.includes('10 June 2027'), 'Offer PDF must render formatted Last Date of Work')

  const root = path.resolve(import.meta.dirname, '..')
  for (const rel of [
    'app/api/admin/offers/route.ts',
    'app/api/offers/[token]/route.ts',
    'app/api/admin/offers/credentials/route.ts',
    'app/offer/[token]/page.tsx',
  ]) {
    const src = fs.readFileSync(path.join(root, rel), 'utf8')
    assert.ok(src.includes('Last Date of Work'), `${rel} must include Last Date of Work`)
  }
})

test('permanent company-wide policy (45m + 30m breaks, 46.5h/wk, probation-gated >90% flexible hours) is embedded in EVERY Offer PDF even with blank role terms', async () => {
  const bareRolePdf = await generateOfferLetterPdf(
    makeSampleOffer({
      role_title: 'Brand New Future Role',
      work_timings: '',
      terms_conditions: '',
    })
  )
  const { pages } = extractPdfPagesText(bareRolePdf)
  const allText = pages.join(' ')

  assert.ok(allText.includes('forty-five (45) minutes'), 'Permanent Offer PDF must include 45-minute Break 1')
  assert.ok(allText.includes('thirty (30) minutes'), 'Permanent Offer PDF must include 30-minute Break 2')
  assert.ok(allText.includes('46.5 active working hours per week'), 'Permanent Offer PDF must specify 46.5 active hrs/week')
  assert.ok(allText.includes('NOT permitted during the Probation Period'), 'Permanent Offer PDF must prohibit flex hours during probation')
  assert.ok(allText.includes('strictly above 90% (>90%)'), 'Permanent Offer PDF must enforce >90% probation efficiency gate')
  assert.ok(allText.includes('100% on-time deadline adherence'), 'Permanent Offer PDF must require 100% deadline adherence')
  assert.ok(allText.includes('automatically revokes flexible working hours'), 'Permanent Offer PDF must auto-revoke flex hours <90%')
  assert.ok(!allText.includes('3:00 PM IST and clocking out at 12:00 AM'), 'Legacy unconditional flex example must be removed')
})

test('Joining Date Deferral & Automatic Tenure Shift clause is embedded in both Internship and Full-Time Offer PDFs', async () => {
  const internPdf = await generateOfferLetterPdf(
    makeSampleOffer({ track: 'Internship', duration: '3 Months' })
  )
  const internText = extractPdfPagesText(internPdf).pages.join(' ')
  assert.ok(
    internText.includes('Joining Date Deferral & Automatic Tenure Shift'),
    'Internship PDF must include Joining Date Deferral & Automatic Tenure Shift clause'
  )
  assert.ok(
    internText.includes('automatically shift forward by the corresponding number of calendar days'),
    'Internship PDF must state automatic forward shift of Last Date of Work'
  )

  const ftPdf = await generateOfferLetterPdf(
    makeSampleOffer({ track: 'Full-Time', duration: 'Full-Time', probation_period_days: 90 })
  )
  const ftText = extractPdfPagesText(ftPdf).pages.join(' ')
  assert.ok(
    ftText.includes('Joining Date Deferral & Probation Shift'),
    'Full-Time PDF must include Joining Date Deferral & Probation Shift clause'
  )
})
