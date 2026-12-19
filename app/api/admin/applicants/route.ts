import { NextResponse, type NextRequest } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { getSupabase2Admin } from '@/lib/supabase/admin2'
import { getLarkTenantAccessToken } from '@/lib/lark'
import { listSanityPassportPhotosMap, deleteSanityPassportPhotosByEmail } from '@/lib/sanity'
import { getServerAccessContext } from '@/lib/rbac-server'
import { sendEmail } from '@/lib/email'
import { escapeHtml } from '@/lib/security-utils'
import { listRoleSchedulesFromD1 } from '@/lib/offers-d1'
import {
  deleteTursoCandidate,
  getTursoCandidate,
  isTursoRecruitingConfigured,
  listTursoCandidates,
  markTursoCandidateExamInvited,
  pullFlowmingoApplicantsIntoTurso,
  updateTursoCandidateStage,
  type TursoCandidateRecord,
} from '@/lib/turso-recruiting'
import {
  canPurgeApplicants,
  canUpdateApplicantStage,
  canViewApplicants,
} from '@/lib/rbac'

function cleanCandidateDisplayName(raw: string): string {
  return (raw || '')
    .replace(/\s*\[[^\]]*\]\s*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim() || 'Candidate'
}

function normalizeEmailKey(email: string): string {
  return email
    .trim()
    .toLowerCase()
    .replace(/@/g, '_at_')
    .replace(/[^a-z0-9._-]/g, '_')
}

const LARK_API_BASE = 'https://open.larksuite.com/open-apis'
const BASE_TOKEN = process.env.LARK_HIRING_BASE_TOKEN?.trim() || 'UPjZbxNA3asuOasy0AgjChX6pbf'
const TABLE_ID = process.env.LARK_HIRING_TABLE_ID?.trim() || 'tblHU7E2Zrft5keP'

function readTextField(val: unknown): string {
  if (typeof val === 'string') return val.trim()
  if (Array.isArray(val)) {
    return val
      .map(item => (typeof item === 'string' ? item : (item as { text?: string })?.text || ''))
      .filter(Boolean)
      .join(', ')
      .trim()
  }
  return ''
}

function mapTursoCandidateToApplicant(c: TursoCandidateRecord) {
  return {
    recordId: c.id,
    candidateName: c.name || c.email.split('@')[0],
    dob: null as string | null,
    email: c.email,
    phone: c.phone || '',
    passportPhotoUrl: null as string | null,
    channel: c.role_title || (c.source === 'flowmingo' ? 'Flowmingo' : 'Assessment Portal'),
    resumeEvaluation: c.resume_evaluation || 'To be evaluated',
    interviewProgress: c.interview_progress || '',
    offerStatus: c.offer_status || '',
    hiringStatus: c.hiring_status || '',
    verified: true,
    tags: [c.role_title, c.source].filter(Boolean) as string[],
    resumes: [] as Array<{ file_token: string; name: string; size: number }>,
    cvLink: c.cv_link,
    cvScore: c.cv_score,
    accessCode: c.access_code,
    roleId: c.role_id,
    roleTitle: c.role_title,
    flowmingoProjectId: c.flowmingo_project_id,
    flowmingoApplyUrl: c.flowmingo_apply_url,
    mcqStatus: c.mcq_status,
    megaexamScore: c.megaexam_score,
    megaexamTotal: c.megaexam_total,
    tabSwitches: c.tab_switches,
    flowmingoStatus: c.flowmingo_status,
    flowmingoScore: c.flowmingo_score,
    r1Status: c.r1_status,
    r1Score: c.r1_score,
    r2Status: c.r2_status,
    r2Score: c.r2_score,
    r3Status: c.r3_status,
    r3Score: c.r3_score,
    finalScore: c.final_score,
    examInviteSentAt: c.exam_invite_sent_at,
    promotedOfferId: c.promoted_offer_id,
    source: 'turso' as const,
  }
}

