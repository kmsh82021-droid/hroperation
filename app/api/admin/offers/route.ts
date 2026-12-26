import { NextResponse, type NextRequest } from 'next/server'
import { getSupabase2Admin } from '@/lib/supabase/admin2'
import { getLarkTenantAccessToken } from '@/lib/lark'
import { sendEmail } from '@/lib/email'
import { checkNreByEmailInD1, createOfferInD1, getRoleScheduleFromD1, listOffersFromD1 } from '@/lib/offers-d1'
import { markTursoCandidatePromotedToOffer } from '@/lib/turso-recruiting'
import {
  computeAssetCollectionMiddleDate,
  getRoleItAssetFromD1,
  resolveItDepartmentHead,
} from '@/lib/it-assets-d1'
import {
  buildOfferRef,
  generateOfferLetterPdf,
  getOfferExpiryIso,
  type OfferItAssetInfo,
} from '@/lib/offer-letter-pdf'
import { getIstDateString } from '@/lib/payroll'
import { normalizeDobToDdmmyyyy } from '@/lib/employee-id'
import { getServerAccessContext } from '@/lib/rbac-server'
import { escapeHtml, sanitizeHttpUrl } from '@/lib/security-utils'
import {
  canManageOfficialAccounts,
  canOverrideOfferSalary,
  canReadCareerRoles,
  canSendOffers,
  hasPermission,
} from '@/lib/rbac'

export const dynamic = 'force-dynamic'

const LARK_API_BASE = 'https://open.larksuite.com/open-apis'
const BASE_TOKEN = process.env.LARK_HIRING_BASE_TOKEN?.trim() || 'UPjZbxNA3asuOasy0AgjChX6pbf'
const TABLE_ID = process.env.LARK_HIRING_TABLE_ID?.trim() || 'tblHU7E2Zrft5keP'

export async function GET() {
  const caller = await getServerAccessContext()
  if (!caller) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!canReadCareerRoles(caller.access.accessLevel)) {
    return NextResponse.json(
      { error: 'Restricted to Founder, Admin, Director, HR Admin & HR Executive.' },
      { status: 403 }
    )
  }

  try {
    const offers = await listOffersFromD1()
    const canSeeSalary =
      ['founder', 'admin', 'director', 'hr_admin', 'accounts'].includes(caller.access.accessLevel) ||
      hasPermission(caller.access, 'view_compensation')

    const maskedOffers = canSeeSalary
      ? offers
      : offers.map(o => ({
          ...o,
          monthly_salary: 0,
          compensation_label: 'Restricted',
        }))

    return NextResponse.json({
      offers: maskedOffers,
      canSendOffers: canSendOffers(caller.access),
      canOverrideSalary: canOverrideOfferSalary(caller.access),
      canManageOfficialAccounts: canManageOfficialAccounts(caller.access.accessLevel),
    })
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to load offer logs from Cloudflare D1' },
      { status: 500 }
    )
  }
}

