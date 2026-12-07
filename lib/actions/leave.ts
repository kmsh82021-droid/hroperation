'use server'

import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { writeAuditLog } from '@/lib/audit'
import { sendLeaveSubmittedEmail, sendLeaveWithdrawnEmail } from '@/lib/email'
import { getEmailFlags } from '@/lib/actions/app-settings'
import { calcWorkingDays } from '@/lib/helpers'
import { getServerAccessContext } from '@/lib/rbac-server'
import { canLogSickLeaveOnBehalf } from '@/lib/rbac'
import {
  extractLeaveYear,
  getTodayIsoDate,
  isValidIsoDate,
  roundDays,
} from '@/lib/leave-balance'
import { getUserLeaveBalanceSnapshot } from '@/lib/leave-balance-server'
import { revalidatePath } from 'next/cache'

const ALLOWED_DAY_TYPES = new Set(['full', 'half_am', 'half_pm'])

export async function submitLeaveRequest(params: {
  leaveType: string
  startDate: string
  endDate: string
  dayType: string
  reason: string
}): Promise<{ success: boolean; error?: string }> {
  // Validate dates (strict calendar ISO dates + IST today comparison — no local-TZ off-by-one)
  const startDate = String(params.startDate ?? '').trim()
  const endDate = String(params.endDate ?? '').trim()

  if (!isValidIsoDate(startDate) || !isValidIsoDate(endDate)) {
    return { success: false, error: 'Invalid start or end date.' }
  }
  if (endDate < startDate) {
    return { success: false, error: 'End date cannot be before start date.' }
  }
  if (!ALLOWED_DAY_TYPES.has(params.dayType)) {
    return { success: false, error: 'Invalid day type.' }
  }
  const todayIso = getTodayIsoDate()
  if (startDate < todayIso && params.leaveType !== 'sick') {
    return { success: false, error: 'Cannot book leave in the past.' }
  }

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return { success: false, error: 'Not authenticated' }

  // Get user profile + department
  const { data: profile } = await supabase
    .from('user_profiles')
    .select('full_name, email, department_id, departments!user_profiles_department_id_fkey(name)')
    .eq('id', user.id)
    .maybeSingle()

  if (!profile) return { success: false, error: 'Profile not found' }

  // Calculate days — excludes bank holidays + days not in employee's contracted schedule
  const daysCount = await calcWorkingDays(
    startDate,
    endDate,
    params.dayType as 'full' | 'half_am' | 'half_pm',
    user.id
  )

  if (!Number.isFinite(daysCount) || daysCount <= 0) {
    return { success: false, error: 'Selected dates contain 0 working days.' }
  }

  const currentYear = extractLeaveYear(startDate) ?? new Date().getFullYear()

  // ── Sick leave: auto-approve, no approver required ───────────
  if (params.leaveType === 'sick') {
    const sickSnapshot = await getUserLeaveBalanceSnapshot(user.id, 'sick', currentYear)

    if (sickSnapshot.balance) {
      if (daysCount > sickSnapshot.rawRemaining) {
        return {
          success: false,
          error: `Insufficient sick leave balance. You have ${sickSnapshot.remaining.toFixed(1)} day(s) remaining but requested ${daysCount}.`,
        }
      }
    }

    const { data: request, error: insertError } = await supabase
      .from('leave_requests')
      .insert({
        user_id: user.id,
        leave_type: 'sick' as any,
        start_date: startDate,
        end_date: endDate,
        day_type: params.dayType as any,
        days_count: daysCount,
        reason: params.reason,
        status: 'approved',
        approver_id: null,
      })
      .select()
      .single()

    if (insertError) return { success: false, error: insertError.message }

    if (sickSnapshot.balance) {
      const { error: balErr } = await supabaseAdmin
        .from('leave_balances')
        .update({ used: roundDays(sickSnapshot.balance.used + daysCount) })
        .eq('user_id', user.id)
        .eq('leave_type', 'sick' as any)
        .eq('year', currentYear)
      if (balErr) {
        await supabaseAdmin.from('leave_requests').delete().eq('id', request.id)
        return { success: false, error: `Failed to update sick leave balance: ${balErr.message}` }
      }
    }

    await writeAuditLog({
      actorId: user.id,
      actorEmail: user.email ?? '',
      action: 'leave_submitted',
      entityTable: 'leave_requests',
      entityId: request.id,
      afterData: {
        leave_type: 'sick',
        start_date: startDate,
        end_date: endDate,
        days_count: daysCount,
        auto_approved: true,
      },
    })

    revalidatePath('/')
    revalidatePath('/leave')
    revalidatePath('/admin/leave')
    return { success: true }
  }

  // ── All other leave types: require approver ──────────────────

  // Get primary approver (flat lookup via supabaseAdmin — never depends on PostgREST FK join name)
  const { data: approverRows } = await supabaseAdmin
    .from('user_approvers')
    .select('approver_id, priority')
    .eq('user_id', user.id)
    .order('priority', { ascending: true })
    .limit(1)

  const approverRow = approverRows?.[0]
  if (!approverRow?.approver_id) {
    return {
      success: false,
      error:
        'No reporting manager is assigned to your profile yet. Please contact HR Admin or your Department Manager to configure your reporting line before submitting a leave request.',
    }
  }

  // Anti-self-approval guard
  if (approverRow.approver_id === user.id) {
    return {
      success: false,
      error:
        'You cannot be your own leave approver. Please contact HR Admin to update your reporting manager.',
    }
  }

  const { data: approverProfile } = await supabaseAdmin
    .from('user_profiles')
    .select('full_name, email, is_active')
    .eq('id', approverRow.approver_id)
    .maybeSingle()

  if (!approverProfile || approverProfile.is_active === false) {
    return {
      success: false,
      error:
        'Your designated reporting manager is no longer active. Please contact HR Admin to update your reporting line.',
    }
  }

  // Live SB1 safe balance snapshot (dynamic pending from leave_requests + carry config from auth.users.user_metadata)
  const snapshot = await getUserLeaveBalanceSnapshot(user.id, params.leaveType, currentYear)

  // Validate: enough balance remaining?
  const paidTypes = ['annual']
  if (paidTypes.includes(params.leaveType) && snapshot.balance) {
    if (daysCount > snapshot.rawRemaining) {
      return {
        success: false,
        error: `Insufficient leave balance. You have ${snapshot.remaining.toFixed(1)} day(s) remaining but requested ${daysCount}.`,
      }
    }
  }

  // Insert leave request (pending days are dynamically summed from leave_requests with status='pending')
  const { data: request, error: insertError } = await supabase
    .from('leave_requests')
    .insert({
      user_id: user.id,
      leave_type: params.leaveType as any,
      start_date: startDate,
      end_date: endDate,
      day_type: params.dayType as any,
      days_count: daysCount,
      reason: params.reason,
      status: 'pending',
      approver_id: approverRow.approver_id,
    })
    .select()
    .single()

  if (insertError) return { success: false, error: insertError.message }

  // Audit log
  await writeAuditLog({
    actorId: user.id,
    actorEmail: user.email ?? '',
    action: 'leave_submitted',
    entityTable: 'leave_requests',
    entityId: request.id,
    afterData: {
      leave_type: params.leaveType,
      start_date: startDate,
      end_date: endDate,
      days_count: daysCount,
    },
  })

  // Send email (non-blocking, respects admin toggle)
  if (profile.email) {
    const remainingAfter = snapshot.balance
      ? Math.max(0, roundDays(snapshot.rawRemaining - daysCount))
      : 0
    const flags = await getEmailFlags()

    if (flags.email_leave_submitted) {
      await sendLeaveSubmittedEmail({
        employeeEmail: profile.email,
        employeeName: profile.full_name ?? profile.email,
        leaveType: params.leaveType,
        startDate,
        endDate,
        daysCount,
        reason: params.reason,
        approverName: approverProfile?.full_name ?? 'Your Manager',
        approverEmail: approverProfile?.email ?? '',
        leaveBalanceRemaining: remainingAfter,
      }).catch(console.error)
    }
  }

  revalidatePath('/')
  revalidatePath('/leave')
  revalidatePath('/admin/leave')
  revalidatePath('/manager/approvals')
  return { success: true }
}

