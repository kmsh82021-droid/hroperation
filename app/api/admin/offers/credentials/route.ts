import { NextResponse, type NextRequest } from 'next/server'
import { sendEmail } from '@/lib/email'
import { getOfferById, markCredentialsSentInD1 } from '@/lib/offers-d1'
import { getServerAccessContext } from '@/lib/rbac-server'
import { canManageOfficialAccounts } from '@/lib/rbac'
import { writeAuditLog } from '@/lib/audit'
import { escapeHtml } from '@/lib/security-utils'
import { getSupabase2Admin } from '@/lib/supabase/admin2'
import { isAcceptableTempPassword, isOfficialTeamEmail } from '@/lib/official-account'

export const dynamic = 'force-dynamic'

/**
 * POST: email the official @team.zivicnexus.com ID + temporary password to the
 * candidate's PERSONAL application email after they accepted the offer.
 * The password is used only to build the email — never stored or logged.
 */
export async function POST(request: NextRequest) {
  const caller = await getServerAccessContext()
  if (!caller) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!canManageOfficialAccounts(caller.access.accessLevel)) {
    return NextResponse.json(
      { error: 'Only Founder, Admin, Director & HR Admin can send official credentials.' },
      { status: 403 }
    )
  }

  let body: { offer_id?: string; official_email?: string; temp_password?: string }
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 })
  }

  const officialEmail = String(body.official_email || '').trim().toLowerCase()
  const tempPassword = String(body.temp_password || '')

  if (!body.offer_id) {
    return NextResponse.json({ error: 'offer_id is required.' }, { status: 400 })
  }
  if (!isOfficialTeamEmail(officialEmail)) {
    return NextResponse.json(
      { error: 'Official email must be a valid address on @team.zivicnexus.com.' },
      { status: 400 }
    )
  }
  if (!isAcceptableTempPassword(tempPassword)) {
    return NextResponse.json(
      { error: 'Temporary password must be 8–128 characters with no spaces.' },
      { status: 400 }
    )
  }

  const offer = await getOfferById(body.offer_id)
  if (!offer) return NextResponse.json({ error: 'Offer not found.' }, { status: 404 })
  if (offer.status !== 'accepted') {
    return NextResponse.json(
      { error: 'Credentials can only be sent after the candidate has accepted the offer.' },
      { status: 409 }
    )
  }

  const safeName = escapeHtml(offer.candidate_name)
  const safeEmail = escapeHtml(officialEmail)
  const safePassword = escapeHtml(tempPassword)
  const safeRole = escapeHtml(offer.role_title)
  const safeRef = escapeHtml(offer.offer_ref || '')

  const emailRes = await sendEmail({
    to: offer.candidate_email,
    subject: `Your official Zivic Nexus login credentials — ${offer.role_title}`,
    skipLarkBot: true,
    html: `
      <div style="font-family:Arial,Helvetica,sans-serif;max-width:600px;margin:0 auto;padding:26px;border:1px solid #fed7aa;border-radius:16px;color:#111827;background:#ffffff;">
        <p style="margin:0;font-size:11px;font-weight:bold;letter-spacing:1.4px;color:#ea580c;text-transform:uppercase;">Zivic Nexus · Welcome Aboard</p>
        <h2 style="margin:8px 0 6px;font-size:20px;color:#0f172a;">Hi ${safeName}, your official account is ready</h2>
        <p style="font-size:14px;line-height:1.65;color:#1e293b;margin:0 0 14px;">
          Thank you for accepting the offer for <strong>${safeRole}</strong>${safeRef ? ` (Ref: ${safeRef})` : ''}. Here are your official login details:
        </p>
        <div style="background:#fff7ed;border:1px solid #fed7aa;border-radius:12px;padding:14px 16px;font-size:14px;line-height:1.9;">
          <div><strong>Official Email ID:</strong> ${safeEmail}</div>
          <div><strong>Temporary Password:</strong> <code style="background:#ffffff;border:1px solid #fed7aa;border-radius:6px;padding:2px 8px;font-size:14px;">${safePassword}</code></div>
        </div>
        <ol style="font-size:13.5px;line-height:1.75;color:#334155;padding-left:20px;margin:16px 0;">
          <li>Open <a href="https://www.larksuite.com/" style="color:#ea580c;font-weight:bold;">www.larksuite.com</a> in your browser and log in with the official email ID and temporary password above.</li>
          <li>Change your password when Lark asks you to.</li>
          <li>Then open <a href="https://zivicnexus.com/company" style="color:#ea580c;font-weight:bold;">zivicnexus.com/company</a> and sign in using <strong>Lark</strong>.</li>
        </ol>
        <p style="font-size:12.5px;color:#991b1b;background:#fef2f2;border:1px solid #fecaca;border-radius:10px;padding:10px 12px;line-height:1.6;">
          Keep these credentials private. Zivic Nexus will never ask you to share your password.
        </p>
        <p style="font-size:12.5px;color:#475569;margin-top:16px;">
          For any query, email to <a href="mailto:contact@zivicnexus.com" style="color:#ea580c;font-weight:bold;">contact@zivicnexus.com</a>.
        </p>
      </div>
    `,
  })

  if (!emailRes.success) {
    return NextResponse.json(
      { error: emailRes.error || 'Could not send the credentials email.' },
      { status: 502 }
    )
  }

  // Persist ONLY non-secret facts (official email + who/when). Never the password.
  await markCredentialsSentInD1({
    offerId: offer.id,
    officialEmail,
    sentBy: caller.displayName || caller.email,
  })

  // Bind the job terms to the official email so they apply when the new hire signs in via Lark.
  try {
    const sb2 = getSupabase2Admin()
    if (sb2) {
      await sb2
        .from('employee_job_assignments')
        .update({ employee_email: officialEmail })
        .eq('employee_email', offer.candidate_email.trim().toLowerCase())
    }
  } catch (err) {
    console.warn('[Official Account] Could not re-bind job assignment to official email:', err)
  }

  await writeAuditLog({
    actorId: caller.userId,
    actorEmail: caller.email,
    action: 'official_credentials_sent',
    entityTable: 'offer_acceptances',
    entityId: offer.id,
    afterData: { official_email: officialEmail, candidate_email: offer.candidate_email },
  }).catch(() => {})

  return NextResponse.json({ success: true, official_email: officialEmail })
}
