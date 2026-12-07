import { NextResponse, type NextRequest } from 'next/server'
import { revalidatePath } from 'next/cache'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { writeAuditLog } from '@/lib/audit'
import { canUpdateApplicantStage } from '@/lib/rbac'
import { getServerAccessContext, persistUserAccessControl, resolveTargetUserAccess } from '@/lib/rbac-server'
import { upsertProvisionedHierarchyNode } from '@/lib/hierarchy-server'
import {
  type RequisitionStatus,
  getHiringRequisitionByIdFromMongo,
  recordHireAgainstRequisitionInMongo,
  updateHiringRequisitionInMongo,
} from '@/lib/requisitions-mongo'

export const dynamic = 'force-dynamic'

const HR_MUTABLE_STATUSES = new Set<RequisitionStatus>([
  'submitted',
  'hr_review',
  'recruiting',
  'rejected',
  'cancelled',
])

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const caller = await getServerAccessContext()
  if (!caller) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const { id } = await context.params
  const existing = await getHiringRequisitionByIdFromMongo(id)
  if (!existing) {
    return NextResponse.json({ error: 'Hiring requisition not found.' }, { status: 404 })
  }

  const body = (await request.json().catch(() => ({}))) as {
    status?: RequisitionStatus
    hr_notes?: string | null
    linked_career_role_id?: string | null
    link_hired_user_id?: string | null
  }

  const isHrOrExec = canUpdateApplicantStage(caller.access.accessLevel)
  const isRequester = existing.requested_by_user_id === caller.userId

  if (body.status === 'cancelled') {
    if (!isRequester && !isHrOrExec) {
      return NextResponse.json(
        { error: 'Only the requesting manager or HR can cancel this requisition.' },
        { status: 403 }
      )
    }
    if (['fulfilled', 'rejected', 'cancelled'].includes(existing.status)) {
      return NextResponse.json(
        { error: `Cannot cancel a requisition that is already ${existing.status}.` },
        { status: 400 }
      )
    }
  } else if (!isHrOrExec) {
    return NextResponse.json(
      { error: 'Only HR Executives / HR Admins / Leadership can update requisition processing status.' },
      { status: 403 }
    )
  }

  const patch: Parameters<typeof updateHiringRequisitionInMongo>[1] = {}
  if (body.status) {
    if (!HR_MUTABLE_STATUSES.has(body.status)) {
      return NextResponse.json(
        { error: `Status "${body.status}" is managed automatically through hiring placement.` },
        { status: 400 }
      )
    }
    if (existing.status === 'fulfilled' || existing.status === 'cancelled') {
      return NextResponse.json(
        { error: `Cannot modify status after requisition is ${existing.status}.` },
        { status: 400 }
      )
    }
    patch.status = body.status
  }

  if (isHrOrExec) {
    patch.hr_owner_user_id = caller.userId
    if (body.hr_notes !== undefined) {
      patch.hr_notes = body.hr_notes ? String(body.hr_notes).trim() : null
    }
    if (body.linked_career_role_id !== undefined) {
      patch.linked_career_role_id = body.linked_career_role_id
        ? String(body.linked_career_role_id).trim()
        : null
    }
  }

  if (body.link_hired_user_id) {
    if (!isHrOrExec) {
      return NextResponse.json(
        { error: 'Only HR / Leadership can link a hired employee to a requisition.' },
        { status: 403 }
      )
    }
    const hiredUserId = String(body.link_hired_user_id).trim()
    const { data: hiredProfile } = await supabaseAdmin
      .from('user_profiles')
      .select('id, email, full_name, display_name, is_active')
      .eq('id', hiredUserId)
      .maybeSingle()

    if (!hiredProfile || !hiredProfile.is_active) {
      return NextResponse.json({ error: 'Selected active employee not found.' }, { status: 404 })
    }

    await (supabaseAdmin as any)
      .from('user_profiles')
      .update({ department_id: existing.department_id })
      .eq('id', hiredUserId)

    if (existing.target_hierarchy_level >= 1) {
      const targetAccess = await resolveTargetUserAccess(hiredUserId, hiredProfile.email).catch(() => null)
      if (
        targetAccess &&
        (targetAccess.access.accessLevel === 'employee' || targetAccess.access.accessLevel === 'intern')
      ) {
        await persistUserAccessControl({
          targetUserId: hiredUserId,
          targetEmail: hiredProfile.email,
          accessLevel: 'manager',
          actorId: caller.userId,
          actorEmail: caller.email,
        }).catch(() => {})
      }
    }

    const interimManagerId = existing.suggested_manager_id || existing.requested_by_user_id
    const interimManagerName = existing.suggested_manager_name || existing.requested_by_name

    await upsertProvisionedHierarchyNode({
      userId: hiredUserId,
      departmentId: existing.department_id,
      hierarchyLevel: existing.target_hierarchy_level,
      reportsToUserId: interimManagerId,
      actorId: caller.userId,
    })

    const hireDoc = await recordHireAgainstRequisitionInMongo({
      requisitionId: id,
      linkedOfferId: null,
      hiredUserId,
      hiredUserName: hiredProfile.display_name || hiredProfile.full_name || hiredProfile.email,
      hiredUserEmail: hiredProfile.email,
      interimManagerId,
      interimManagerName,
    })

    await writeAuditLog({
      actorId: caller.userId,
      actorEmail: caller.email,
      action: 'user_updated',
      entityTable: 'hr_hiring_requisition_hires',
      entityId: hiredUserId,
      afterData: {
        requisition_id: id,
        department_id: existing.department_id,
        interim_manager_id: interimManagerId,
      },
    }).catch(() => {})

    try {
      revalidatePath('/requisitions')
    } catch {
      // Non-fatal
    }

    return NextResponse.json({
      success: true,
      hire: hireDoc,
      requisition: await getHiringRequisitionByIdFromMongo(id),
    })
  }

  const updated = await updateHiringRequisitionInMongo(id, patch)
  if (!updated) {
    return NextResponse.json({ error: 'Failed to update requisition.' }, { status: 500 })
  }

  await writeAuditLog({
    actorId: caller.userId,
    actorEmail: caller.email,
    action: 'user_updated',
    entityTable: 'hr_hiring_requisitions',
    entityId: id,
    beforeData: {
      status: existing.status,
      hr_notes: existing.hr_notes,
    },
    afterData: {
      status: updated.status,
      hr_notes: updated.hr_notes,
    },
  }).catch(() => {})

  try {
    revalidatePath('/requisitions')
  } catch {
    // Non-fatal
  }

  return NextResponse.json({ success: true, requisition: updated })
}