async function cleanupUnlinkedJobAssignment(email: string): Promise<void> {
  const normalized = (email || '').trim().toLowerCase()
  if (!normalized) return
  try {
    const sb2 = getSupabase2Admin()
    if (sb2) {
      await sb2
        .from('employee_job_assignments')
        .delete()
        .eq('employee_email', normalized)
        .is('user_id', null)
    }
  } catch {
    // Non-fatal
  }
}

async function sendRejectionEmail(candidateEmail: string, candidateName: string): Promise<boolean> {
  if (!candidateEmail) return false
  try {
    await sendEmail({
      to: candidateEmail,
      subject: 'Update on Your Application — Zivic Nexus',
      html: `
        <div style="font-family:Segoe UI,Arial,sans-serif;max-width:600px;margin:0 auto;color:#111827;line-height:1.6;">
          <div style="background:#0f172a;color:#fff;padding:20px 24px;border-radius:10px 10px 0 0;">
            <h2 style="margin:0;font-size:18px;">Zivic Nexus — Application Update</h2>
          </div>
          <div style="border:1px solid #e5e7eb;border-top:none;padding:24px;border-radius:0 0 10px 10px;">
            <p>Dear <strong>${escapeHtml(candidateName)}</strong>,</p>
            <p>Thank you for taking the time to apply and for your interest in joining <strong>Zivic Nexus</strong>.</p>
            <p>After careful review of your application and current role requirements, we regret to inform you that we will not be moving forward with your candidature at this stage.</p>
            <p>We appreciate your effort and encourage you to apply again for future openings at <a href="https://company.zivicnexus.com/careers">company.zivicnexus.com/careers</a> that match your skills and experience.</p>
            <p style="margin-top:20px;">Wishing you all the best in your career,<br/><strong>Human Resources Team</strong><br/>Zivic Nexus</p>
          </div>
        </div>
      `,
    })
    return true
  } catch {
    return false
  }
}

