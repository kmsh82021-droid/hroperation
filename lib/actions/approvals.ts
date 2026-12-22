'use server'

import { supabaseAdmin } from '@/lib/supabase/admin'
import { writeAuditLog } from '@/lib/audit'
import { revalidatePath } from 'next/cache'
import {
  sendLeaveApprovedEmail,
  sendLeaveRejectedEmail,
  sendCorrectionReviewedEmail,
  sendLeaveSubmittedEmail,
} from '@/lib/email'
import { getEmailFlags } from '@/lib/actions/app-settings'
import { getServerAccessContext } from '@/lib/rbac-server'
import {
  canResendLeaveNotifications,
  canReviewAttendanceCorrection,
  canReviewLeaveRequest,
} from '@/lib/rbac'
import {
  computeAttendanceTotalHours,
  extractLeaveYear,
  normalizeAttendanceTimestamp,
  roundDays,
} from '@/lib/leave-balance'
import { getUserLeaveBalanceSnapshot } from '@/lib/leave-balance-server'
import {
  getMonthlyAttendanceDay,
  parseCompositeAttendanceId,
  upsertMonthlyAttendanceDay,
} from '@/lib/attendance-monthly-mongo'

type CorrectionField = 'clock_in' | 'clock_out' | 'break_start' | 'break_end'
const ALLOWED_CORRECTION_FIELDS = new Set<CorrectionField>([
  'clock_in',
  'clock_out',
  'break_start',
  'break_end',
])

function buildAttendanceFieldUpdate(
  field: CorrectionField,
  value: string
): Partial<Record<CorrectionField, string>> {
  switch (field) {
    case 'clock_in':
      return { clock_in: value }
    case 'clock_out':
      return { clock_out: value }
    case 'break_start':
      return { break_start: value }
    case 'break_end':
      return { break_end: value }
  }
}

async function resolveAccountsEmails(excludeEmail?: string | null): Promise<string[]> {
  const { data: accountsUserIds } = await supabaseAdmin
    .from('user_roles')
    .select('user_id')
    .eq('role', 'accounts')

  const accountsEmails: string[] = []
  if (accountsUserIds && accountsUserIds.length > 0) {
    const { data: acctProfiles } = await supabaseAdmin
      .from('user_profiles')
      .select('email')
      .in('id', accountsUserIds.map((r: { user_id: string }) => r.user_id))
    acctProfiles?.forEach((p: { email: string | null }) => {
      if (p.email && p.email !== excludeEmail) accountsEmails.push(p.email)
    })
  }
  if (accountsEmails.length === 0) {
    const fallback = process.env.ACCOUNTS_NOTIFY_EMAIL ?? 'accounts@yourcompany.com'
    if (fallback !== excludeEmail) accountsEmails.push(fallback)
  }
  return accountsEmails
}

async function isUserAssignedApprover(targetUserId: string, actorId: string): Promise<boolean> {
  if (!targetUserId || !actorId || targetUserId === actorId) return false
  const { data } = await supabaseAdmin
    .from('user_approvers')
    .select('approver_id')
    .eq('user_id', targetUserId)
    .eq('approver_id', actorId)
    .limit(1)
    .maybeSingle()
  return Boolean(data?.approver_id)
}