// ── Log sick leave on behalf (Reception / HR / Admin / Director / Founder) ──
export async function logSickLeaveOnBehalf(params: {
  userId: string
  startDate: string
  endDate: string
  dayType: string
  reason: string
}): Promise<{ success: boolean; error?: string }> {
  const ctx = await getServerAccessContext()
  if (!ctx) return { success: false, error: 'Not authenticated' }

  if (!canLogSickLeaveOnBehalf(ctx.access.accessLevel)) {
    return { success: false, error: 'Not authorised to log sick leave on behalf of staff' }
  }

  if (!params.userId) return { success: false, error: 'Employee is required.' }
  const startDate = String(params.startDate ?? '').trim()
  const endDate = String(params.endDate ?? '').trim()
  if (!isValidIsoDate(startDate) || !isValidIsoDate(endDate)) {
    return { success: false, error: 'Invalid start or end date.' }
  }
  if (endDate < startDate) {
    return { success: false, error: 'End date cannot be before start date.' }
  }
  if (!ALLOWED_DAY_TYPES.has(params.dayType)) {
    return { success: false, error: 'Invalid day type.' }
  }

  const daysCount = await calcWorkingDays(
    startDate,
    endDate,
    params.dayType as 'full' | 'half_am' | 'half_pm',
    params.userId
  )
  if (!Number.isFinite(daysCount) || daysCount <= 0) {
    return { success: false, error: 'Selected dates contain 0 working days.' }
  }

  const currentYear = extractLeaveYear(startDate) ?? new Date().getFullYear()
  const sickSnapshot = await getUserLeaveBalanceSnapshot(params.userId, 'sick', currentYear)

  if (sickSnapshot.balance) {
    if (daysCount > sickSnapshot.rawRemaining) {
      return {
        success: false,
        error: `Insufficient sick leave balance. ${sickSnapshot.remaining.toFixed(1)} day(s) remaining, requested ${daysCount}.`,
      }
    }
  }

  const { data: request, error: insertError } = await (supabaseAdmin as any)
    .from('leave_requests')
    .insert({
      user_id: params.userId,
      leave_type: 'sick',
      start_date: startDate,
      end_date: endDate,
      day_type: params.dayType,
      days_count: daysCount,
      reason: params.reason,
      status: 'approved',
      approver_id: null,
    })
    .select()
    .single()

  if (insertError) return { success: false, error: insertError.message }

  if (sickSnapshot.balance) {
    const { error: balErr } = await supabaseAdmin
      .from('leave_balances')
      .update({ used: roundDays(sickSnapshot.balance.used + daysCount) })
      .eq('user_id', params.userId)
      .eq('leave_type', 'sick' as any)
      .eq('year', currentYear)
    if (balErr) {
      await supabaseAdmin.from('leave_requests').delete().eq('id', request.id)
      return { success: false, error: `Failed to update sick leave balance: ${balErr.message}` }
    }
  }

  await writeAuditLog({
    actorId: ctx.userId,
    actorEmail: ctx.email,
    action: 'leave_submitted',
    entityTable: 'leave_requests',
    entityId: request.id,
    afterData: {
      leave_type: 'sick',
      target_user_id: params.userId,
      start_date: startDate,
      end_date: endDate,
      days_count: daysCount,
      logged_on_behalf: true,
      actor_level: ctx.access.accessLevel,
    },
  })

  revalidatePath('/')
  revalidatePath('/leave')
  revalidatePath('/admin/leave')
  revalidatePath('/reception')
  return { success: true }
}

