import { NextResponse, type NextRequest } from 'next/server'
import { revalidatePath } from 'next/cache'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { getSupabase2Admin } from '@/lib/supabase/admin2'
import { writeAuditLog } from '@/lib/audit'
import { canManageOrg, canToggleTargetActive, canUpdateApplicantStage } from '@/lib/rbac'
import { getServerAccessContext, resolveTargetUserAccess } from '@/lib/rbac-server'
import {
  getMisconductRecordByIdFromMongo,
  listMisconductRecordsFromMongo,
  resolveMisconductCaseInMongo,
} from '@/lib/absconding-mongo'
import { sendAbscondingTerminationEmail } from '@/lib/absconding-emails'

export const dynamic = 'force-dynamic'

export async function GET() {
  const caller = await getServerAccessContext()
  if (!caller) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const isPrivilegedViewer = canUpdateApplicantStage(caller.access.accessLevel)

  const { data: approverRows } = await supabaseAdmin
    .from('user_approvers')
    .select('user_id')
    .eq('approver_id', caller.userId)

  const directReportIds = new Set(
    ((approverRows ?? []) as Array<{ user_id: string }>).map((r) => r.user_id)
  )

  const records = await listMisconductRecordsFromMongo({
    viewerId: caller.userId,
    isPrivilegedViewer,
    directReportIds,
  })

  return NextResponse.json({
    viewer: {
      userId: caller.userId,
      displayName: caller.displayName,
      isPrivilegedViewer,
      canMarkAbsconding: isPrivilegedViewer || caller.access.accessLevel === 'manager' || directReportIds.size > 0,
    },
    records,
  })
}

export async function POST(request: NextRequest) {
  const caller = await getServerAccessContext()
  if (!caller) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const body = (await request.json().catch(() => ({}))) as {
    caseId?: string
    action?: 'mark_absconded'
    reason?: string
  }

  const caseId = String(body.caseId || '').trim()
  if (!caseId || body.action !== 'mark_absconded') {
    return NextResponse.json({ error: 'Valid caseId and action="mark_absconded" are required.' }, { status: 400 })
  }

  const record = await getMisconductRecordByIdFromMongo(caseId)
  if (!record) {
    return NextResponse.json({ error: 'Misconduct case not found.' }, { status: 404 })
  }
  if (record.status === 'absconded_terminated') {
    return NextResponse.json({ error: 'This employee is already marked absconded and terminated.' }, { status: 400 })
  }

  const isPrivileged = canManageOrg(caller.access.accessLevel) || canUpdateApplicantStage(caller.access.accessLevel)
  const { data: approverRow } = await supabaseAdmin
    .from('user_approvers')
    .select('user_id')
    .eq('user_id', record.user_id)
    .eq('approver_id', caller.userId)
    .maybeSingle()

  const isDirectManager = record.manager_id === caller.userId || Boolean(approverRow)

  if (!isPrivileged && !isDirectManager) {
    return NextResponse.json(
      { error: 'Only the employee’s Direct Reporting Manager or HR / Leadership can mark them absconded.' },
      { status: 403 }
    )
  }

  const targetAccess = await resolveTargetUserAccess(record.user_id, record.employee_email)
  const activeCheck = canToggleTargetActive({
    actorLevel: caller.access.accessLevel,
    targetCurrentLevel: targetAccess.access.accessLevel,
    isSelf: record.user_id === caller.userId,
    targetEmail: record.employee_email,
  })
  if (!activeCheck.allowed) {
    return NextResponse.json({ error: activeCheck.reason || 'Not permitted to deactivate this user.' }, { status: 403 })
  }

  const nowIso = new Date().toISOString()

  // 1. Deactivate portal profile & revoke active auth sessions
  await supabaseAdmin
    .from('user_profiles')
    .update({ is_active: false })
    .eq('id', record.user_id)

  await (supabaseAdmin.auth.admin as any).signOut?.(record.user_id).catch(() => {})

  // 2. End active job assignment in Supabase 2 if configured
  const sb2 = getSupabase2Admin()
  if (sb2) {
    await sb2
      .from('employee_job_assignments')
      .update({ status: 'ended', updated_at: nowIso })
      .eq('employee_email', record.employee_email)
  }

  // 3. Resolve MongoDB misconduct record as absconded_terminated
  const note =
    body.reason?.trim() ||
    `Marked absconded and terminated for serious misconduct (${record.consecutive_absent_days} consecutive unapproved absent working days) by ${caller.displayName}.`

  const updated = await resolveMisconductCaseInMongo({
    caseId: record.id,
    status: 'absconded_terminated',
    resolutionNote: note,
    resolvedByUserId: caller.userId,
    resolvedByName: caller.displayName,
  })

  await writeAuditLog({
    actorId: caller.userId,
    actorEmail: caller.email,
    action: 'user_updated',
    entityTable: 'hr_misconduct_records',
    entityId: record.id,
    beforeData: { status: record.status, user_id: record.user_id },
    afterData: {
      status: 'absconded_terminated',
      case_code: record.case_code,
      consecutive_absent_days: record.consecutive_absent_days,
      is_active: false,
    },
  }).catch(() => {})

  // 4. Notify employee of termination order
  await sendAbscondingTerminationEmail({
    employeeEmail: record.employee_email,
    personalEmail: record.personal_email,
    employeeName: record.employee_name,
    caseCode: record.case_code,
    consecutiveAbsentDays: record.consecutive_absent_days,
    terminatedByName: caller.displayName,
  }).catch(() => {})

  try {
    revalidatePath('/absconding')
    revalidatePath('/directory')
    revalidatePath('/hierarchy')
  } catch {
    // Non-fatal
  }

  return NextResponse.json({ success: true, record: updated })
}