export async function approveLeave(leaveId: string): Promise<{ success: boolean; error?: string }> {
  const ctx = await getServerAccessContext()
  if (!ctx) return { success: false, error: 'Not authenticated' }

  const { data: leave } = await supabaseAdmin
    .from('leave_requests')
    .select('id, user_id, days_count, leave_type, approver_id, start_date, end_date, status')
    .eq('id', leaveId)
    .maybeSingle()

  if (!leave) return { success: false, error: 'Leave request not found' }

  const assignedApprover =
    leave.approver_id !== ctx.userId && leave.user_id !== ctx.userId
      ? await isUserAssignedApprover(leave.user_id, ctx.userId)
      : false

  const authz = canReviewLeaveRequest({
    actorLevel: ctx.access.accessLevel,
    actorId: ctx.userId,
    targetUserId: leave.user_id,
    designatedApproverId: leave.approver_id,
    isAssignedApprover: assignedApprover,
  })
  if (!authz.allowed) {
    return { success: false, error: authz.reason ?? 'Not authorised to approve this request' }
  }

  // Prevent double-approval (balance would be incremented twice)
  if (leave.status === 'approved') return { success: true }
  if (leave.status !== 'pending') {
    return { success: false, error: `Cannot approve a leave request with status "${leave.status}"` }
  }

  const { data: updatedLeave, error: updateErr } = await supabaseAdmin
    .from('leave_requests')
    .update({ status: 'approved', reviewed_at: new Date().toISOString() })
    .eq('id', leaveId)
    .eq('status', 'pending')
    .select('id')
    .maybeSingle()

  if (updateErr) return { success: false, error: updateErr.message }
  if (!updatedLeave) {
    const { data: latest } = await supabaseAdmin
      .from('leave_requests')
      .select('status')
      .eq('id', leaveId)
      .maybeSingle()
    if (latest?.status === 'approved') return { success: true }
    return {
      success: false,
      error: `This leave request was already updated (current status: "${latest?.status ?? 'unknown'}"). Please refresh.`,
    }
  }

  const year = extractLeaveYear(leave.start_date) ?? new Date().getFullYear()

  // Live SB1 schema: leave_balances has only `total` and `used` (pending is computed dynamically)
  const { data: balance } = await supabaseAdmin
    .from('leave_balances')
    .select('used, total')
    .eq('user_id', leave.user_id)
    .eq('leave_type', leave.leave_type)
    .eq('year', year)
    .maybeSingle()

  if (balance) {
    const newUsed = roundDays(Number(balance.used) + Number(leave.days_count))
    const { error: balErr } = await supabaseAdmin
      .from('leave_balances')
      .update({ used: newUsed })
      .eq('user_id', leave.user_id)
      .eq('leave_type', leave.leave_type)
      .eq('year', year)
    if (balErr) {
      // Compensate: revert leave_requests back to pending so status and balance stay consistent
      await supabaseAdmin
        .from('leave_requests')
        .update({ status: 'pending', reviewed_at: null })
        .eq('id', leaveId)
        .eq('status', 'approved')
      return { success: false, error: `Failed to update leave balance: ${balErr.message}` }
    }
  }

  // Send email — outside balance check so sick/unpaid/maternity get emails too
  const [{ data: employeeProfile }, { data: approverProfile }, snapshot] = await Promise.all([
    supabaseAdmin.from('user_profiles').select('full_name, email').eq('id', leave.user_id).maybeSingle(),
    supabaseAdmin.from('user_profiles').select('full_name, email').eq('id', ctx.userId).maybeSingle(),
    getUserLeaveBalanceSnapshot(leave.user_id, leave.leave_type, year),
  ])

  const accountsEmails = await resolveAccountsEmails(employeeProfile?.email)

  if (employeeProfile?.email) {
    const flags = await getEmailFlags()
    if (flags.email_leave_approved) {
      await sendLeaveApprovedEmail({
        employeeEmail: employeeProfile.email,
        accountsEmails,
        employeeName: employeeProfile.full_name ?? '',
        leaveType: leave.leave_type,
        startDate: leave.start_date,
        endDate: leave.end_date,
        daysCount: Number(leave.days_count),
        approverName: approverProfile?.full_name ?? ctx.fullName ?? 'Your Manager',
        approverEmail: approverProfile?.email ?? ctx.email,
        leaveBalanceRemaining: snapshot.remaining,
      }).catch(console.error)
    }
  }

  await writeAuditLog({
    actorId: ctx.userId,
    actorEmail: ctx.email,
    action: 'leave_approved',
    entityTable: 'leave_requests',
    entityId: leaveId,
    afterData: { status: 'approved', approver_level: ctx.access.accessLevel },
  })

  revalidatePath('/')
  revalidatePath('/manager/approvals')
  revalidatePath('/leave')
  revalidatePath('/admin/leave')
  return { success: true }
}

