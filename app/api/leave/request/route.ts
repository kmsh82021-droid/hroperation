import { NextResponse, type NextRequest } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { revalidatePath } from 'next/cache'
import { calcWorkingDays } from '@/lib/helpers'
import {
  extractLeaveYear,
  getTodayIsoDate,
  isValidIsoDate,
} from '@/lib/leave-balance'
import { getUserLeaveBalanceSnapshot } from '@/lib/leave-balance-server'

export const dynamic = 'force-dynamic'

const VALID_TYPES = new Set(['personal', 'annual', 'sick', 'unpaid'])
const VALID_DAY_TYPES = new Set(['full', 'half_am', 'half_pm'])

export async function POST(request: NextRequest) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  let body: {
    leave_type?: string
    start_date?: string
    end_date?: string
    day_type?: string
    reason?: string
  }
  try {
    body = (await request.json()) as typeof body
  } catch {
    return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 })
  }

  const leaveType = String(body.leave_type || 'personal').toLowerCase()
  const startDate = String(body.start_date || '').trim()
  const endDate = String(body.end_date || startDate).trim()
  const dayType = String(body.day_type || 'full').trim()
  const reason = String(body.reason || '').trim()

  if (!VALID_TYPES.has(leaveType)) {
    return NextResponse.json({ error: 'Invalid leave type.' }, { status: 400 })
  }
  if (!VALID_DAY_TYPES.has(dayType)) {
    return NextResponse.json({ error: 'Invalid day type.' }, { status: 400 })
  }
  if (!isValidIsoDate(startDate) || !isValidIsoDate(endDate)) {
    return NextResponse.json({ error: 'Please select valid leave dates on the calendar.' }, { status: 400 })
  }
  if (endDate < startDate) {
    return NextResponse.json({ error: 'End date cannot be before start date.' }, { status: 400 })
  }
  if (leaveType !== 'sick' && startDate < getTodayIsoDate()) {
    return NextResponse.json({ error: 'Cannot book leave in the past.' }, { status: 400 })
  }
  if (!reason || reason.length < 3) {
    return NextResponse.json({ error: 'Please enter a brief reason for your leave.' }, { status: 400 })
  }

  // Calculate working days (excludes weekends, bank holidays, and non-contracted days)
  const daysCount = await calcWorkingDays(
    startDate,
    endDate,
    dayType as 'full' | 'half_am' | 'half_pm',
    user.id
  )
  if (!Number.isFinite(daysCount) || daysCount <= 0) {
    return NextResponse.json({ error: 'Selected dates contain 0 working days.' }, { status: 400 })
  }

  // Find employee's Direct Reporting Manager (priority 1, flat lookup) and enforce guards
  const { data: approverRows } = await supabaseAdmin
    .from('user_approvers')
    .select('approver_id, priority')
    .eq('user_id', user.id)
    .order('priority', { ascending: true })
    .limit(1)

  const approverId = approverRows?.[0]?.approver_id ?? null

  if (!approverId) {
    return NextResponse.json(
      {
        error:
          'No reporting manager is assigned to your profile yet. Please contact HR Admin or your Department Manager to configure your reporting line before requesting leave.',
      },
      { status: 400 }
    )
  }

  if (approverId === user.id) {
    return NextResponse.json(
      { error: 'You cannot be your own leave approver. Please contact HR to update your reporting manager.' },
      { status: 400 }
    )
  }

  const { data: approverProfile } = await supabaseAdmin
    .from('user_profiles')
    .select('is_active')
    .eq('id', approverId)
    .maybeSingle()

  if (!approverProfile || approverProfile.is_active === false) {
    return NextResponse.json(
      { error: 'Your designated reporting manager is no longer active. Please contact HR to update your reporting line.' },
      { status: 400 }
    )
  }

  // Validate dynamic leave balance (live SB1 safe — dynamic pending + metadata carry-forward)
  if (leaveType !== 'unpaid') {
    const leaveYear = extractLeaveYear(startDate) ?? new Date().getFullYear()
    const snapshot = await getUserLeaveBalanceSnapshot(user.id, leaveType, leaveYear)
    if (snapshot.balance && daysCount > snapshot.rawRemaining) {
      return NextResponse.json(
        {
          error: `Insufficient ${leaveType} leave balance. You have ${snapshot.remaining.toFixed(1)} day(s) remaining but requested ${daysCount}.`,
        },
        { status: 400 }
      )
    }
  }

  const { data: inserted, error: insErr } = await supabaseAdmin
    .from('leave_requests')
    .insert({
      user_id: user.id,
      leave_type: leaveType as any,
      start_date: startDate,
      end_date: endDate,
      day_type: dayType as any,
      days_count: daysCount,
      reason,
      status: 'pending',
      approver_id: approverId,
    })
    .select('*')
    .single()

  if (insErr) {
    return NextResponse.json({ error: insErr.message }, { status: 500 })
  }

  revalidatePath('/')
  revalidatePath('/leave')
  revalidatePath('/admin/leave')
  revalidatePath('/manager/approvals')
  return NextResponse.json({ success: true, request: inserted })
}
