import { NextResponse, type NextRequest } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { getSupabase2Admin } from '@/lib/supabase/admin2'
import { getLarkTenantAccessToken } from '@/lib/lark'
import { sendEmail } from '@/lib/email'
import { createOfferInD1, listOffersFromD1 } from '@/lib/offers-d1'
import { buildOfferRef, generateOfferLetterPdf, getOfferExpiryIso } from '@/lib/offer-letter-pdf'
import { getIstDateString } from '@/lib/payroll'

export const dynamic = 'force-dynamic'

const LARK_API_BASE = 'https://open.larksuite.com/open-apis'
const BASE_TOKEN = process.env.LARK_HIRING_BASE_TOKEN?.trim() || 'UPjZbxNA3asuOasy0AgjChX6pbf'
const TABLE_ID = process.env.LARK_HIRING_TABLE_ID?.trim() || 'tblHU7E2Zrft5keP'
const ALLOWED_ROLES = new Set(['admin', 'director', 'manager'])

async function requireHrOrAdmin() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return { ok: false as const, status: 401, error: 'Unauthorized' }

  const [{ data: roleRows }, { data: profile }] = await Promise.all([
    supabaseAdmin.from('user_roles').select('role').eq('user_id', user.id),
    supabaseAdmin
      .from('user_profiles')
      .select('display_name, full_name')
      .eq('id', user.id)
      .maybeSingle(),
  ])

  const allowed = (roleRows ?? []).some((r: { role: string }) =>
    ALLOWED_ROLES.has(String(r.role).toLowerCase())
  )
  if (!allowed) return { ok: false as const, status: 403, error: 'Restricted to Founder & HR admins.' }

  return {
    ok: true as const,
    user,
    senderName: profile?.display_name || profile?.full_name || 'Founder',
  }
}