export async function GET() {
  const caller = await getServerAccessContext()
  if (!caller) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  if (!canViewApplicants(caller.access.accessLevel)) {
    return NextResponse.json(
      { error: 'Restricted to Founder, Admin, Director, HR & Department Managers.' },
      { status: 403 }
    )
  }

  try {
    // If caller is a Manager (not HR/Admin/Founder/Director), resolve their department name for strict scoping
    let managerDeptName: string | null = null
    if (caller.access.accessLevel === 'manager' && caller.departmentId) {
      const { data: deptRow } = await supabaseAdmin
        .from('departments')
        .select('name')
        .eq('id', caller.departmentId)
        .maybeSingle()
      managerDeptName = deptRow?.name?.trim().toLowerCase() ?? null
    }

    // Primary Pre-Hire Store: Shared Turso Recruiting Database (zero Core HR DB bloat)
    if (isTursoRecruitingConfigured()) {
      const tursoRows = await listTursoCandidates()
      let items = tursoRows.map(mapTursoCandidateToApplicant)

      if (caller.access.accessLevel === 'manager') {
        if (!managerDeptName) {
          items = []
        } else {
          items = items.filter((row) => {
            const hay = `${row.channel} ${row.tags.join(' ')}`.toLowerCase()
            return hay.includes(managerDeptName!)
          })
        }
      }

      return NextResponse.json({
        applicants: items,
        store: 'turso',
        baseUrl: 'https://team.flowmingo.ai',
        canPurge: canPurgeApplicants(caller.access.accessLevel),
        canEditStage: canUpdateApplicantStage(caller.access.accessLevel),
      })
    }

    const token = await getLarkTenantAccessToken()
    const sb2 = getSupabase2Admin()

    const fetchAllLarkApplicants = async () => {
      const items: Array<{ record_id: string; fields?: Record<string, unknown> }> = []
      let pageToken: string | undefined
      for (let page = 0; page < 3; page++) {
        const qs = new URLSearchParams({ page_size: '500' })
        if (pageToken) qs.set('page_token', pageToken)
        const r = await fetch(
          `${LARK_API_BASE}/bitable/v1/apps/${BASE_TOKEN}/tables/${TABLE_ID}/records?${qs.toString()}`,
          {
            headers: { Authorization: `Bearer ${token}` },
            cache: 'no-store',
          }
        )
        const j = (await r.json()) as {
          code: number
          msg?: string
          data?: {
            items?: Array<{ record_id: string; fields?: Record<string, unknown> }>
            has_more?: boolean
            page_token?: string
          }
        }
        if (!r.ok || j.code !== 0) {
          return { ok: false as const, code: j.code, msg: j.msg || r.statusText, items }
        }
        if (Array.isArray(j.data?.items)) items.push(...j.data.items)
        if (!j.data?.has_more || !j.data?.page_token) break
        pageToken = j.data.page_token
      }
      return { ok: true as const, code: 0, msg: '', items }
    }

    const [larkList, sb2FilesRes, passportPhotoMap] = await Promise.all([
      fetchAllLarkApplicants(),
      sb2
        ? sb2.storage.from('resumes').list('', { limit: 500, sortBy: { column: 'created_at', order: 'desc' } })
        : Promise.resolve({ data: [], error: null }),
      listSanityPassportPhotosMap(),
    ])

    const sb2ResumesByEmail = new Map<string, Array<{ file_token: string; name: string; size: number }>>()
    for (const obj of sb2FilesRes.data ?? []) {
      const parts = obj.name.split('__')
      if (parts.length < 3) continue
      const emailKey = parts[0]
      const cleanName = parts.slice(2).join('__') || 'Resume.pdf'
      const list = sb2ResumesByEmail.get(emailKey) ?? []
      list.push({
        file_token: `sb2:${obj.name}`,
        name: cleanName,
        size: Number((obj.metadata as any)?.size) || 0,
      })
      sb2ResumesByEmail.set(emailKey, list)
    }

    if (!larkList.ok) {
      return NextResponse.json(
        { error: `Lark Bitable error (${larkList.code}): ${larkList.msg}` },
        { status: 502 }
      )
    }

    let items = larkList.items
      .map(rec => {
        const f = rec.fields || {}
        const candidateName = readTextField(f['Candidate Name'])
        const dobMatch = /\[DOB:\s*(\d{4}-\d{2}-\d{2})\]/i.exec(candidateName)
        const dob = readTextField(f['Date of Birth']) || dobMatch?.[1] || null
        const email = readTextField(f['Email'])
        const phone = readTextField(f['Phone Number'])
        const sb2Resumes = email ? sb2ResumesByEmail.get(normalizeEmailKey(email)) ?? [] : []
        const resumesRaw = Array.isArray(f['Resume']) ? f['Resume'] : []
        const larkResumes = resumesRaw
          .map((r: unknown) => {
            const obj = r as { file_token?: string; name?: string; size?: number }
            return obj?.file_token
              ? { file_token: obj.file_token, name: obj.name || 'Resume.pdf', size: obj.size || 0 }
              : null
          })
          .filter(Boolean)
        const resumes = [...sb2Resumes, ...larkResumes]
        const passportPhotoUrl = email ? passportPhotoMap.get(normalizeEmailKey(email)) ?? null : null
        const tags = Array.isArray(f['Multiple Options']) ? (f['Multiple Options'] as string[]) : []

        return {
          recordId: rec.record_id,
          candidateName,
          dob,
          email,
          phone,
          passportPhotoUrl,
          channel: readTextField(f['Submission Channel']),
          resumeEvaluation: readTextField(f['Resume Evaluation']) || 'To be evaluated',
          interviewProgress: readTextField(f['Interview Progress']),
          offerStatus: readTextField(f['Offer Status']),
          hiringStatus: readTextField(f['Hiring Status']),
          verified: Boolean(f['Checkbox']),
          tags,
          resumes,
        }
      })
      .filter(row => Boolean(row.candidateName || row.email || row.phone))
      .reverse()

    // Department scoping for Manager tier
    if (caller.access.accessLevel === 'manager') {
      if (!managerDeptName) {
        items = []
      } else {
        items = items.filter(row => {
          const hay = `${row.channel} ${row.tags.join(' ')}`.toLowerCase()
          return hay.includes(managerDeptName!)
        })
      }
    }

    return NextResponse.json({
      applicants: items,
      baseUrl: `https://sjp924zz9ubo.jp.larksuite.com/base/${BASE_TOKEN}?table=${TABLE_ID}`,
      canPurge: canPurgeApplicants(caller.access.accessLevel),
      canEditStage: canUpdateApplicantStage(caller.access.accessLevel),
    })
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to load applicants' },
      { status: 500 }
    )
  }
}