export async function rejectLeave(leaveId: string, reason: string): Promise<{ success: boolean; error?: string }> {
  const ctx = await getServerAccessContext()
  if (!ctx) return { success: false, error: 'Not authenticated' }

  const { data: leave } = await supabaseAdmin
    .from('leave_requests')
    .select('id, user_id, days_count, leave_type, approver_id, start_date, end_date, status')
    .eq('id', leaveId)
    .maybeSingle()

  if (!leave) return { success: false, error: 'Leave request not found' }

  const assignedApprover =
    leave.approver_id !== ctx.userId && leave.user_id !== ctx.userId
      ? await isUserAssignedApprover(leave.user_id, ctx.userId)
      : false

  const authz = canReviewLeaveRequest({
    actorLevel: ctx.access.accessLevel,
    actorId: ctx.userId,
    targetUserId: leave.user_id,
    designatedApproverId: leave.approver_id,
    isAssignedApprover: assignedApprover,
  })
  if (!authz.allowed) {
    return { success: false, error: authz.reason ?? 'Not authorised to reject this request' }
  }

  if (leave.status === 'rejected') return { success: true }
  if (leave.status !== 'pending') {
    return { success: false, error: `Cannot reject a leave request with status "${leave.status}"` }
  }

  const { data: updatedLeave, error: updateErr } = await supabaseAdmin
    .from('leave_requests')
    .update({ status: 'rejected', rejection_reason: reason, reviewed_at: new Date().toISOString() })
    .eq('id', leaveId)
    .eq('status', 'pending')
    .select('id')
    .maybeSingle()

  if (updateErr) return { success: false, error: updateErr.message }
  if (!updatedLeave) {
    const { data: latest } = await supabaseAdmin
      .from('leave_requests')
      .select('status')
      .eq('id', leaveId)
      .maybeSingle()
    if (latest?.status === 'rejected') return { success: true }
    return {
      success: false,
      error: `This leave request was already updated (current status: "${latest?.status ?? 'unknown'}"). Please refresh.`,
    }
  }

  const year = extractLeaveYear(leave.start_date) ?? new Date().getFullYear()

  // Pending days are computed dynamically from leave_requests(status='pending');
  // flipping this request to 'rejected' automatically frees those pending days.
  const [{ data: employeeProfile }, { data: approverProfile }, snapshot] = await Promise.all([
    supabaseAdmin.from('user_profiles').select('full_name, email').eq('id', leave.user_id).maybeSingle(),
    supabaseAdmin.from('user_profiles').select('full_name').eq('id', ctx.userId).maybeSingle(),
    getUserLeaveBalanceSnapshot(leave.user_id, leave.leave_type, year),
  ])

  if (employeeProfile?.email) {
    const flags = await getEmailFlags()
    if (flags.email_leave_rejected) {
      await sendLeaveRejectedEmail({
        employeeEmail: employeeProfile.email,
        employeeName: employeeProfile.full_name ?? '',
        leaveType: leave.leave_type,
        startDate: leave.start_date,
        endDate: leave.end_date,
        daysCount: Number(leave.days_count),
        approverName: approverProfile?.full_name ?? ctx.fullName ?? 'Your Manager',
        rejectionReason: reason,
        leaveBalanceRemaining: snapshot.remaining,
      }).catch(console.error)
    }
  }

  await writeAuditLog({
    actorId: ctx.userId,
    actorEmail: ctx.email,
    action: 'leave_rejected',
    entityTable: 'leave_requests',
    entityId: leaveId,
    afterData: { status: 'rejected', rejection_reason: reason, approver_level: ctx.access.accessLevel },
  })

  revalidatePath('/')
  revalidatePath('/manager/approvals')
  revalidatePath('/leave')
  revalidatePath('/admin/leave')
  return { success: true }
}