export async function GET() {
  const guard = await requireHrOrAdmin()
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status })

  try {
    const offers = await listOffersFromD1()
    return NextResponse.json({ offers })
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Failed to load offer logs from Cloudflare D1' }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  const guard = await requireHrOrAdmin()
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status })

  const sb2 = getSupabase2Admin()
  if (!sb2) return NextResponse.json({ error: 'Supabase 2 is not configured.' }, { status: 500 })

  const body = (await request.json()) as {
    lark_record_id?: string
    candidate_name?: string
    candidate_email?: string
    candidate_phone?: string
    career_role_id?: string
    joined_date?: string
    monthly_salary?: number | null
    daily_target_hours?: number | null
    working_days_per_month?: number | null
    valid_days?: number | null
  }

  const candidateEmail = (body.candidate_email || '').trim().toLowerCase()
  const candidateName = (body.candidate_name || '').trim()
  if (!candidateEmail || !candidateName || !body.career_role_id) {
    return NextResponse.json(
      { error: 'candidate_name, candidate_email, and career_role_id are required.' },
      { status: 400 }
    )
  }

  // Fetch the exact job role created in /company (including its exact Terms & Conditions)
  const { data: role, error: roleErr } = await sb2
    .from('career_roles')
    .select('*')
    .eq('id', body.career_role_id)
    .maybeSingle()

  if (roleErr || !role) {
    return NextResponse.json({ error: 'Selected job role not found.' }, { status: 404 })
  }

  const joinedDate =
    body.joined_date && /^\d{4}-\d{2}-\d{2}$/.test(body.joined_date)
      ? body.joined_date
      : getIstDateString()

  const finalMonthlySalary =
    body.monthly_salary != null && Number.isFinite(Number(body.monthly_salary)) && Number(body.monthly_salary) >= 0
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

  const offer = await createOfferInD1({
    lark_record_id: body.lark_record_id || null,
    candidate_name: candidateName,
    candidate_email: candidateEmail,
    candidate_phone: body.candidate_phone || null,
    career_role_id: role.id,
    role_title: role.title,
    track: role.track || 'Internship',
    department: role.department || 'Operations',
    location: role.location || 'Lucknow',
    duration: role.duration || '',
    compensation_label: compensationLabel,
    monthly_salary: finalMonthlySalary,
    daily_target_hours: finalDailyHours,
    working_days_per_month: finalWorkingDays,
    work_timings: role.work_timings || 'Mon–Sat, 10:00 AM – 6:30 PM IST',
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
    sent_by_name: guard.senderName,
    valid_days: validDays,
  })

  // Build public offer acceptance & PDF download links
  const origin = new URL(request.url).origin
  const acceptUrl = `${origin}/offer/${offer.token}`
  const pdfUrl = `${origin}/api/offers/${offer.token}/pdf?download=1`
  const offerRef = buildOfferRef(offer)
  const expiryDateDisplay = new Date(getOfferExpiryIso(offer)).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  })

  // Generate enterprise 8-9 page Offer Cum Appointment Letter PDF attachment
  let pdfAttachments: { filename: string; content: Buffer }[] | undefined
  try {
    const pdfBuffer = await generateOfferLetterPdf(offer)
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

  // Send Official Offer Letter Email (with attached multi-page PDF) via Lark Mail SMTP
  const totalLeaves = offer.casual_leaves + offer.holiday_leaves + offer.medical_leaves
  const mandatoryReplyDeclaration =
    'I accept this offer in my full consciousness and agree to all terms, conditions, and company compliances.'
  const mailtoSubject = encodeURIComponent(
    `Offer Acceptance — ${offer.role_title} (${offerRef})`
  )
  const mailtoBody = encodeURIComponent(
    `Dear Zivic Nexus Team,\n\n${mandatoryReplyDeclaration}\n\nCandidate Name: ${candidateName}\nRole: ${offer.role_title}\nOffer Reference: ${offerRef}\nJoining Date: ${offer.joined_date}\n\nRegards,\n${candidateName}`
  )
  const mandatoryMailtoUrl = `mailto:contact@zivicnexus.com?subject=${mailtoSubject}&body=${mailtoBody}`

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
            Dear ${candidateName}, Greetings and Welcome to the Zivic Nexus Family!
          </h2>
          <p style="margin:0;font-size:12px;color:#64748b;">Reference No: <strong>${offerRef}</strong> · Valid Until: <strong>${expiryDateDisplay}</strong></p>
        </div>

        <p style="font-size:14px;line-height:1.65;color:#1e293b;">
          Further to our discussion and evaluation, we are pleased to offer you the position of
          <strong>${offer.role_title}</strong> (${offer.track} · ${offer.department}) at <strong>Zivic Nexus</strong>.
          Please find your complete branded <strong>Offer Cum Appointment Letter Pack (PDF)</strong> enclosed with this email.
        </p>

        <div style="background:#fff7ed;border:1px solid #fed7aa;border-radius:12px;padding:16px;margin:18px 0;font-size:13px;line-height:1.75;">
          <div><strong>Offer Reference:</strong> ${offerRef}</div>
          <div><strong>Role &amp; Department:</strong> ${offer.role_title} (${offer.track} · ${offer.department})</div>
          ${offer.duration ? `<div><strong>Duration:</strong> ${offer.duration}</div>` : ''}
          <div><strong>Compensation / Stipend:</strong> ${offer.compensation_label}</div>
          <div><strong>Work Timings:</strong> ${offer.work_timings} (${offer.daily_target_hours} hrs/day · ${offer.working_days_per_month} working days/mo)</div>
          <div><strong>Location:</strong> ${offer.location}</div>
          <div><strong>Leave Allowance:</strong> ${totalLeaves} Total (${offer.casual_leaves} Casual · ${offer.holiday_leaves} Holiday · ${offer.medical_leaves} Medical)</div>
          <div><strong>Mandatory Notice Period:</strong> ${offer.notice_period_days} Days</div>
          <div><strong>Tentative Joining Date:</strong> ${offer.joined_date}</div>
        </div>

        <p style="font-size:13.5px;line-height:1.65;color:#1e293b;">
          <strong>To confirm your acceptance and ensure a smooth joining process, BOTH steps below are mandatory before ${expiryDateDisplay}:</strong>
        </p>
        <ol style="font-size:13px;line-height:1.7;color:#334155;padding-left:20px;margin:8px 0 16px;">
          <li><strong>Digital Portal Acceptance:</strong> Review your attached 9-page Offer Cum Appointment Letter PDF (including <strong>Annexure I</strong> and <strong>Annexure II</strong>) and click the button below to sign digitally on the Zivic Nexus Offer Portal.</li>
          <li><strong>Mandatory Email Revert to contact@zivicnexus.com:</strong> Reply / send an official confirmation email from your registered email address to <a href="mailto:contact@zivicnexus.com" style="color:#ea580c;font-weight:bold;">contact@zivicnexus.com</a> before <strong>${expiryDateDisplay}</strong> containing the exact statement below.</li>
          <li><strong>Staff Portal Pre-Boarding:</strong> Log in at <strong>zivicnexus.com/company</strong> to complete Face ID, work location setup, and upload your 6 verification documents (10th, 12th, Graduation/College ID, Aadhaar, PAN, and Character Certificate).</li>
        </ol>

        <div style="background:#f8fafc;border:2px solid #0f172a;border-radius:12px;padding:15px 16px;margin:16px 0;font-size:13px;line-height:1.65;color:#0f172a;">
          <div style="font-size:11px;font-weight:bold;letter-spacing:0.8px;color:#ea580c;text-transform:uppercase;margin-bottom:6px;">
            Mandatory Email Confirmation Required (Before ${expiryDateDisplay})
          </div>
          You must send an acceptance email to <strong>contact@zivicnexus.com</strong> quoting Offer Reference <strong>${offerRef}</strong> with the following declaration:
          <blockquote style="margin:10px 0;padding:10px 12px;background:#fff7ed;border-left:4px solid #ea580c;font-style:italic;font-weight:bold;color:#0f172a;">
            "${mandatoryReplyDeclaration}"
          </blockquote>
          <div style="margin-top:10px;">
            <a href="${mandatoryMailtoUrl}" style="display:inline-block;background:#0f172a;color:#ffffff;font-weight:bold;text-decoration:none;padding:9px 18px;border-radius:8px;font-size:12.5px;">
              Send Mandatory Acceptance Email to contact@zivicnexus.com →
            </a>
          </div>
        </div>

        <div style="background:#fef2f2;border:1px solid #fecaca;border-radius:10px;padding:12px 14px;margin:16px 0;font-size:12.5px;line-height:1.6;color:#991b1b;">
          <strong>Important Validity Notice:</strong> This Offer Cum Appointment Letter shall automatically stand withdrawn if we do not receive both your digital portal acceptance and your mandatory acceptance email to <strong>contact@zivicnexus.com</strong> within <strong>${validDays} calendar days</strong> from issue (on or before <strong>${expiryDateDisplay}</strong>). Your joining is subject to timely acceptance and verification of your pre-boarding documents.
        </div>

        <div style="text-align:center;margin:24px 0;">
          <a href="${acceptUrl}" style="display:inline-block;background:#ea580c;color:#ffffff;font-weight:bold;text-decoration:none;padding:13px 28px;border-radius:10px;font-size:14px;">
            Review Full Offer &amp; Accept Digitally →
          </a>
        </div>

        <p style="font-size:12px;color:#64748b;text-align:center;margin-bottom:20px;">
          Direct Offer Portal Link: <a href="${acceptUrl}" style="color:#ea580c;">${acceptUrl}</a><br/>
          Download Offer PDF Copy: <a href="${pdfUrl}" style="color:#0f172a;">Download Official PDF</a>
        </p>

        <div style="border-top:1px solid #e2e8f0;padding-top:14px;font-size:12.5px;line-height:1.6;color:#475569;">
          For any clarification, please feel free to reach out:<br/>
          <strong style="color:#0f172a;">Kumar Shaswat</strong> — Founder &amp; Proprietor, Zivic Nexus<br/>
          <a href="mailto:founder@team.zivicnexus.com" style="color:#ea580c;">founder@team.zivicnexus.com</a> · <a href="mailto:contact@zivicnexus.com" style="color:#ea580c;">contact@zivicnexus.com</a><br/>
          <em style="color:#64748b;">With warmth and ambition, from Zivic Nexus</em>
        </div>
      </div>
    `,
  })

  // Best-effort update in Lark Base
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
    emailSent: emailRes.success,
    emailError: emailRes.error || null,
  })
}