export async function POST(request: NextRequest) {
  const caller = await getServerAccessContext()
  if (!caller) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!canSendOffers(caller.access)) {
    return NextResponse.json(
      { error: 'Your access level does not permit sending official offer letters.' },
      { status: 403 }
    )
  }

  const sb2 = getSupabase2Admin()
  if (!sb2) return NextResponse.json({ error: 'Supabase 2 is not configured.' }, { status: 500 })

  const body = (await request.json()) as {
    lark_record_id?: string
    candidate_name?: string
    candidate_email?: string
    candidate_phone?: string
    candidate_dob?: string
    career_role_id?: string
    joined_date?: string
    last_working_date?: string
    onboarding_date?: string
    onboarding_time?: string
    onboarding_meet_link?: string
    monthly_salary?: number | null
    daily_target_hours?: number | null
    working_days_per_month?: number | null
    valid_days?: number | null
    probation_period_days?: number | null
    probation_notice_days?: number | null
    joining_location?: string | null
    monthly_regularizations?: number | null
    override_nre?: boolean
  }

  const candidateEmail = (body.candidate_email || '').trim().toLowerCase()
  const candidateName = (body.candidate_name || '')
    .replace(/\s*\[[^\]]*\]\s*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!candidateEmail || !candidateName || !body.career_role_id) {
    return NextResponse.json(
      { error: 'candidate_name, candidate_email, and career_role_id are required.' },
      { status: 400 }
    )
  }

  // NRE (Not Eligible for Rehire) Guardrail
  const nreHit = await checkNreByEmailInD1(candidateEmail).catch(() => null)
  if (nreHit && !(body.override_nre === true && caller.access.accessLevel === 'founder')) {
    return NextResponse.json(
      {
        error: `Candidate (${candidateEmail}) is flagged NRE (Not Eligible for Rehire): ${nreHit.reason}. Only Founder can override.`,
        nreFlagged: true,
        nreRecord: nreHit,
      },
      { status: 409 }
    )
  }

  const { data: role, error: roleErr } = await sb2
    .from('career_roles')
    .select('*')
    .eq('id', body.career_role_id)
    .maybeSingle()

  if (roleErr || !role) {
    return NextResponse.json({ error: 'Selected job role not found.' }, { status: 404 })
  }

  const roleSchedule = await getRoleScheduleFromD1(role.id)

  const rawJoinedDate =
    body.joined_date !== undefined
      ? (body.joined_date || '').trim()
      : (roleSchedule?.default_joining_date || '').trim()
  if (rawJoinedDate && !/^\d{4}-\d{2}-\d{2}$/.test(rawJoinedDate)) {
    return NextResponse.json({ error: 'Joining date must be YYYY-MM-DD.' }, { status: 400 })
  }
  const joinedDate = rawJoinedDate || getIstDateString()

  const rawLastWorkingDate =
    body.last_working_date !== undefined
      ? (body.last_working_date || '').trim()
      : (roleSchedule?.default_last_working_date || '').trim()
  if (rawLastWorkingDate && !/^\d{4}-\d{2}-\d{2}$/.test(rawLastWorkingDate)) {
    return NextResponse.json({ error: 'Last date of work must be YYYY-MM-DD.' }, { status: 400 })
  }
  if (rawLastWorkingDate && rawLastWorkingDate < joinedDate) {
    return NextResponse.json(
      { error: 'Last date of work cannot be earlier than Joining Date.' },
      { status: 400 }
    )
  }
  const finalLastWorkingDate = rawLastWorkingDate || null

  const rawOnboardingDate =
    body.onboarding_date !== undefined
      ? (body.onboarding_date || '').trim()
      : (roleSchedule?.onboarding_date || '').trim()
  if (rawOnboardingDate && !/^\d{4}-\d{2}-\d{2}$/.test(rawOnboardingDate)) {
    return NextResponse.json({ error: 'Onboarding date must be YYYY-MM-DD.' }, { status: 400 })
  }
  const finalOnboardingDate = rawOnboardingDate || null

  const finalOnboardingTime =
    (
      body.onboarding_time !== undefined
        ? body.onboarding_time || ''
        : roleSchedule?.onboarding_time || ''
    ).trim() || null

  const rawMeetLink = (
    body.onboarding_meet_link !== undefined
      ? body.onboarding_meet_link || ''
      : roleSchedule?.onboarding_meet_link || ''
  ).trim()
  let finalMeetLink: string | null = null
  if (rawMeetLink) {
    const sanitized = sanitizeHttpUrl(rawMeetLink)
    if (!sanitized) {
      return NextResponse.json(
        { error: 'Onboarding meet link must be a valid http:// or https:// URL.' },
        { status: 400 }
      )
    }
    finalMeetLink = sanitized
  }

  // SECURITY INVARIANT: Ignore body.monthly_salary override unless caller is Founder or has `override_offer_salary`
  const allowSalaryOverride = canOverrideOfferSalary(caller.access)
  const finalMonthlySalary =
    allowSalaryOverride &&
    body.monthly_salary != null &&
    Number.isFinite(Number(body.monthly_salary)) &&
    Number(body.monthly_salary) >= 0
      ? Number(body.monthly_salary)
      : Number(role.monthly_salary) || 0

  const finalDailyHours =
    body.daily_target_hours != null && Number(body.daily_target_hours) > 0
      ? Number(body.daily_target_hours)
      : Number(role.daily_target_hours) || 9
  const finalWorkingDays =
    body.working_days_per_month != null && Number(body.working_days_per_month) > 0
      ? Number(body.working_days_per_month)
      : Number(role.working_days_per_month) || 26
  const validDays =
    body.valid_days != null && Number.isFinite(Number(body.valid_days)) && Number(body.valid_days) >= 1
      ? Math.min(60, Math.round(Number(body.valid_days)))
      : 10

  const compensationLabel =
    finalMonthlySalary > 0
      ? `₹${finalMonthlySalary.toLocaleString('en-IN')} / month`
      : role.compensation || 'Unpaid / Performance-based'

  const parsedCandidateDob = body.candidate_dob
    ? normalizeDobToDdmmyyyy(body.candidate_dob)?.isoDate ?? null
    : null

  const offer = await createOfferInD1({
    lark_record_id: body.lark_record_id || null,
    candidate_name: candidateName,
    candidate_email: candidateEmail,
    candidate_phone: body.candidate_phone || null,
    candidate_dob: parsedCandidateDob,
    career_role_id: role.id,
    role_title: role.title,
    track: role.track || 'Internship',
    department: role.department || '',
    location: role.location || 'Lucknow',
    duration: role.duration || '',
    compensation_label: compensationLabel,
    monthly_salary: finalMonthlySalary,
    daily_target_hours: finalDailyHours,
    working_days_per_month: finalWorkingDays,
    work_timings:
      role.work_timings && !/10:00\s*AM\s*[-–—]\s*6:30\s*PM/i.test(role.work_timings)
        ? role.work_timings
        : 'Mon–Sat, 9:00 AM – 6:00 PM IST (incl. 45m + 30m breaks; Flex Hours post-probation >90% eff.)',
    notice_period_days:
      role.notice_period_days != null
        ? Number(role.notice_period_days)
        : role.track === 'Full-Time'
        ? 30
        : 15,
    casual_leaves: Number(role.casual_leaves) || 0,
    holiday_leaves: Number(role.holiday_leaves) || 0,
    medical_leaves: Number(role.medical_leaves) || 0,
    leave_clauses: role.leave_clauses || '',
    terms_conditions: role.terms_conditions || '',
    joined_date: joinedDate,
    last_working_date: finalLastWorkingDate,
    onboarding_date: finalOnboardingDate,
    onboarding_time: finalOnboardingTime,
    onboarding_meet_link: finalMeetLink,
    basic_pct: roleSchedule?.basic_pct != null ? Number(roleSchedule.basic_pct) : 50,
    hra_pct: roleSchedule?.hra_pct != null ? Number(roleSchedule.hra_pct) : 25,
    special_allowance_pct:
      roleSchedule?.special_allowance_pct != null ? Number(roleSchedule.special_allowance_pct) : 25,
    probation_period_days:
      body.probation_period_days != null
        ? Math.max(0, Math.round(Number(body.probation_period_days)))
        : roleSchedule?.probation_period_days != null
        ? Number(roleSchedule.probation_period_days)
        : role.track === 'Full-Time'
        ? 90
        : 0,
    probation_notice_days:
      body.probation_notice_days != null
        ? Math.max(0, Math.round(Number(body.probation_notice_days)))
        : roleSchedule?.probation_notice_days != null
        ? Number(roleSchedule.probation_notice_days)
        : 15,
    joining_location:
      (body.joining_location || '').trim() ||
      (roleSchedule?.joining_location || '').trim() ||
      role.location ||
      'Lucknow',
    monthly_regularizations:
      body.monthly_regularizations != null
        ? Math.max(0, Math.round(Number(body.monthly_regularizations)))
        : roleSchedule?.monthly_regularizations != null
        ? Number(roleSchedule.monthly_regularizations)
        : 2,
    sent_by_name: caller.displayName,
    valid_days: validDays,
  })

  // Mark the pre-hire candidate row in Turso as Selected/Promoted now that an Offer exists in Core HR D1
  await markTursoCandidatePromotedToOffer(candidateEmail, offer.id, role.title).catch(() => {})

  // Branded portal URL directly on company.zivicnexus.com
  const portalOrigin = (process.env.PUBLIC_HR_PORTAL_URL || 'https://company.zivicnexus.com').replace(/\/+$/, '')
  const acceptUrl = `${portalOrigin}/offer/${offer.token}`
  const offerRef = buildOfferRef(offer)
  const expiryDateDisplay = new Date(getOfferExpiryIso(offer)).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  })

  const roleItAsset = await getRoleItAssetFromD1(role.id).catch(() => null)
  const itAssetInfo: OfferItAssetInfo | null = roleItAsset?.asset_title
    ? {
        title: roleItAsset.asset_title,
        description: roleItAsset.asset_description,
        costInr: roleItAsset.asset_cost_inr,
        collectionDate: computeAssetCollectionMiddleDate({
          todayIso: getIstDateString(),
          onboardingDate: finalOnboardingDate,
          explicitDate: roleItAsset.collection_date,
        }),
        collectionLocation: roleItAsset.collection_location,
      }
    : null

  let pdfAttachments: { filename: string; content: Buffer }[] | undefined
  try {
    const pdfBuffer = await generateOfferLetterPdf(offer, itAssetInfo)
    const safeFileCandidate = candidateName
      .replace(/[^a-zA-Z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 40)
    pdfAttachments = [
      {
        filename: `Zivic_Nexus_Offer_Letter_${safeFileCandidate || 'Candidate'}.pdf`,
        content: pdfBuffer,
      },
    ]
  } catch (pdfErr) {
    console.error('[Offers] PDF attachment generation failed (sending HTML email fallback):', pdfErr)
  }

  const totalLeaves = offer.casual_leaves + offer.holiday_leaves + offer.medical_leaves
  const mandatoryReplyDeclaration =
    'I accept this offer in my full consciousness and agree to all terms, conditions, and company compliances.'
  const applicationPhone =
    (offer.candidate_phone || '').trim() || '[Phone number used in application]'
  const mailtoSubject = encodeURIComponent(`Offer Acceptance — ${offer.role_title} (${offerRef})`)
  const mailtoBody = encodeURIComponent(
    `Dear Zivic Nexus Team,\n\n${mandatoryReplyDeclaration}\n\nFull Name: ${candidateName}\nApplication Email: ${candidateEmail}\nApplication Phone: ${applicationPhone}\nRole: ${offer.role_title}\nTrack: ${offer.track}\nOffer Reference: ${offerRef}\nJoining Date: ${offer.joined_date}${offer.last_working_date ? `\nLast Date of Work: ${offer.last_working_date}` : ''}\n\nRegards,\n${candidateName}`
  )
  const mandatoryMailtoUrl = `mailto:contact@zivicnexus.com?subject=${mailtoSubject}&body=${mailtoBody}`

  const safeCandidateName = escapeHtml(candidateName)
  const safeOfferRef = escapeHtml(offerRef)
  const safeExpiryDateDisplay = escapeHtml(expiryDateDisplay)
  const safeRoleTitle = escapeHtml(offer.role_title)
  const safeTrack = escapeHtml(offer.track)
  const safeDepartment = escapeHtml(offer.department)
  const safeDuration = escapeHtml(offer.duration)
  const safeCompLabel = escapeHtml(offer.compensation_label)
  const safeWorkTimings = escapeHtml(offer.work_timings)
  const safeLocation = escapeHtml(offer.location)
  const safeJoinedDate = escapeHtml(offer.joined_date)
  const safeLastWorkingDate = offer.last_working_date ? escapeHtml(offer.last_working_date) : ''
  const safeOnboardingDate = offer.onboarding_date ? escapeHtml(offer.onboarding_date) : ''
  const safeOnboardingTime = offer.onboarding_time ? escapeHtml(offer.onboarding_time) : ''
  const sanitizedMeetUrl = offer.onboarding_meet_link
    ? sanitizeHttpUrl(offer.onboarding_meet_link)
    : null
  const safeMeetUrl = sanitizedMeetUrl ? escapeHtml(sanitizedMeetUrl) : ''
  const safeAcceptUrl = escapeHtml(acceptUrl)
  const safeMailtoUrl = escapeHtml(mandatoryMailtoUrl)

  const emailRes = await sendEmail({
    to: candidateEmail,
    subject: `Official Offer Cum Appointment Letter — ${offer.role_title} at Zivic Nexus (${offerRef})`,
    skipLarkBot: true,
    attachments: pdfAttachments,
    html: `
      <div style="font-family:Arial,Helvetica,sans-serif;max-width:640px;margin:0 auto;padding:28px;border:1px solid #fed7aa;border-radius:16px;color:#111827;background:#ffffff;">
        <div style="border-bottom:3px solid #ea580c;padding-bottom:14px;margin-bottom:20px;">
          <p style="margin:0;font-size:11px;font-weight:bold;letter-spacing:1.4px;color:#ea580c;text-transform:uppercase;">
            Zivic Nexus · Official Offer Cum Appointment Letter
          </p>
          <h2 style="margin:6px 0 2px;color:#0f172a;font-size:21px;">
            Dear ${safeCandidateName}, Greetings and Welcome to the Zivic Nexus Family!
          </h2>
          <p style="margin:0;font-size:12px;color:#64748b;">Reference No: <strong>${safeOfferRef}</strong> · Valid Until: <strong>${safeExpiryDateDisplay}</strong></p>
        </div>

        <p style="font-size:14px;line-height:1.65;color:#1e293b;">
          Further to our discussion and evaluation, we are pleased to offer you the position of
          <strong>${safeRoleTitle}</strong> (${safeTrack} · ${safeDepartment}) at <strong>Zivic Nexus</strong>.
          Please find your complete branded <strong>Offer Cum Appointment Letter Pack (PDF)</strong> enclosed with this email.
        </p>

        <div style="background:#fff7ed;border:1px solid #fed7aa;border-radius:12px;padding:16px;margin:18px 0;font-size:13px;line-height:1.75;">
          <div><strong>Offer Reference:</strong> ${safeOfferRef}</div>
          <div><strong>Role &amp; Department:</strong> ${safeRoleTitle} (${safeTrack} · ${safeDepartment})</div>
          ${offer.duration ? `<div><strong>Duration:</strong> ${safeDuration}</div>` : ''}
          <div><strong>Compensation / Stipend:</strong> ${safeCompLabel}</div>
          <div><strong>Work Timings:</strong> ${safeWorkTimings} (${offer.daily_target_hours} hrs/day · ${offer.working_days_per_month} working days/mo)</div>
          <div><strong>Location:</strong> ${safeLocation}</div>
          <div><strong>Leave Allowance:</strong> ${totalLeaves} Total (${offer.casual_leaves} Casual · ${offer.holiday_leaves} Holiday · ${offer.medical_leaves} Medical) + Company Festive Holidays (Holi, Diwali, Republic Day, etc. — not counted in leaves)</div>
          <div><strong>Attendance &amp; Break Rules:</strong> Fixed Core Hours Mon–Sat, 9:00 AM – 6:00 PM IST (Sunday off) including two daily wellness/stretch breaks (45 min + 30 min = 7h 45m active/day, 46.5h/week; max 9.0h span counted/day; &lt; 8.5h does not count as Full Day). Flexible hours unlock only post-probation with &gt;90% verified efficiency, long-term autonomous work, written Manager approval &amp; 100% deadline adherence.</div>
          <div><strong>Mandatory Notice Period:</strong> ${offer.notice_period_days} Days</div>
          <div><strong>Tentative Joining Date:</strong> ${safeJoinedDate}</div>
          ${safeLastWorkingDate ? `<div><strong>Last Date of Work:</strong> ${safeLastWorkingDate}</div>` : ''}
          ${safeOnboardingDate ? `<div><strong>Onboarding Date:</strong> ${safeOnboardingDate}</div>` : ''}
          ${safeOnboardingTime ? `<div><strong>Onboarding Meeting Timings:</strong> ${safeOnboardingTime}</div>` : ''}
          ${safeMeetUrl ? `<div><strong>Onboarding Meet Link:</strong> <a href="${safeMeetUrl}" style="color:#ea580c;font-weight:bold;">${safeMeetUrl}</a></div>` : ''}
          ${
            itAssetInfo
              ? `<div style="margin-top:8px;padding-top:8px;border-top:1px dashed #cbd5e1;"><strong>IT Asset Collection (Before HR Onboarding):</strong> ${escapeHtml(itAssetInfo.title)}${
                  itAssetInfo.description ? ` — ${escapeHtml(itAssetInfo.description)}` : ''
                }<br/><strong>Collection Date:</strong> ${escapeHtml(itAssetInfo.collectionDate)}${
                  itAssetInfo.collectionLocation
                    ? ` · <strong>Location:</strong> ${escapeHtml(itAssetInfo.collectionLocation)}`
                    : ''
                }${
                  itAssetInfo.costInr && itAssetInfo.costInr > 0
                    ? ` · <strong>Asset Cost:</strong> &#8377;${Math.round(itAssetInfo.costInr).toLocaleString('en-IN')}`
                    : ''
                }<br/><span style="font-size:11.5px;color:#7f1d1d;">Mandatory Terms: Asset is full responsibility of the applicant/employee; 100% full-cost recovery applies in case of theft, loss, or damage.</span></div>`
              : `<div><strong>Company IT Assets Assigned:</strong> 0 (No company IT asset collection required)</div>`
          }
        </div>

        <div style="background:#f8fafc;border:2px solid #0f172a;border-radius:12px;padding:15px 16px;margin:16px 0;font-size:13px;line-height:1.65;color:#0f172a;">
          <div style="font-size:11px;font-weight:bold;letter-spacing:0.8px;color:#ea580c;text-transform:uppercase;margin-bottom:6px;">
            Mandatory Email Confirmation Required (Before ${safeExpiryDateDisplay})
          </div>
          You must send an acceptance email to <strong>contact@zivicnexus.com</strong> quoting Offer Reference <strong>${safeOfferRef}</strong> that MUST include BOTH:
          <ul style="margin:8px 0 8px 18px;padding:0;color:#0f172a;">
            <li style="margin-bottom:4px;">The exact acceptance declaration shown below, <strong>AND</strong></li>
            <li>Your <strong>Full Name</strong>, <strong>Email Address</strong>, and <strong>Phone Number</strong> used during your internship/full-time application submission (plus Offer Reference <strong>${safeOfferRef}</strong>).</li>
          </ul>
          <blockquote style="margin:10px 0;padding:10px 12px;background:#fff7ed;border-left:4px solid #ea580c;font-style:italic;font-weight:bold;color:#0f172a;">
            "${mandatoryReplyDeclaration}"
          </blockquote>
          <div style="margin-top:10px;">
            <a href="${safeMailtoUrl}" style="display:inline-block;background:#0f172a;color:#ffffff;font-weight:bold;text-decoration:none;padding:9px 18px;border-radius:8px;font-size:12.5px;">
              Send Mandatory Acceptance Email to contact@zivicnexus.com →
            </a>
          </div>
        </div>

        <div style="margin:22px 0;padding:14px 16px;background:#fff7ed;border:1px solid #fed7aa;border-radius:12px;font-size:13px;line-height:1.7;color:#1e293b;">
          <strong>How to accept digitally:</strong> open
          <a href="${safeAcceptUrl}" style="color:#ea580c;font-weight:bold;">company.zivicnexus.com</a>
          using the link above, review your offer, and sign. Your offer letter PDF is attached to this email.
        </div>

        <div style="border-top:1px solid #e2e8f0;padding-top:14px;font-size:12.5px;line-height:1.6;color:#475569;">
          For any query, email to <a href="mailto:contact@zivicnexus.com" style="color:#ea580c;font-weight:bold;">contact@zivicnexus.com</a>.
        </div>
      </div>
    `,
  })

  // If this role requires IT assets, notify Head of Information Technology Department automatically
  if (itAssetInfo) {
    try {
      const itHead = await resolveItDepartmentHead()
      if (itHead?.email) {
        await sendEmail({
          to: itHead.email,
          subject: `[IT Asset Provisioning Required] ${candidateName} (${offer.role_title}) — Collect on ${itAssetInfo.collectionDate}`,
          html: `
            <div style="font-family: Arial, sans-serif; max-width: 620px; margin: 0 auto; padding: 20px; color: #1e293b;">
              <div style="background: #0f172a; color: #ffffff; padding: 14px 18px; border-radius: 8px 8px 0 0;">
                <h2 style="margin: 0; font-size: 16px;">New Hire Selected — IT Asset Provisioning Required</h2>
                <p style="margin: 4px 0 0; font-size: 12px; opacity: 0.85;">Offer Ref: ${safeOfferRef}</p>
              </div>
              <div style="border: 1px solid #cbd5e1; border-top: none; padding: 18px; border-radius: 0 0 8px 8px; font-size: 13px; line-height: 1.6;">
                <p>Hi ${escapeHtml(itHead.name)},</p>
                <p>A candidate has been selected and issued an offer requiring company IT asset provisioning <strong>prior to HR Onboarding</strong>:</p>
                <ul>
                  <li><strong>Candidate:</strong> ${safeCandidateName} (${escapeHtml(candidateEmail)})</li>
                  <li><strong>Role / Track:</strong> ${safeRoleTitle} (${safeTrack})</li>
                  <li><strong>IT Asset to Assign:</strong> ${escapeHtml(itAssetInfo.title)}</li>
                  ${itAssetInfo.description ? `<li><strong>Description / Specs:</strong> ${escapeHtml(itAssetInfo.description)}</li>` : ''}
                  ${itAssetInfo.costInr && itAssetInfo.costInr > 0 ? `<li><strong>Estimated Cost:</strong> &#8377;${Math.round(itAssetInfo.costInr).toLocaleString('en-IN')}</li>` : ''}
                  <li><strong>Scheduled Asset Collection Date:</strong> ${escapeHtml(itAssetInfo.collectionDate)}</li>
                  ${itAssetInfo.collectionLocation ? `<li><strong>Collection Location:</strong> ${escapeHtml(itAssetInfo.collectionLocation)}</li>` : ''}
                  ${safeOnboardingDate ? `<li><strong>HR Onboarding Date:</strong> ${safeOnboardingDate}</li>` : ''}
                </ul>
                <p>Please keep the asset ready and log the exact serial number, cost, and issue date in the HR Portal (<code>company.zivicnexus.com/onboarding</code>) when handed over.</p>
              </div>
            </div>
          `,
        })
      }
    } catch {
      // Non-fatal
    }
  }

  if (body.lark_record_id) {
    try {
      const larkToken = await getLarkTenantAccessToken()
      await fetch(
        `${LARK_API_BASE}/bitable/v1/apps/${BASE_TOKEN}/tables/${TABLE_ID}/records/${encodeURIComponent(body.lark_record_id)}`,
        {
          method: 'PUT',
          headers: {
            Authorization: `Bearer ${larkToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            fields: {
              'Resume Evaluation': 'Passed',
              'Offer Status': 'Offer Sent',
            },
          }),
          cache: 'no-store',
        }
      )
    } catch {
      // Non-blocking
    }
  }

  return NextResponse.json({
    success: true,
    offer,
    acceptUrl,
    salaryOverrideApplied: allowSalaryOverride && body.monthly_salary != null,
    emailSent: emailRes.success,
    emailError: emailRes.error || null,
  })
}