export async function approveCorrection(correctionId: string): Promise<{ success: boolean; error?: string }> {
  const ctx = await getServerAccessContext()
  if (!ctx) return { success: false, error: 'Not authenticated' }

  // Fetch correction via admin (bypass RLS)
  const { data: correction } = await supabaseAdmin
    .from('attendance_corrections')
    .select('id, attendance_id, field, proposed_value, original_value, user_id, status')
    .eq('id', correctionId)
    .maybeSingle()

  if (!correction) return { success: false, error: 'Correction not found' }

  const authz = canReviewAttendanceCorrection({
    actorLevel: ctx.access.accessLevel,
    actorId: ctx.userId,
    targetUserId: correction.user_id,
  })
  if (!authz.allowed) {
    return { success: false, error: authz.reason ?? 'Not authorised to approve corrections' }
  }

  if (correction.status === 'applied') return { success: true }
  if (correction.status !== 'submitted') {
    return { success: false, error: `Cannot approve a correction with status "${correction.status}"` }
  }

  if (!ALLOWED_CORRECTION_FIELDS.has(correction.field as CorrectionField)) {
    return { success: false, error: `Unsupported attendance correction field "${correction.field}"` }
  }
  const safeField = correction.field as CorrectionField

  const parsedAtt = parseCompositeAttendanceId(correction.attendance_id)
  if (!parsedAtt) {
    return { success: false, error: 'Legacy attendance record ID is no longer editable here; use Regularization.' }
  }
  const attendanceRow = { work_date: parsedAtt.workDate }

  // Normalise legacy "HH:MM" values
  const proposedISO = normalizeAttendanceTimestamp(
    correction.proposed_value,
    attendanceRow.work_date
  )

  // Mark applied atomically first to prevent concurrent double application
  const { data: updatedCorr, error: corrErr } = await supabaseAdmin
    .from('attendance_corrections')
    .update({ status: 'applied', reviewed_by: ctx.userId, reviewed_at: new Date().toISOString() })
    .eq('id', correctionId)
    .eq('status', 'submitted')
    .select('id')
    .maybeSingle()

  if (corrErr) return { success: false, error: corrErr.message }
  if (!updatedCorr) {
    const { data: latest } = await supabaseAdmin
      .from('attendance_corrections')
      .select('status')
      .eq('id', correctionId)
      .maybeSingle()
    if (latest?.status === 'applied') return { success: true }
    return {
      success: false,
      error: `This correction was already updated (current status: "${latest?.status ?? 'unknown'}"). Please refresh.`,
    }
  }

  try {
    const fieldPatch = buildAttendanceFieldUpdate(safeField, proposedISO)
    const updatedAtt = await upsertMonthlyAttendanceDay({
      user_id: parsedAtt.userId,
      work_date: parsedAtt.workDate,
      ...fieldPatch,
    })
    const newHours = computeAttendanceTotalHours(updatedAtt)
    if (newHours !== null) {
      await upsertMonthlyAttendanceDay({
        user_id: parsedAtt.userId,
        work_date: parsedAtt.workDate,
        total_hours: newHours,
      })
    }
  } catch (attErr: any) {
    // Compensate: revert correction back to 'submitted' so it is not stuck in 'applied'
    await supabaseAdmin
      .from('attendance_corrections')
      .update({ status: 'submitted', reviewed_by: null, reviewed_at: null })
      .eq('id', correctionId)
      .eq('status', 'applied')
    return { success: false, error: attErr?.message || 'Failed to update monthly attendance record.' }
  }

  await writeAuditLog({
    actorId: ctx.userId,
    actorEmail: ctx.email,
    action: 'correction_approved',
    entityTable: 'attendance_corrections',
    entityId: correctionId,
    afterData: {
      status: 'applied',
      field: safeField,
      applied_value: proposedISO,
      reviewer_level: ctx.access.accessLevel,
    },
  })

  // Email employee
  const [flags, { data: reviewerProfile }, { data: empProfile }] = await Promise.all([
    getEmailFlags(),
    supabaseAdmin.from('user_profiles').select('full_name').eq('id', ctx.userId).maybeSingle(),
    supabaseAdmin.from('user_profiles').select('full_name, email').eq('id', correction.user_id).maybeSingle(),
  ])

  if (flags.email_correction_reviewed && empProfile?.email && attendanceRow?.work_date) {
    await sendCorrectionReviewedEmail({
      employeeEmail: empProfile.email,
      employeeName: empProfile.full_name ?? '',
      workDate: attendanceRow.work_date,
      field: safeField,
      originalValue: correction.original_value,
      proposedValue: proposedISO,
      action: 'approved',
      reviewerName: reviewerProfile?.full_name ?? ctx.email ?? 'Your manager',
    }).catch(console.error)
  }

  revalidatePath('/')
  revalidatePath('/manager/approvals')
  revalidatePath('/corrections')
  revalidatePath('/attendance')
  revalidatePath('/timesheets')
  return { success: true }
}

