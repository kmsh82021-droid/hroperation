import { NextResponse, type NextRequest } from 'next/server'
import { revalidatePath } from 'next/cache'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { getSupabase2Admin } from '@/lib/supabase/admin2'
import { writeAuditLog } from '@/lib/audit'
import { deleteSanityOnboardingDoc } from '@/lib/sanity'
import { assignUniqueEmployeeIdInD1 } from '@/lib/offers-d1'
import { normalizeDobToDdmmyyyy } from '@/lib/employee-id'
import {
  getServerAccessContext,
  persistUserAccessControl,
  resolveTargetUserAccess,
} from '@/lib/rbac-server'
import {
  type AccessLevel,
  canGrantAccessLevel,
  canManageOrg,
  canResetTargetFaceId,
  canToggleTargetActive,
  canVerifyAndPurgeKyc,
  isFounderEmail,
  isValidAccessLevel,
  sanitizePermissions,
  validateGrantedPermissions,
} from '@/lib/rbac'

export const dynamic = 'force-dynamic'

function maskIdValue(raw: string | undefined, docType: string): string {
  const cleaned = (raw || '').replace(/\s+/g, '').toUpperCase()
  if (!cleaned) return docType === 'aadhaar' ? 'XXXX-XXXX-VERIFIED' : 'XXXXX-VERIFIED'
  const last4 = cleaned.slice(-4)
  if (docType === 'aadhaar') return `XXXX-XXXX-${last4}`
  if (docType === 'pan') return `XXXXXX${last4}`
  return `XXXX-${last4}`
}

