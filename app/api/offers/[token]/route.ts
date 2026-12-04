import { NextResponse, type NextRequest } from 'next/server'
import { getOfferByToken, recordOfferDecisionInD1 } from '@/lib/offers-d1'
import { buildOfferRef, generateOfferLetterPdf, getOfferExpiryIso } from '@/lib/offer-letter-pdf'
import { getLarkTenantAccessToken } from '@/lib/lark'
import { sendEmail } from '@/lib/email'
import { escapeHtml } from '@/lib/security-utils'

export const dynamic = 'force-dynamic'

const LARK_API_BASE = 'https://open.larksuite.com/open-apis'
const BASE_TOKEN = process.env.LARK_HIRING_BASE_TOKEN?.trim() || 'UPjZbxNA3asuOasy0AgjChX6pbf'
const TABLE_ID = process.env.LARK_HIRING_TABLE_ID?.trim() || 'tblHU7E2Zrft5keP'

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ token: string }> }
) {
  const { token } = await context.params
  if (!token) return NextResponse.json({ error: 'Missing offer token' }, { status: 400 })

  try {
    const offer = await getOfferByToken(token)
    if (!offer) {
      return NextResponse.json({ error: 'Offer link not found or expired.' }, { status: 404 })
    }
    return NextResponse.json({ offer })
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Could not load offer' }, { status: 500 })
  }
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ token: string }> }
) {
  const { token } = await context.params
  if (!token) return NextResponse.json({ error: 'Missing offer token' }, { status: 400 })

  const body = (await request.json()) as {
    decision?: 'accepted' | 'declined'
    signed_name?: string
  }

  if (body.decision !== 'accepted' && body.decision !== 'declined') {
    return NextResponse.json({ error: 'Invalid decision.' }, { status: 400 })
  }

  const signedName = (body.signed_name || '').trim()
  if (!signedName || signedName.length < 2) {
    return NextResponse.json({ error: 'Please type your full name as your digital signature.' }, { status: 400 })
  }

  const existing = await getOfferByToken(token)
  if (!existing) {
    return NextResponse.json({ error: 'Offer not found.' }, { status: 404 })
  }
  if (existing.status !== 'sent') {
    return NextResponse.json(
      { error: `This offer was already ${existing.status}.`, offer: existing },
      { status: 409 }
    )
  }

  // Enforce automatic withdrawal / offer expiry (matching configured offer validity)
  const expiryIso = getOfferExpiryIso(existing)
  const expiryTime = new Date(expiryIso).getTime()
  const issuedTime = new Date(existing.created_at || Date.now()).getTime()
  const validDays =
    !Number.isNaN(issuedTime) && !Number.isNaN(expiryTime) && expiryTime > issuedTime
      ? Math.max(1, Math.round((expiryTime - issuedTime) / (24 * 60 * 60 * 1000)))
      : 10
  if (!Number.isNaN(expiryTime) && Date.now() > expiryTime) {
    return NextResponse.json(
      {
        error: `This Offer Cum Appointment Letter has expired (${validDays}-day validity window elapsed) and stands automatically withdrawn. Please contact Zivic Nexus HR if you require a re-issued offer.`,
        expired: true,
        offer: existing,
      },
      { status: 410 }
    )
  }

  const ip =
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    request.headers.get('x-real-ip') ||
    null
  const userAgent = request.headers.get('user-agent') || null

  const updated = await recordOfferDecisionInD1({
    token,
    status: body.decision,
    signedName,
    ipAddress: ip,
    userAgent,
  })

  // Update Lark Base candidate status
  if (existing.lark_record_id) {
    try {
      const larkToken = await getLarkTenantAccessToken()
      await fetch(
        `${LARK_API_BASE}/bitable/v1/apps/${BASE_TOKEN}/tables/${TABLE_ID}/records/${encodeURIComponent(existing.lark_record_id)}`,
        {
          method: 'PUT',
          headers: {
            Authorization: `Bearer ${larkToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            fields:
              body.decision === 'accepted'
                ? { 'Offer Status': 'Accepted', 'Hiring Status': 'Hired' }
                : { 'Offer Status': 'Declined' },
          }),
          cache: 'no-store',
        }
      )
    } catch {
      // Non-blocking
    }
  }

  // Archive signed acceptance email (with Countersigned Executed PDF attached) to BOTH candidate & Founder inbox
  const founderEmail = process.env.NOTIFICATION_EMAIL?.trim() || 'founder@team.zivicnexus.com'
  const decisionLabel = body.decision === 'accepted' ? 'ACCEPTED' : 'DECLINED'
  const offerRef = buildOfferRef(existing)

  let signedPdfAttachments: { filename: string; content: Buffer }[] | undefined
  if (body.decision === 'accepted' && updated) {
    try {
      const signedPdf = await generateOfferLetterPdf(updated)
      const safeName = (existing.candidate_name || 'Candidate')
        .replace(/[^a-zA-Z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 40)
      signedPdfAttachments = [
        {
          filename: `Zivic_Nexus_Signed_Offer_Letter_${safeName}.pdf`,
          content: signedPdf,
        },
      ]
    } catch (err) {
      console.error('[Offer Acceptance] Signed PDF generation failed:', err)
    }
  }

  const safeOfferRef = escapeHtml(offerRef)
  const safeCandidateName = escapeHtml(existing.candidate_name)
  const safeCandidateEmail = escapeHtml(existing.candidate_email)
  const safeRoleTitle = escapeHtml(existing.role_title)
  const safeSignedName = escapeHtml(signedName)
  const safeIp = escapeHtml(ip || 'Recorded')
  const safeRecordId = escapeHtml(existing.id)
  const safeTimestamp = escapeHtml(updated?.accepted_at || new Date().toISOString())

  await sendEmail({
    to: [existing.candidate_email, founderEmail],
    subject: `Offer ${decisionLabel} — ${existing.candidate_name} (${existing.role_title}) [${offerRef}]`,
    skipLarkBot: true,
    attachments: signedPdfAttachments,
    html: `
      <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;padding:24px;border:1px solid #e5e7eb;border-radius:14px;">
        <h2 style="margin:0 0 8px;color:${body.decision === 'accepted' ? '#059669' : '#dc2626'};">
          Offer ${decisionLabel} — ${safeOfferRef}
        </h2>
        <p style="font-size:14px;line-height:1.6;">
          <strong>${safeCandidateName}</strong> (${safeCandidateEmail}) has digitally <strong>${body.decision}</strong> the offer for <strong>${safeRoleTitle}</strong> at Zivic Nexus.
          ${body.decision === 'accepted' ? 'The countersigned official Offer Cum Appointment Letter PDF (bearing both the Zivic Nexus Proprietor stamp and candidate digital audit stamp) is attached for your permanent records.' : ''}
        </p>
        <div style="background:#f9fafb;border:1px solid #e5e7eb;border-radius:10px;padding:12px;font-size:12px;line-height:1.75;">
          <div><strong>Offer Reference:</strong> ${safeOfferRef}</div>
          <div><strong>Digital Signature:</strong> ${safeSignedName}</div>
          <div><strong>Timestamp (UTC):</strong> ${safeTimestamp}</div>
          <div><strong>IP Address:</strong> ${safeIp}</div>
          <div><strong>Mandatory Notice Period:</strong> ${existing.notice_period_days} Days</div>
          <div><strong>Logged in Cloudflare D1:</strong> Record ID <code>${safeRecordId}</code></div>
        </div>
        ${
          body.decision === 'accepted'
            ? `<div style="margin-top:14px;padding:12px 14px;background:#f0f9ff;border:1px solid #bae6fd;border-radius:10px;font-size:12.5px;line-height:1.65;color:#0c4a6e;">
                <strong>What happens next:</strong> We will deliver you your official email ID and password. Using them, first log in at
                <a href="https://www.larksuite.com/" style="color:#0369a1;">www.larksuite.com</a> in your browser, then open
                <a href="https://zivicnexus.com/company" style="color:#0369a1;">zivicnexus.com/company</a> and sign in using Lark.
              </div>`
            : ''
        }
      </div>
    `,
  }).catch(() => {})

  return NextResponse.json({ success: true, offer: updated })
}