export async function rejectCorrection(correctionId: string): Promise<{ success: boolean; error?: string }> {
  const ctx = await getServerAccessContext()
  if (!ctx) return { success: false, error: 'Not authenticated' }

  // Fetch correction details before rejecting
  const { data: correction } = await supabaseAdmin
    .from('attendance_corrections')
    .select('id, attendance_id, field, proposed_value, original_value, user_id, status')
    .eq('id', correctionId)
    .maybeSingle()

  if (!correction) return { success: false, error: 'Correction not found' }

  const authz = canReviewAttendanceCorrection({
    actorLevel: ctx.access.accessLevel,
    actorId: ctx.userId,
    targetUserId: correction.user_id,
  })
  if (!authz.allowed) {
    return { success: false, error: authz.reason ?? 'Not authorised to reject corrections' }
  }

  if (correction.status === 'rejected') return { success: true }
  if (correction.status !== 'submitted') {
    return { success: false, error: `Cannot reject a correction with status "${correction.status}"` }
  }

  const { data: updatedCorr, error: corrErr } = await supabaseAdmin
    .from('attendance_corrections')
    .update({ status: 'rejected', reviewed_by: ctx.userId, reviewed_at: new Date().toISOString() })
    .eq('id', correctionId)
    .eq('status', 'submitted')
    .select('id')
    .maybeSingle()

  if (corrErr) return { success: false, error: corrErr.message }
  if (!updatedCorr) {
    const { data: latest } = await supabaseAdmin
      .from('attendance_corrections')
      .select('status')
      .eq('id', correctionId)
      .maybeSingle()
    if (latest?.status === 'rejected') return { success: true }
    return {
      success: false,
      error: `This correction was already updated (current status: "${latest?.status ?? 'unknown'}"). Please refresh.`,
    }
  }

  await writeAuditLog({
    actorId: ctx.userId,
    actorEmail: ctx.email,
    action: 'correction_rejected',
    entityTable: 'attendance_corrections',
    entityId: correctionId,
    afterData: { status: 'rejected', reviewer_level: ctx.access.accessLevel },
  })

  // Email employee
  const parsedRejectedAtt = parseCompositeAttendanceId(correction.attendance_id)
  const attendanceRow = parsedRejectedAtt
    ? (await getMonthlyAttendanceDay(parsedRejectedAtt.userId, parsedRejectedAtt.workDate)) ?? {
        work_date: parsedRejectedAtt.workDate,
      }
    : null
  const [flags, { data: reviewerProfile }, { data: empProfile }] = await Promise.all([
    getEmailFlags(),
    supabaseAdmin.from('user_profiles').select('full_name').eq('id', ctx.userId).maybeSingle(),
    supabaseAdmin.from('user_profiles').select('full_name, email').eq('id', correction.user_id).maybeSingle(),
  ])

  if (flags.email_correction_reviewed && empProfile?.email && attendanceRow?.work_date) {
    await sendCorrectionReviewedEmail({
      employeeEmail: empProfile.email,
      employeeName: empProfile.full_name ?? '',
      workDate: attendanceRow.work_date,
      field: correction.field,
      originalValue: correction.original_value,
      proposedValue: correction.proposed_value,
      action: 'rejected',
      reviewerName: reviewerProfile?.full_name ?? ctx.email ?? 'Your manager',
    }).catch(console.error)
  }

  revalidatePath('/')
  revalidatePath('/manager/approvals')
  revalidatePath('/corrections')
  return { success: true }
}