async function purgeRejectedCandidate(recordId: string, emailHint?: string) {
  const token = await getLarkTenantAccessToken()
  let candidateEmail = (emailHint || '').trim().toLowerCase()
  let candidateName = 'Candidate'

  try {
    const getRes = await fetch(
      `${LARK_API_BASE}/bitable/v1/apps/${BASE_TOKEN}/tables/${TABLE_ID}/records/${encodeURIComponent(recordId)}`,
      { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' }
    )
    if (getRes.ok) {
      const getJson = (await getRes.json()) as { data?: { record?: { fields?: Record<string, unknown> } } }
      const f = getJson.data?.record?.fields || {}
      if (!candidateEmail) {
        candidateEmail = readTextField(f['Email']).toLowerCase()
      }
      candidateName = cleanCandidateDisplayName(readTextField(f['Candidate Name']))
    }
  } catch {
    // Proceed with deletion
  }

  // Send polite rejection email BEFORE purging record so every applicant receives a response
  let rejectionEmailSent = false
  if (candidateEmail) {
    try {
      await sendEmail({
        to: candidateEmail,
        subject: 'Update on Your Application — Zivic Nexus',
        html: `
          <div style="font-family:Segoe UI,Arial,sans-serif;max-width:600px;margin:0 auto;color:#111827;line-height:1.6;">
            <div style="background:#0f172a;color:#fff;padding:20px 24px;border-radius:10px 10px 0 0;">
              <h2 style="margin:0;font-size:18px;">Zivic Nexus — Application Update</h2>
            </div>
            <div style="border:1px solid #e5e7eb;border-top:none;padding:24px;border-radius:0 0 10px 10px;">
              <p>Dear <strong>${escapeHtml(candidateName)}</strong>,</p>
              <p>Thank you for taking the time to apply and for your interest in joining <strong>Zivic Nexus</strong>.</p>
              <p>After careful review of your application and current role requirements, we regret to inform you that we will not be moving forward with your candidature at this stage.</p>
              <p>We appreciate your effort and encourage you to apply again for future openings at <a href="https://company.zivicnexus.com/careers">company.zivicnexus.com/careers</a> that match your skills and experience.</p>
              <p style="margin-top:20px;">Wishing you all the best in your career,<br/><strong>Human Resources Team</strong><br/>Zivic Nexus</p>
            </div>
          </div>
        `,
      })
      rejectionEmailSent = true
    } catch {
      // Non-fatal: continue purging record
    }
  }

  const delRes = await fetch(
    `${LARK_API_BASE}/bitable/v1/apps/${BASE_TOKEN}/tables/${TABLE_ID}/records/${encodeURIComponent(recordId)}`,
    {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
      cache: 'no-store',
    }
  )
  const delJson = (await delRes.json().catch(() => ({}))) as { code?: number; msg?: string }
  if (!delRes.ok || (delJson.code !== undefined && delJson.code !== 0)) {
    throw new Error(`Lark delete failed (${delJson.code}): ${delJson.msg || delRes.statusText}`)
  }

  let deletedResumes = 0
  let deletedPhotos = 0

  if (candidateEmail) {
    const emailPrefix = `${normalizeEmailKey(candidateEmail)}__`
    const sb2 = getSupabase2Admin()

    if (sb2) {
      try {
        const { data: files } = await sb2.storage.from('resumes').list('', { limit: 500 })
        const matching = (files ?? [])
          .map(f => f.name)
          .filter(name => name.startsWith(emailPrefix))
        if (matching.length > 0) {
          await sb2.storage.from('resumes').remove(matching)
          deletedResumes = matching.length
        }
      } catch {
        // Best-effort cleanup
      }

      try {
        await sb2
          .from('employee_job_assignments')
          .delete()
          .eq('employee_email', candidateEmail)
          .is('user_id', null)
      } catch {
        // Non-fatal
      }
    }

    deletedPhotos = await deleteSanityPassportPhotosByEmail(candidateEmail)
  }

  return { purged: true, email: candidateEmail, deletedResumes, deletedPhotos, rejectionEmailSent }
}

export async function POST(request: NextRequest) {
  const caller = await getServerAccessContext()
  if (!caller) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  if (!canUpdateApplicantStage(caller.access.accessLevel)) {
    return NextResponse.json(
      { error: 'Only Founder, Admin, Director, HR Admin & HR Executive can manage recruiting sync and exam invites.' },
      { status: 403 }
    )
  }

  if (!isTursoRecruitingConfigured()) {
    return NextResponse.json(
      { error: 'TURSO_DATABASE_URL / TURSO_AUTH_TOKEN are not configured in this environment.' },
      { status: 500 }
    )
  }

  try {
    const body = (await request.json()) as {
      action?: 'sync_flowmingo' | 'send_exam_invite'
      recordId?: string
      email?: string
    }

    if (body.action === 'sync_flowmingo') {
      const result = await pullFlowmingoApplicantsIntoTurso()
      return NextResponse.json({ success: true, ...result })
    }

    if (body.action === 'send_exam_invite') {
      const targetKey = (body.recordId || body.email || '').trim()
      if (!targetKey) {
        return NextResponse.json({ error: 'recordId or email is required.' }, { status: 400 })
      }
      const cand = await getTursoCandidate(targetKey)
      if (!cand || !cand.email) {
        return NextResponse.json({ error: 'Candidate not found in Turso.' }, { status: 404 })
      }

      const assessmentUrl = (
        process.env.ASSESSMENT_PORTAL_URL || 'https://assessment.zivicnexus.com'
      ).replace(/\/+$/, '')

      await sendEmail({
        to: cand.email,
        subject: `Online Assessment Invitation${cand.role_title ? ` — ${cand.role_title}` : ''} | Zivic Nexus`,
        html: `
          <div style="font-family:Segoe UI,Arial,sans-serif;max-width:600px;margin:0 auto;color:#111827;line-height:1.6;">
            <div style="background:linear-gradient(90deg,#ea580c,#dc2626);color:#fff;padding:20px 24px;border-radius:10px 10px 0 0;">
              <h2 style="margin:0;font-size:18px;">Zivic Nexus — Online Assessment Invitation</h2>
            </div>
            <div style="border:1px solid #e5e7eb;border-top:none;padding:24px;border-radius:0 0 10px 10px;">
              <p>Dear <strong>${escapeHtml(cand.name || 'Candidate')}</strong>,</p>
              <p>Congratulations! You have been shortlisted for the <strong>Online Assessment</strong>${
                cand.role_title ? ` for <strong>${escapeHtml(cand.role_title)}</strong>` : ''
              } at <strong>Zivic Nexus</strong>.</p>
              <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:16px;margin:18px 0;">
                <p style="margin:0 0 8px 0;"><strong>Assessment Portal:</strong> <a href="${assessmentUrl}">${assessmentUrl}</a></p>
                <p style="margin:0 0 8px 0;"><strong>Registered Email:</strong> ${escapeHtml(cand.email)}</p>
                <p style="margin:0;"><strong>Access Code:</strong> <span style="font-family:monospace;font-size:16px;font-weight:700;letter-spacing:2px;color:#ea580c;">${escapeHtml(cand.access_code)}</span></p>
              </div>
              <p style="font-size:13px;color:#475569;">Please use a laptop/desktop with a stable internet connection. Do not switch browser tabs during Round 1, as tab activity is monitored. Upon completing Round 1, your Round 2 practical test link will be emailed automatically.</p>
              <p style="margin-top:20px;">Best regards,<br/><strong>Human Resources Team</strong><br/>Zivic Nexus</p>
            </div>
          </div>
        `,
      })

      await markTursoCandidateExamInvited(cand.id)
      return NextResponse.json({
        success: true,
        emailSent: true,
        accessCode: cand.access_code,
      })
    }

    return NextResponse.json({ error: 'Unsupported action.' }, { status: 400 })
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Recruiting action failed' },
      { status: 500 }
    )
  }
}

