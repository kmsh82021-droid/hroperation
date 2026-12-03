import { NextResponse, type NextRequest } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/supabase/admin'

export const dynamic = 'force-dynamic'

const VALID_TYPES = new Set(['personal', 'annual', 'sick', 'unpaid'])

export async function POST(request: NextRequest) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const body = (await request.json()) as {
    leave_type?: string
    start_date?: string
    end_date?: string
    day_type?: 'full' | 'half_am' | 'half_pm'
    reason?: string
  }

  const leaveType = String(body.leave_type || 'personal').toLowerCase()
  const startDate = String(body.start_date || '').trim()
  const endDate = String(body.end_date || startDate).trim()
  const dayType = body.day_type || 'full'
  const reason = String(body.reason || '').trim()

  if (!VALID_TYPES.has(leaveType)) {
    return NextResponse.json({ error: 'Invalid leave type.' }, { status: 400 })
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
    return NextResponse.json({ error: 'Please select valid leave dates on the calendar.' }, { status: 400 })
  }
  if (endDate < startDate) {
    return NextResponse.json({ error: 'End date cannot be before start date.' }, { status: 400 })
  }
  if (!reason || reason.length < 3) {
    return NextResponse.json({ error: 'Please enter a brief reason for your leave.' }, { status: 400 })
  }

  // Calculate days count
  const startMs = Date.parse(`${startDate}T00:00:00Z`)
  const endMs = Date.parse(`${endDate}T00:00:00Z`)
  const rawDays = Math.round((endMs - startMs) / 86_400_000) + 1
  const daysCount = rawDays === 1 && dayType !== 'full' ? 0.5 : rawDays

  // Find employee's Direct Reporting Manager (priority 1)
  const { data: approverRows } = await supabaseAdmin
    .from('user_approvers')
    .select('approver_id')
    .eq('user_id', user.id)
    .order('priority', { ascending: true })
    .limit(1)
  const approverId = approverRows?.[0]?.approver_id ?? null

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

  return NextResponse.json({ success: true, request: inserted })
}