export async function resendLeaveNotification(leaveId: string): Promise<{ success: boolean; error?: string }> {
  const ctx = await getServerAccessContext()
  if (!ctx) return { success: false, error: 'Not authenticated' }
  if (!canResendLeaveNotifications(ctx.access.accessLevel)) {
    return { success: false, error: 'Not authorised' }
  }

  const { data: leave } = await supabaseAdmin
    .from('leave_requests')
    .select('user_id, leave_type, start_date, end_date, days_count, reason, approver_id')
    .eq('id', leaveId)
    .maybeSingle()

  if (!leave) return { success: false, error: 'Leave request not found' }
  if (!leave.approver_id) return { success: false, error: 'No approver set on this request' }

  const leaveYear = extractLeaveYear(leave.start_date) ?? new Date().getFullYear()
  const [{ data: empProfile }, { data: approverProfile }, snapshot] = await Promise.all([
    supabaseAdmin.from('user_profiles').select('full_name, email').eq('id', leave.user_id).maybeSingle(),
    supabaseAdmin.from('user_profiles').select('full_name, email').eq('id', leave.approver_id).maybeSingle(),
    getUserLeaveBalanceSnapshot(leave.user_id, leave.leave_type, leaveYear),
  ])

  if (!empProfile?.email) return { success: false, error: 'Employee email not found' }
  if (!approverProfile?.email) return { success: false, error: 'Approver email not found' }

  await sendLeaveSubmittedEmail({
    employeeEmail: empProfile.email,
    employeeName: empProfile.full_name ?? empProfile.email,
    leaveType: leave.leave_type,
    startDate: leave.start_date,
    endDate: leave.end_date,
    daysCount: Number(leave.days_count),
    reason: leave.reason ?? '',
    approverName: approverProfile.full_name ?? approverProfile.email,
    approverEmail: approverProfile.email,
    leaveBalanceRemaining: snapshot.remaining,
  })

  return { success: true }
}

export async function resendLeaveApprovalEmail(leaveId: string): Promise<{ success: boolean; error?: string }> {
  const ctx = await getServerAccessContext()
  if (!ctx) return { success: false, error: 'Not authenticated' }
  if (!canResendLeaveNotifications(ctx.access.accessLevel)) {
    return { success: false, error: 'Not authorised' }
  }

  const { data: leave } = await supabaseAdmin
    .from('leave_requests')
    .select('user_id, leave_type, start_date, end_date, days_count, approver_id, status')
    .eq('id', leaveId)
    .maybeSingle()

  if (!leave) return { success: false, error: 'Leave request not found' }
  if (leave.status !== 'approved') return { success: false, error: 'Leave is not approved' }

  const leaveYear = extractLeaveYear(leave.start_date) ?? new Date().getFullYear()
  const [{ data: empProfile }, { data: approverProfile }, snapshot] = await Promise.all([
    supabaseAdmin.from('user_profiles').select('full_name, email').eq('id', leave.user_id).maybeSingle(),
    leave.approver_id
      ? supabaseAdmin.from('user_profiles').select('full_name, email').eq('id', leave.approver_id).maybeSingle()
      : Promise.resolve({ data: null }),
    getUserLeaveBalanceSnapshot(leave.user_id, leave.leave_type, leaveYear),
  ])

  if (!empProfile?.email) return { success: false, error: 'Employee email not found' }

  const accountsEmails = await resolveAccountsEmails(empProfile.email)

  await sendLeaveApprovedEmail({
    employeeEmail: empProfile.email,
    accountsEmails,
    employeeName: empProfile.full_name ?? empProfile.email,
    leaveType: leave.leave_type,
    startDate: leave.start_date,
    endDate: leave.end_date,
    daysCount: Number(leave.days_count),
    approverName: approverProfile?.full_name ?? 'Your Manager',
    approverEmail: approverProfile?.email ?? '',
    leaveBalanceRemaining: snapshot.remaining,
  })

  return { success: true }
}
