import { NextResponse, type NextRequest } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { getSupabase2Admin } from '@/lib/supabase/admin2'
import { getLarkTenantAccessToken } from '@/lib/lark'
import { sendEmail } from '@/lib/email'
import { createOfferInD1, listOffersFromD1 } from '@/lib/offers-d1'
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
    compensation_label:
      role.compensation ||
      (Number(role.monthly_salary) > 0
        ? `₹${Number(role.monthly_salary).toLocaleString('en-IN')} / month`
        : 'Unpaid / Performance-based'),
    monthly_salary: Number(role.monthly_salary) || 0,
    daily_target_hours: Number(role.daily_target_hours) || 9,
    working_days_per_month: Number(role.working_days_per_month) || 26,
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
  })

  // Build public offer acceptance link
  const origin = new URL(request.url).origin
  const acceptUrl = `${origin}/offer/${offer.token}`

  // Send Official Offer Letter Email to Candidate via Lark Mail SMTP
  const totalLeaves = offer.casual_leaves + offer.holiday_leaves + offer.medical_leaves
  const emailRes = await sendEmail({
    to: candidateEmail,
    subject: `Official Offer Letter — ${offer.role_title} at Zivic Nexus`,
    skipLarkBot: true,
    html: `
      <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;padding:28px;border:1px solid #fed7aa;border-radius:16px;color:#111827;">
        <h2 style="margin:0 0 8px;color:#ea580c;">Congratulations, ${candidateName}!</h2>
        <p style="font-size:14px;line-height:1.6;">
          We are pleased to extend an official offer for the position of <strong>${offer.role_title}</strong> (${offer.track}) at <strong>Zivic Nexus</strong>.
        </p>
        <div style="background:#fff7ed;border:1px solid #fed7aa;border-radius:12px;padding:16px;margin:18px 0;font-size:13px;line-height:1.7;">
          <div><strong>Role:</strong> ${offer.role_title} (${offer.department})</div>
          <div><strong>Compensation:</strong> ${offer.compensation_label}</div>
          <div><strong>Work Timings:</strong> ${offer.work_timings} (${offer.daily_target_hours} hrs/day)</div>
          <div><strong>Location:</strong> ${offer.location}</div>
          <div><strong>Leave Allowance:</strong> ${totalLeaves} Total (${offer.casual_leaves} Casual · ${offer.holiday_leaves} Holiday · ${offer.medical_leaves} Medical)</div>
          <div><strong>Mandatory Notice Period:</strong> ${offer.notice_period_days} Days</div>
          <div><strong>Tentative Joining Date:</strong> ${offer.joined_date}</div>
        </div>
        ${
          offer.terms_conditions
            ? `<div style="background:#f9fafb;border:1px solid #e5e7eb;border-radius:12px;padding:14px;margin:16px 0;font-size:12px;line-height:1.6;">
                <strong>Terms &amp; Conditions:</strong><br/>
                ${offer.terms_conditions.replace(/\n/g, '<br/>')}
               </div>`
            : ''
        }
        <p style="font-size:14px;margin:20px 0;">
          Please click the button below to review the full terms and digitally accept your offer:
        </p>
        <div style="text-align:center;margin:24px 0;">
          <a href="${acceptUrl}" style="display:inline-block;background:#ea580c;color:#ffffff;font-weight:bold;text-decoration:none;padding:12px 28px;border-radius:10px;font-size:14px;">
            Review &amp; Accept Offer →
          </a>
        </div>
        <p style="font-size:12px;color:#6b7280;">
          If the button does not work, copy this link: <a href="${acceptUrl}">${acceptUrl}</a>
        </p>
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