export async function PATCH(request: NextRequest) {
  const caller = await getServerAccessContext()
  if (!caller) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  if (!canUpdateApplicantStage(caller.access.accessLevel)) {
    return NextResponse.json(
      { error: 'Only Founder, Admin, Director, HR Admin & HR Executive can update applicant stages.' },
      { status: 403 }
    )
  }

  try {
    const body = (await request.json()) as {
      recordId?: string
      email?: string
      resumeEvaluation?: string
      interviewProgress?: string
      offerStatus?: string
      hiringStatus?: string
    }

    if (!body.recordId) {
      return NextResponse.json({ error: 'recordId is required' }, { status: 400 })
    }

    // Handle Turso-backed pre-hire candidates (keeps Core HR DBs 100% untouched until selected/offer)
    if (isTursoRecruitingConfigured()) {
      const tursoCand = await getTursoCandidate(body.recordId) || (body.email ? await getTursoCandidate(body.email) : null)
      if (tursoCand) {
        if (body.resumeEvaluation === 'Rejected' || body.hiringStatus === 'Not hired') {
          if (!canPurgeApplicants(caller.access.accessLevel)) {
            return NextResponse.json(
              { error: 'Only Founder, Admin, Director, or HR Admin can reject and purge candidate records.' },
              { status: 403 }
            )
          }
          const rejectionEmailSent = await sendRejectionEmail(
            tursoCand.email,
            cleanCandidateDisplayName(tursoCand.name)
          )
          await deleteTursoCandidate(tursoCand.id, { reason: 'rejected' })
          await cleanupUnlinkedJobAssignment(tursoCand.email)
          return NextResponse.json({
            success: true,
            purged: true,
            email: tursoCand.email,
            rejectionEmailSent,
            store: 'turso',
          })
        }

        await updateTursoCandidateStage(tursoCand.id, {
          resumeEvaluation: body.resumeEvaluation,
          interviewProgress: body.interviewProgress,
          offerStatus: body.offerStatus,
          hiringStatus: body.hiringStatus,
        })

        let notificationEmailSent = false
        const stageText = `${body.resumeEvaluation || ''} ${body.interviewProgress || ''}`.toLowerCase()
        const isShortlistOrInterview =
          stageText.includes('shortlist') ||
          stageText.includes('passed') ||
          stageText.includes('interview') ||
          stageText.includes('scheduled') ||
          stageText.includes('exam')

        if (isShortlistOrInterview && tursoCand.email) {
          try {
            const assessmentUrl = (
              process.env.ASSESSMENT_PORTAL_URL || 'https://assessment.zivicnexus.com'
            ).replace(/\/+$/, '')
            await sendEmail({
              to: tursoCand.email,
              subject: 'Shortlisted for Next Round — Zivic Nexus',
              html: `
                <div style="font-family:Segoe UI,Arial,sans-serif;max-width:600px;margin:0 auto;color:#111827;line-height:1.6;">
                  <div style="background:#0f172a;color:#fff;padding:20px 24px;border-radius:10px 10px 0 0;">
                    <h2 style="margin:0;font-size:18px;">Zivic Nexus — Application Shortlisted</h2>
                  </div>
                  <div style="border:1px solid #e5e7eb;border-top:none;padding:24px;border-radius:0 0 10px 10px;">
                    <p>Dear <strong>${escapeHtml(cleanCandidateDisplayName(tursoCand.name))}</strong>,</p>
                    <p>Congratulations! Your application with <strong>Zivic Nexus</strong> has been updated to: <strong>${escapeHtml(body.interviewProgress || body.resumeEvaluation || 'Shortlisted')}</strong>.</p>
                    <p>When your online assessment window opens, sign in at <a href="${assessmentUrl}">${assessmentUrl}</a> using your registered email (<strong>${escapeHtml(tursoCand.email)}</strong>) and access code <strong style="font-family:monospace;">${escapeHtml(tursoCand.access_code)}</strong>.</p>
                    <p style="margin-top:20px;">Best regards,<br/><strong>Human Resources Team</strong><br/>Zivic Nexus</p>
                  </div>
                </div>
              `,
            })
            notificationEmailSent = true
          } catch {
            // Non-fatal
          }
        }

        return NextResponse.json({
          success: true,
          purged: false,
          notificationEmailSent,
          store: 'turso',
        })
      }
    }

    if (body.resumeEvaluation === 'Rejected' || body.hiringStatus === 'Not hired') {
      if (!canPurgeApplicants(caller.access.accessLevel)) {
        return NextResponse.json(
          { error: 'Only Founder, Admin, Director, or HR Admin can reject and purge candidate records.' },
          { status: 403 }
        )
      }
      const result = await purgeRejectedCandidate(body.recordId, body.email)
      return NextResponse.json({ success: true, ...result })
    }

    const fields: Record<string, string> = {}
    if (body.resumeEvaluation !== undefined) fields['Resume Evaluation'] = body.resumeEvaluation
    if (body.interviewProgress !== undefined) fields['Interview Progress'] = body.interviewProgress
    if (body.offerStatus !== undefined) fields['Offer Status'] = body.offerStatus
    if (body.hiringStatus !== undefined) fields['Hiring Status'] = body.hiringStatus

    const token = await getLarkTenantAccessToken()
    const res = await fetch(
      `${LARK_API_BASE}/bitable/v1/apps/${BASE_TOKEN}/tables/${TABLE_ID}/records/${encodeURIComponent(body.recordId)}`,
      {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ fields }),
        cache: 'no-store',
      }
    )

    const data = (await res.json()) as { code: number; msg?: string }
    if (!res.ok || data.code !== 0) {
      return NextResponse.json(
        { error: `Lark update failed (${data.code}): ${data.msg || res.statusText}` },
        { status: 502 }
      )
    }

    // Send Shortlist / Exam & Interview notification email when stage moves to shortlisted/interview
    let notificationEmailSent = false
    const stageText = `${body.resumeEvaluation || ''} ${body.interviewProgress || ''}`.toLowerCase()
    const isShortlistOrInterview =
      stageText.includes('shortlist') ||
      stageText.includes('passed') ||
      stageText.includes('interview') ||
      stageText.includes('scheduled') ||
      stageText.includes('exam')

    if (isShortlistOrInterview) {
      try {
        const getRes = await fetch(
          `${LARK_API_BASE}/bitable/v1/apps/${BASE_TOKEN}/tables/${TABLE_ID}/records/${encodeURIComponent(body.recordId)}`,
          { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' }
        )
        if (getRes.ok) {
          const getJson = (await getRes.json()) as { data?: { record?: { fields?: Record<string, unknown> } } }
          const f = getJson.data?.record?.fields || {}
          const candEmail = (body.email || readTextField(f['Email'])).trim().toLowerCase()
          const candName = cleanCandidateDisplayName(readTextField(f['Candidate Name']))
          const tags = Array.isArray(f['Multiple Options']) ? (f['Multiple Options'] as string[]) : []
          const roleHint = (tags[0] || readTextField(f['Submission Channel']) || '').toLowerCase()

          if (candEmail) {
            let examDate = ''
            let examMethod = ''
            let reqs = ''
            let prereqs = ''
            try {
              const sb2 = getSupabase2Admin()
              if (sb2) {
                const [{ data: roles }, schedMap] = await Promise.all([
                  sb2.from('career_roles').select('id, title'),
                  listRoleSchedulesFromD1().catch(() => new Map()),
                ])
                const matched = (roles || []).find((r: any) =>
                  roleHint && String(r.title || '').toLowerCase().includes(roleHint)
                )
                if (matched) {
                  const s = schedMap.get(matched.id)
                  examDate = s?.exam_interview_date || ''
                  examMethod = s?.exam_interview_method || ''
                  reqs = s?.requirements || ''
                  prereqs = s?.prerequisites || ''
                }
              }
            } catch {
              // Non-fatal
            }

            const detailsHtml = [
              examDate ? `<p><strong>Examination / Interview Date:</strong> ${escapeHtml(examDate)}</p>` : '',
              examMethod ? `<p><strong>Mode / Method:</strong> ${escapeHtml(examMethod)}</p>` : '',
              reqs ? `<p><strong>Requirements:</strong> ${escapeHtml(reqs)}</p>` : '',
              prereqs ? `<p><strong>Prerequisites:</strong> ${escapeHtml(prereqs)}</p>` : '',
            ].filter(Boolean).join('')

            await sendEmail({
              to: candEmail,
              subject: 'Shortlisted for Next Round — Zivic Nexus',
              html: `
                <div style="font-family:Segoe UI,Arial,sans-serif;max-width:600px;margin:0 auto;color:#111827;line-height:1.6;">
                  <div style="background:#0f172a;color:#fff;padding:20px 24px;border-radius:10px 10px 0 0;">
                    <h2 style="margin:0;font-size:18px;">Zivic Nexus — Application Shortlisted</h2>
                  </div>
                  <div style="border:1px solid #e5e7eb;border-top:none;padding:24px;border-radius:0 0 10px 10px;">
                    <p>Dear <strong>${escapeHtml(candName)}</strong>,</p>
                    <p>Congratulations! Your application with <strong>Zivic Nexus</strong> has been updated to: <strong>${escapeHtml(body.interviewProgress || body.resumeEvaluation || 'Shortlisted')}</strong>.</p>
                    ${detailsHtml || '<p>Our HR team will share your interview / assessment schedule shortly.</p>'}
                    <p style="margin-top:20px;">Best regards,<br/><strong>Human Resources Team</strong><br/>Zivic Nexus</p>
                  </div>
                </div>
              `,
            })
            notificationEmailSent = true
          }
        }
      } catch {
        // Non-fatal
      }
    }

    return NextResponse.json({ success: true, purged: false, notificationEmailSent })
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to update applicant' },
      { status: 500 }
    )
  }
}