export async function PATCH(request: NextRequest) {
  const caller = await getServerAccessContext()
  if (!caller) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const body = (await request.json()) as {
    userId?: string | null
    email?: string | null
    fullName?: string | null
    accessLevel?: AccessLevel
    permissions?: string[]
    scopedDepartments?: string[]
    departmentId?: string | null
    managerId?: string | null
    designation?: string | null
    isActive?: boolean
    resetFaceId?: boolean
    assignEmployeeIdDob?: string | null
    kycAction?: {
      docType: string
      action: 'verify_and_purge' | 'verify'
      maskedId?: string
    }
  }

  let targetUserId = body.userId?.trim() || null
  let targetEmail = body.email?.trim().toLowerCase() || ''

  // ── On-the-fly pre-provisioning by email (e.g., Lark user not yet in portal) ──
  if (!targetUserId && targetEmail) {
    const { data: existingProf } = await supabaseAdmin
      .from('user_profiles')
      .select('id, email')
      .ilike('email', targetEmail)
      .maybeSingle()

    if (existingProf) {
      targetUserId = existingProf.id
      targetEmail = (existingProf.email || targetEmail).toLowerCase()
    } else {
      const desiredLevel: AccessLevel = isValidAccessLevel(body.accessLevel) ? body.accessLevel : 'employee'
      const preCheck = canGrantAccessLevel({
        actorLevel: caller.access.accessLevel,
        targetCurrentLevel: 'employee',
        desiredLevel,
        isSelf: false,
        targetEmail,
      })
      if (!preCheck.allowed) {
        return NextResponse.json({ error: preCheck.reason ?? 'Not permitted to provision this user.' }, { status: 403 })
      }

      const fullName =
        body.fullName?.trim() ||
        targetEmail
          .split('@')[0]
          .split(/[._-]+/)
          .filter(Boolean)
          .map(p => p.charAt(0).toUpperCase() + p.slice(1))
          .join(' ') ||
        'Team Member'

      // Check auth user first in case profile row was missing
      const { data: usersList } = await supabaseAdmin.auth.admin.listUsers({ perPage: 1000 })
      let authUser = usersList?.users?.find(u => u.email?.toLowerCase() === targetEmail)
      if (!authUser) {
        const { data: created, error: createErr } = await supabaseAdmin.auth.admin.createUser({
          email: targetEmail,
          email_confirm: true,
          user_metadata: { full_name: fullName, provisioned_by: caller.email },
        })
        if (createErr || !created.user) {
          return NextResponse.json(
            { error: createErr?.message || 'Failed to pre-provision user account.' },
            { status: 500 }
          )
        }
        authUser = created.user
      }

      targetUserId = authUser.id
      const { error: profErr } = await (supabaseAdmin as any).from('user_profiles').upsert(
        {
          id: targetUserId,
          email: targetEmail,
          full_name: fullName,
          display_name: fullName,
          designation: body.designation?.trim() || null,
          department_id: body.departmentId || null,
          is_active: body.isActive ?? true,
        },
        { onConflict: 'id' }
      )
      if (profErr) {
        return NextResponse.json({ error: profErr.message }, { status: 500 })
      }
    }
  }

  if (!targetUserId) {
    return NextResponse.json({ error: 'userId or email is required.' }, { status: 400 })
  }

  const { data: targetProfile } = await supabaseAdmin
    .from('user_profiles')
    .select('id, email, full_name, display_name, designation, department_id, is_active')
    .eq('id', targetUserId)
    .maybeSingle()

  if (!targetProfile) {
    return NextResponse.json({ error: 'Target user profile not found.' }, { status: 404 })
  }

  targetEmail = (targetProfile.email || targetEmail).trim().toLowerCase()
  const isSelf = targetUserId === caller.userId
  const targetCurrent = await resolveTargetUserAccess(targetUserId, targetEmail)
  const targetLevel = targetCurrent.access.accessLevel
  const appliedChanges: string[] = []

  // ── 1. Access Tier & Granular Permissions ──────────────────
  if (body.accessLevel !== undefined || body.permissions !== undefined || body.scopedDepartments !== undefined) {
    const desiredLevel: AccessLevel =
      body.accessLevel !== undefined ? body.accessLevel : targetLevel

    if (!isValidAccessLevel(desiredLevel)) {
      return NextResponse.json({ error: `Invalid accessLevel: ${String(desiredLevel)}` }, { status: 400 })
    }

    const grantCheck = canGrantAccessLevel({
      actorLevel: caller.access.accessLevel,
      targetCurrentLevel: targetLevel,
      desiredLevel,
      isSelf,
      targetEmail,
    })
    if (!grantCheck.allowed) {
      return NextResponse.json({ error: grantCheck.reason ?? 'Forbidden.' }, { status: 403 })
    }

    // Separation of duties: non-founders can never grant Founder-only permissions
    // or permissions they do not themselves hold; HR Admin can only assign baseline Employee/Intern perms.
    const requestedPerms =
      body.permissions !== undefined
        ? sanitizePermissions(body.permissions)
        : body.accessLevel !== undefined && body.accessLevel !== targetLevel
          ? undefined // reset to new tier's defaults unless explicitly provided
          : targetCurrent.access.permissions

    if (requestedPerms && requestedPerms.length > 0 && caller.access.accessLevel !== 'founder') {
      const permCheck = validateGrantedPermissions({
        actor: caller.access,
        requested: requestedPerms,
      })
      if (!permCheck.allowed) {
        return NextResponse.json(
          { error: permCheck.reason ?? 'Not permitted to grant one or more requested permissions.' },
          { status: 403 }
        )
      }
    }

    const persistRes = await persistUserAccessControl({
      targetUserId,
      targetEmail,
      accessLevel: desiredLevel,
      permissions: requestedPerms,
      scopedDepartments: body.scopedDepartments ?? targetCurrent.access.scopedDepartments,
      isCustomized: true,
      actorId: caller.userId,
      actorEmail: caller.email,
      beforeSummary: {
        access_level: targetLevel,
        permissions: targetCurrent.access.permissions,
        scoped_departments: targetCurrent.access.scopedDepartments,
      },
    })

    if (!persistRes.ok) {
      return NextResponse.json({ error: persistRes.error }, { status: 500 })
    }
    appliedChanges.push('access_level')
  }

  // ── 2. Activation / Deactivation Toggle ────────────────────
  if (typeof body.isActive === 'boolean' && body.isActive !== targetProfile.is_active) {
    const activeCheck = canToggleTargetActive({
      actorLevel: caller.access.accessLevel,
      targetCurrentLevel: targetLevel,
      isSelf,
      targetEmail,
    })
    if (!activeCheck.allowed) {
      return NextResponse.json({ error: activeCheck.reason ?? 'Forbidden.' }, { status: 403 })
    }

    const { error: actErr } = await supabaseAdmin
      .from('user_profiles')
      .update({ is_active: body.isActive })
      .eq('id', targetUserId)
    if (actErr) return NextResponse.json({ error: actErr.message }, { status: 500 })

    await writeAuditLog({
      actorId: caller.userId,
      actorEmail: caller.email,
      action: 'user_updated',
      entityTable: 'user_profiles',
      entityId: targetUserId,
      beforeData: { is_active: targetProfile.is_active },
      afterData: { is_active: body.isActive, email: targetEmail },
    })
    appliedChanges.push('is_active')
  }

  // ── 3. Department & Designation ────────────────────────────
  if (body.departmentId !== undefined || body.designation !== undefined) {
    if (!canManageOrg(caller.access.accessLevel)) {
      return NextResponse.json({ error: 'Not authorized to update department or designation.' }, { status: 403 })
    }
    if ((targetLevel === 'founder' || isFounderEmail(targetEmail)) && caller.access.accessLevel !== 'founder') {
      return NextResponse.json({ error: 'Only the Founder can modify Founder profile fields.' }, { status: 403 })
    }

    const patch: Record<string, unknown> = {}
    if (body.departmentId !== undefined) patch.department_id = body.departmentId || null
    if (body.designation !== undefined) patch.designation = body.designation?.trim() || null

    if (Object.keys(patch).length > 0) {
      const { error: updErr } = await (supabaseAdmin as any)
        .from('user_profiles')
        .update(patch)
        .eq('id', targetUserId)
      if (updErr) return NextResponse.json({ error: updErr.message }, { status: 500 })

      await writeAuditLog({
        actorId: caller.userId,
        actorEmail: caller.email,
        action: 'user_updated',
        entityTable: 'user_profiles',
        entityId: targetUserId,
        afterData: patch as any,
      })
      appliedChanges.push('org_profile')
    }
  }

  // ── 4. Reporting Manager (priority 1 in user_approvers) ────
  if (body.managerId !== undefined) {
    if (!canManageOrg(caller.access.accessLevel)) {
      return NextResponse.json({ error: 'Not authorized to update reporting manager.' }, { status: 403 })
    }
    if (body.managerId && body.managerId === targetUserId) {
      return NextResponse.json({ error: 'An employee cannot report to themselves.' }, { status: 400 })
    }

    await supabaseAdmin
      .from('user_approvers')
      .delete()
      .eq('user_id', targetUserId)
      .eq('priority', 1)

    if (body.managerId) {
      await supabaseAdmin
        .from('user_approvers')
        .delete()
        .eq('user_id', targetUserId)
        .eq('approver_id', body.managerId)

      const { error: mgrErr } = await supabaseAdmin.from('user_approvers').insert({
        user_id: targetUserId,
        approver_id: body.managerId,
        priority: 1,
      })
      if (mgrErr) return NextResponse.json({ error: mgrErr.message }, { status: 500 })
    }

    await writeAuditLog({
      actorId: caller.userId,
      actorEmail: caller.email,
      action: 'approver_updated',
      entityTable: 'user_approvers',
      entityId: targetUserId,
      afterData: { manager_id: body.managerId || null },
    })
    appliedChanges.push('manager')
  }

  // ── 5. Face ID Reset ───────────────────────────────────────
  if (body.resetFaceId) {
    if (!canResetTargetFaceId({ actor: caller.access, targetLevel })) {
      return NextResponse.json({ error: 'Not authorized to reset Face ID for this user.' }, { status: 403 })
    }
    const sb2 = getSupabase2Admin()
    if (!sb2) return NextResponse.json({ error: 'Supabase 2 is not configured.' }, { status: 500 })

    const { error: resetErr } = await sb2
      .from('employee_onboarding_profiles')
      .delete()
      .eq('user_id', targetUserId)
    if (resetErr) return NextResponse.json({ error: resetErr.message }, { status: 500 })

    await writeAuditLog({
      actorId: caller.userId,
      actorEmail: caller.email,
      action: 'face_id_reset',
      entityTable: 'employee_onboarding_profiles',
      entityId: targetUserId,
      afterData: { reset_by: caller.email, target_email: targetEmail },
    })
    appliedChanges.push('face_id_reset')
  }

  // ── 6. KYC Verify & Purge Raw Aadhaar / PAN (Privacy Policy §5b) ──
  if (body.kycAction) {
    if (!canVerifyAndPurgeKyc({ actor: caller.access, targetLevel })) {
      return NextResponse.json({ error: 'Not authorized to verify or purge KYC documents.' }, { status: 403 })
    }
    const sb2 = getSupabase2Admin()
    if (!sb2) return NextResponse.json({ error: 'Supabase 2 is not configured.' }, { status: 500 })

    const docType = String(body.kycAction.docType || '').trim().toLowerCase()
    if (!['aadhaar', 'pan', 'tenth', 'twelfth', 'graduation', 'character'].includes(docType)) {
      return NextResponse.json({ error: 'Invalid KYC document type.' }, { status: 400 })
    }

    const { data: onboardRow, error: obErr } = await sb2
      .from('employee_onboarding_profiles')
      .select('documents')
      .eq('user_id', targetUserId)
      .maybeSingle()

    if (obErr || !onboardRow) {
      return NextResponse.json({ error: 'No onboarding record found for this user.' }, { status: 404 })
    }

    const docs =
      onboardRow.documents && typeof onboardRow.documents === 'object'
        ? { ...(onboardRow.documents as Record<string, any>) }
        : {}
    const existingDoc = docs[docType] && typeof docs[docType] === 'object' ? docs[docType] : {}
    const nowIso = new Date().toISOString()

    let purgedSanityAssets = 0
    if (body.kycAction.action === 'verify_and_purge') {
      purgedSanityAssets = await deleteSanityOnboardingDoc({
        email: targetEmail,
        docType,
        assetUrl: typeof existingDoc.url === 'string' ? existingDoc.url : null,
      })
      docs[docType] = {
        verified: true,
        masked_id: maskIdValue(body.kycAction.maskedId, docType),
        verified_by: caller.email,
        verified_at: nowIso,
        purged_at: nowIso,
        url: null,
        name: `Verified & Purged (${maskIdValue(body.kycAction.maskedId, docType)})`,
      }
    } else {
      docs[docType] = {
        ...existingDoc,
        verified: true,
        masked_id: body.kycAction.maskedId
          ? maskIdValue(body.kycAction.maskedId, docType)
          : (existingDoc.masked_id ?? null),
        verified_by: caller.email,
        verified_at: nowIso,
      }
    }

    const { error: saveErr } = await sb2
      .from('employee_onboarding_profiles')
      .update({ documents: docs, updated_at: nowIso })
      .eq('user_id', targetUserId)

    if (saveErr) return NextResponse.json({ error: saveErr.message }, { status: 500 })

    await writeAuditLog({
      actorId: caller.userId,
      actorEmail: caller.email,
      action: 'kyc_verified_purged',
      entityTable: 'employee_onboarding_profiles',
      entityId: targetUserId,
      afterData: {
        doc_type: docType,
        action: body.kycAction.action,
        masked_id: docs[docType].masked_id ?? null,
        purged_sanity_assets: purgedSanityAssets,
      },
    })
    appliedChanges.push('kyc_verified')
  }

  // ── 7. Assign Globally Unique Employee ID (ZN<DOB><2d><L>) ──
  let assignedEmployeeId: string | null = null
  if (body.assignEmployeeIdDob) {
    if (!canManageOrg(caller.access.accessLevel)) {
      return NextResponse.json(
        { error: 'Only Founder, Admin, Director & HR Admin can assign Employee IDs.' },
        { status: 403 }
      )
    }
    const parsedDob = normalizeDobToDdmmyyyy(body.assignEmployeeIdDob)
    if (!parsedDob) {
      return NextResponse.json(
        { error: 'Please enter a valid Date of Birth (YYYY-MM-DD).' },
        { status: 400 }
      )
    }
    const idRes = await assignUniqueEmployeeIdInD1({
      userId: targetUserId,
      email: targetEmail,
      dob: parsedDob.isoDate,
    })
    assignedEmployeeId = idRes.employeeId

    // Best-effort sync birthday on SB1 user_profiles
    try {
      await (supabaseAdmin as any)
        .from('user_profiles')
        .update({ birthday: parsedDob.isoDate })
        .eq('id', targetUserId)
    } catch {
      // Non-fatal
    }

    await writeAuditLog({
      actorId: caller.userId,
      actorEmail: caller.email,
      action: 'user_updated',
      entityTable: 'employee_identities',
      entityId: targetUserId,
      afterData: {
        employee_id: idRes.employeeId,
        email: targetEmail,
        reused: idRes.reused,
      },
    }).catch(() => {})
    appliedChanges.push('employee_id')
  }

  revalidatePath('/directory')
  revalidatePath('/hierarchy')
  revalidatePath('/admin/users')
  revalidatePath('/admin/org')

  return NextResponse.json({
    success: true,
    userId: targetUserId,
    appliedChanges,
    ...(assignedEmployeeId ? { employeeId: assignedEmployeeId } : {}),
  })
}
