import { NextResponse, type NextRequest } from 'next/server'
import { sendEmail } from '@/lib/email'
import {
  assignUniqueEmployeeIdInD1,
  getOfferById,
  markCredentialsSentInD1,
} from '@/lib/offers-d1'
import { normalizeDobToDdmmyyyy } from '@/lib/employee-id'
import { getServerAccessContext, persistUserAccessControl } from '@/lib/rbac-server'
import { canManageOfficialAccounts, isFounderEmail, type AccessLevel } from '@/lib/rbac'
import { writeAuditLog } from '@/lib/audit'
import { escapeHtml } from '@/lib/security-utils'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { getSupabase2Admin } from '@/lib/supabase/admin2'
import { syncJobAssignmentToSupabase1 } from '@/lib/sync-job-assignment'
import { isAcceptableTempPassword, isOfficialTeamEmail } from '@/lib/official-account'
import { upsertProvisionedHierarchyNode } from '@/lib/hierarchy-server'
import {
  getHiringRequisitionByIdFromMongo,
  recordHireAgainstRequisitionInMongo,
} from '@/lib/requisitions-mongo'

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

  let body: {
    offer_id?: string
    official_email?: string
    temp_password?: string
    candidate_dob?: string
    acceptance_email_verified?: boolean
    requisition_id?: string
  }
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 })
  }

  const officialEmail = String(body.official_email || '').trim().toLowerCase()
  const tempPassword = String(body.temp_password || '')
  const rawDob = String(body.candidate_dob || '').trim()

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

  const emailAcceptanceVerified =
    body.acceptance_email_verified === true ||
    Boolean(offer.acceptance_email_verified_at || offer.credentials_sent_at)

  if (!emailAcceptanceVerified) {
    return NextResponse.json(
      {
        error:
          "Please confirm that the candidate forwarded their mandatory 'I accept...' confirmation email to contact@zivicnexus.com before assigning their Employee ID and credentials.",
      },
      { status: 400 }
    )
  }

  const dobToUse = rawDob || (offer.candidate_dob || '').trim()
  const parsedDob = dobToUse ? normalizeDobToDdmmyyyy(dobToUse) : null
  if (dobToUse && !parsedDob) {
    return NextResponse.json(
      { error: 'Please enter a valid Date of Birth (YYYY-MM-DD).' },
      { status: 400 }
    )
  }
  if (!offer.employee_id && !parsedDob) {
    return NextResponse.json(
      { error: 'Candidate Date of Birth is required to generate their unique Employee ID.' },
      { status: 400 }
    )
  }

  // Allocate (or reuse existing immutable) globally unique Employee ID in D1
  const assignedIdRes = await assignUniqueEmployeeIdInD1({
    offerId: offer.id,
    email: officialEmail,
    personalEmail: offer.candidate_email,
    dob: parsedDob?.isoDate ?? null,
    markAcceptanceVerified: true,
  })
  const employeeId = assignedIdRes.employeeId

  const safeName = escapeHtml(offer.candidate_name)
  const safeEmployeeId = escapeHtml(employeeId)
  const safeEmail = escapeHtml(officialEmail)
  const safePassword = escapeHtml(tempPassword)
  const safeRole = escapeHtml(offer.role_title)
  const safeRef = escapeHtml(offer.offer_ref || '')
  const safeJoinedDate = offer.joined_date ? escapeHtml(offer.joined_date) : ''
  const safeLastWorkingDate = offer.last_working_date ? escapeHtml(offer.last_working_date) : ''

  const emailRes = await sendEmail({
    to: offer.candidate_email,
    subject: `Your official Zivic Nexus login credentials — ${offer.role_title}`,
    skipLarkBot: true,
    html: `
      <div style="font-family:Arial,Helvetica,sans-serif;max-width:600px;margin:0 auto;padding:26px;border:1px solid #fed7aa;border-radius:16px;color:#111827;background:#ffffff;">
        <p style="margin:0;font-size:11px;font-weight:bold;letter-spacing:1.4px;color:#ea580c;text-transform:uppercase;">Zivic Nexus · Welcome Aboard</p>
        <h2 style="margin:8px 0 6px;font-size:20px;color:#0f172a;">Hi ${safeName}, your official account is ready</h2>
        <p style="font-size:14px;line-height:1.65;color:#1e293b;margin:0 0 14px;">
          Thank you for accepting the offer for <strong>${safeRole}</strong>${safeRef ? ` (Ref: ${safeRef})` : ''}. Here are your official Employee ID and login details:
        </p>
        <div style="background:#fff7ed;border:1px solid #fed7aa;border-radius:12px;padding:14px 16px;font-size:14px;line-height:1.9;">
          <div><strong>Employee ID:</strong> <code style="background:#ffffff;border:1px solid #fed7aa;border-radius:6px;padding:2px 8px;font-size:14px;font-weight:bold;color:#c2410c;">${safeEmployeeId}</code></div>
          <div><strong>Official Email ID:</strong> ${safeEmail}</div>
          <div><strong>Temporary Password:</strong> <code style="background:#ffffff;border:1px solid #fed7aa;border-radius:6px;padding:2px 8px;font-size:14px;">${safePassword}</code></div>
          ${safeJoinedDate ? `<div><strong>Joining Date:</strong> ${safeJoinedDate}</div>` : ''}
          ${safeLastWorkingDate ? `<div><strong>Last Date of Work:</strong> ${safeLastWorkingDate}</div>` : ''}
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

  // Persist ONLY non-secret facts (official email, Employee ID + who/when). Never the password.
  await markCredentialsSentInD1({
    offerId: offer.id,
    officialEmail,
    sentBy: caller.displayName || caller.email,
    employeeId,
    candidateDob: parsedDob?.isoDate ?? null,
    acceptanceEmailVerified: true,
  })

  // Pre-provision the portal profile & access tier under their official @team.zivicnexus.com email
  // (customised=true so Lark SSO never accidentally overwrites or escalates them on first login).
  let provisionedUserId: string | null = null
  try {
    const cleanName =
      offer.candidate_name
        .replace(/\[[^\]]*\]/g, ' ')
        .replace(/\([^)]*\)/g, ' ')
        .replace(/\s+/g, ' ')
        .trim() || offer.candidate_name

    const { data: existingProf } = await supabaseAdmin
      .from('user_profiles')
      .select('id')
      .ilike('email', officialEmail)
      .maybeSingle()

    if (existingProf?.id) {
      provisionedUserId = existingProf.id
    } else {
      const { data: usersList } = await supabaseAdmin.auth.admin.listUsers({ perPage: 1000 })
      const foundAuth = usersList?.users?.find((u) => u.email?.toLowerCase() === officialEmail)
      if (foundAuth) {
        provisionedUserId = foundAuth.id
      } else {
        const { data: created } = await supabaseAdmin.auth.admin.createUser({
          email: officialEmail,
          email_confirm: true,
          user_metadata: { full_name: cleanName, provisioned_by: caller.email },
        })
        provisionedUserId = created?.user?.id ?? null
      }
    }

    if (provisionedUserId) {
      const cleanRequisitionId = String(body.requisition_id || '').trim()
      const requisition = cleanRequisitionId
        ? await getHiringRequisitionByIdFromMongo(cleanRequisitionId).catch(() => null)
        : null

      await (supabaseAdmin as any).from('user_profiles').upsert(
        {
          id: provisionedUserId,
          email: officialEmail,
          full_name: cleanName,
          display_name: cleanName,
          designation: offer.role_title || null,
          phone: offer.candidate_phone || null,
          joining_date: offer.joined_date || null,
          ...(requisition?.department_id ? { department_id: requisition.department_id } : {}),
          ...(parsedDob?.isoDate ? { birthday: parsedDob.isoDate } : {}),
          is_active: true,
        },
        { onConflict: 'id' }
      )

      const initialLevel: AccessLevel = isFounderEmail(officialEmail)
        ? 'founder'
        : requisition && requisition.target_hierarchy_level >= 1
        ? 'manager'
        : offer.track.toLowerCase().includes('intern')
        ? 'intern'
        : 'employee'

      await persistUserAccessControl({
        targetUserId: provisionedUserId,
        targetEmail: officialEmail,
        accessLevel: initialLevel,
        isCustomized: true,
        actorId: caller.userId,
        actorEmail: caller.email,
      })

      await assignUniqueEmployeeIdInD1({
        offerId: offer.id,
        userId: provisionedUserId,
        email: officialEmail,
        personalEmail: offer.candidate_email,
        dob: parsedDob?.isoDate ?? null,
      })

      if (requisition) {
        const interimManagerId = requisition.suggested_manager_id || requisition.requested_by_user_id
        const interimManagerName =
          requisition.suggested_manager_name || requisition.requested_by_name
        await upsertProvisionedHierarchyNode({
          userId: provisionedUserId,
          departmentId: requisition.department_id,
          hierarchyLevel: requisition.target_hierarchy_level,
          reportsToUserId: interimManagerId,
          actorId: caller.userId,
        })
        await recordHireAgainstRequisitionInMongo({
          requisitionId: requisition.id,
          linkedOfferId: offer.id,
          hiredUserId: provisionedUserId,
          hiredUserName: cleanName,
          hiredUserEmail: officialEmail,
          interimManagerId,
          interimManagerName,
        })
      }
    }
  } catch (err) {
    console.warn('[Official Account] Pre-provision warning:', err)
  }

  // Bind the job terms to the official email & provisioned user so payroll/leaves work right on first login.
  try {
    const sb2 = getSupabase2Admin()
    if (sb2) {
      const personalEmail = offer.candidate_email.trim().toLowerCase()
      const { data: updatedRows } = await sb2
        .from('employee_job_assignments')
        .update({
          employee_email: officialEmail,
          ...(provisionedUserId ? { user_id: provisionedUserId } : {}),
        })
        .eq('employee_email', personalEmail)
        .select('*')

      const assignment = updatedRows?.[0]
      if (provisionedUserId) {
        await syncJobAssignmentToSupabase1(provisionedUserId, {
          role_title: assignment?.role_title || offer.role_title,
          casual_leaves: assignment?.casual_leaves ?? offer.casual_leaves,
          holiday_leaves: assignment?.holiday_leaves ?? offer.holiday_leaves,
          medical_leaves: assignment?.medical_leaves ?? offer.medical_leaves,
        })
      }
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
    afterData: {
      official_email: officialEmail,
      employee_id: employeeId,
      candidate_email: offer.candidate_email,
    },
  }).catch(() => {})

  return NextResponse.json({
    success: true,
    official_email: officialEmail,
    employee_id: employeeId,
    candidate_dob: parsedDob?.isoDate ?? offer.candidate_dob ?? null,
  })
}