export async function DELETE(request: NextRequest) {
  const caller = await getServerAccessContext()
  if (!caller) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  if (!canPurgeApplicants(caller.access.accessLevel)) {
    return NextResponse.json(
      { error: 'Only Founder, Admin, Director, or HR Admin can purge applicant records.' },
      { status: 403 }
    )
  }

  try {
    const url = new URL(request.url)
    const recordId = url.searchParams.get('recordId')?.trim()
    const email = url.searchParams.get('email')?.trim() || undefined
    const sendEmailParam = (url.searchParams.get('sendEmail') || '').trim().toLowerCase()
    const shouldSendEmail = sendEmailParam !== '0' && sendEmailParam !== 'false'
    if (!recordId) {
      return NextResponse.json({ error: 'recordId is required' }, { status: 400 })
    }
    if (isTursoRecruitingConfigured()) {
      const tursoCand = (await getTursoCandidate(recordId)) || (email ? await getTursoCandidate(email) : null)
      if (tursoCand) {
        const rejectionEmailSent = shouldSendEmail
          ? await sendRejectionEmail(
              tursoCand.email,
              cleanCandidateDisplayName(tursoCand.name)
            )
          : false
        await deleteTursoCandidate(tursoCand.id, {
          reason: shouldSendEmail ? 'rejected' : 'deleted',
        })
        await cleanupUnlinkedJobAssignment(tursoCand.email)
        return NextResponse.json({
          success: true,
          purged: true,
          email: tursoCand.email,
          rejectionEmailSent,
          store: 'turso',
        })
      }
      if (email) {
        await cleanupUnlinkedJobAssignment(email)
      }
    }
    const result = await purgeRejectedCandidate(recordId, email)
    return NextResponse.json({ success: true, ...result })
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to purge applicant' },
      { status: 500 }
    )
  }
}