export async function withdrawLeave(requestId: string): Promise<{ success: boolean; error?: string }> {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return { success: false, error: 'Not authenticated' }

  // Verify ownership and get request details
  const { data: request } = await supabase
    .from('leave_requests')
    .select('*, user:user_profiles!leave_requests_user_id_fkey(full_name, email)')
    .eq('id', requestId)
    .eq('user_id', user.id)
    .maybeSingle()

  if (!request) {
    return { success: false, error: 'Leave request not found or not authorized.' }
  }

  if (request.status !== 'pending' && request.status !== 'approved') {
    return { success: false, error: 'Only pending or approved requests can be withdrawn.' }
  }

  const previousStatus = request.status

  // Mark as withdrawn atomically (prevent double-refund on concurrent clicks)
  const { data: updatedReq, error: updateError } = await supabaseAdmin
    .from('leave_requests')
    .update({ status: 'withdrawn' })
    .eq('id', requestId)
    .eq('user_id', user.id)
    .eq('status', previousStatus)
    .select('id')
    .maybeSingle()

  if (updateError) {
    return { success: false, error: updateError.message }
  }
  if (!updatedReq) {
    const { data: latest } = await supabaseAdmin
      .from('leave_requests')
      .select('status')
      .eq('id', requestId)
      .maybeSingle()
    if (latest?.status === 'withdrawn') return { success: true }
    return {
      success: false,
      error: `This leave request was already updated (current status: "${latest?.status ?? 'unknown'}"). Please refresh.`,
    }
  }

  // Reverse `used` balance ONLY if the request was previously approved.
  // Pending requests have no `leave_balances.pending` column — flipping status
  // to 'withdrawn' automatically removes them from dynamic pending totals.
  if (previousStatus === 'approved') {
    const currentYear = extractLeaveYear(request.start_date) ?? new Date().getFullYear()
    const { data: balance } = await supabaseAdmin
      .from('leave_balances')
      .select('used')
      .eq('user_id', user.id)
      .eq('leave_type', request.leave_type)
      .eq('year', currentYear)
      .maybeSingle()

    if (balance) {
      const refundedUsed = Math.max(0, roundDays(Number(balance.used) - Number(request.days_count)))
      const { error: balErr } = await supabaseAdmin
        .from('leave_balances')
        .update({ used: refundedUsed })
        .eq('user_id', user.id)
        .eq('leave_type', request.leave_type)
        .eq('year', currentYear)
      if (balErr) {
        // Compensate: restore previous status if balance refund failed
        await supabaseAdmin
          .from('leave_requests')
          .update({ status: previousStatus })
          .eq('id', requestId)
          .eq('status', 'withdrawn')
        return { success: false, error: `Failed to restore leave balance: ${balErr.message}` }
      }
    }
  }

  // Fetch approver details for notification
  let approverName: string | undefined
  let approverEmail: string | undefined
  if (request.approver_id) {
    const { data: approver } = await supabaseAdmin
      .from('user_profiles')
      .select('full_name, email')
      .eq('id', request.approver_id)
      .maybeSingle()
    approverName = approver?.full_name ?? undefined
    approverEmail = approver?.email ?? undefined
  }

  // Send withdrawal notification to approver + accounts (respects admin email flag)
  const flags = await getEmailFlags()
  if (flags.email_leave_withdrawn) {
    const employeeProfile = (request as any).user as { full_name?: string; email?: string } | null
    sendLeaveWithdrawnEmail({
      employeeName: employeeProfile?.full_name ?? 'A team member',
      employeeEmail: employeeProfile?.email ?? '',
      leaveType: request.leave_type,
      startDate: request.start_date,
      endDate: request.end_date,
      daysCount: Number(request.days_count),
      approverName,
      approverEmail,
      accountsEmail: process.env.ACCOUNTS_NOTIFY_EMAIL ?? 'accounts@yourcompany.com',
    }).catch(() => {})
  }

  await writeAuditLog({
    actorId: user.id,
    actorEmail: user.email ?? '',
    action: 'user_updated',
    entityTable: 'leave_requests',
    entityId: requestId,
    afterData: { status: 'withdrawn', previous_status: previousStatus } as any,
  })

  revalidatePath('/')
  revalidatePath('/leave')
  revalidatePath('/admin/leave')
  revalidatePath('/manager/approvals')
  return { success: true }
}
