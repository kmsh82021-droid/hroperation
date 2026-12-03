import { NextResponse, type NextRequest } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { getSupabase2Admin } from '@/lib/supabase/admin2'

export const dynamic = 'force-dynamic'

async function getCallerContext() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return null

  const [{ data: profile }, { data: roleRows }, approverRowsRes] = await Promise.all([
    supabaseAdmin
      .from('user_profiles')
      .select('id, email, full_name, display_name')
      .eq('id', user.id)
      .maybeSingle(),
    supabaseAdmin.from('user_roles').select('role').eq('user_id', user.id),
    supabaseAdmin.from('user_approvers').select('user_id').eq('approver_id', user.id),
  ])

  const roles = (roleRows ?? []).map((r: { role: string }) => String(r.role).toLowerCase())
  const isAdmin = roles.includes('admin') || roles.includes('director')
  const directReportIds = new Set(
    (!approverRowsRes.error && approverRowsRes.data ? approverRowsRes.data : []).map(
      (r: { user_id: string }) => r.user_id
    )
  )
  const canApprove = isAdmin || directReportIds.size > 0 || roles.includes('manager')

  return {
    userId: user.id,
    email: profile?.email || user.email || '',
    name: profile?.display_name || profile?.full_name || user.email?.split('@')[0] || 'User',
    isAdmin,
    directReportIds,
    canApprove,
  }
}

export async function GET() {
  const ctx = await getCallerContext()
  if (!ctx) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const sb2 = getSupabase2Admin()
  if (!sb2) {
    return NextResponse.json({ error: 'Supabase 2 is not configured.' }, { status: 500 })
  }

  const { data: myRequests, error: myErr } = await sb2
    .from('profile_change_requests')
    .select('*')
    .eq('user_id', ctx.userId)
    .order('created_at', { ascending: false })
    .limit(20)

  if (myErr) {
    const missingTable =
      myErr.code === 'PGRST205' ||
      myErr.code === '42P01' ||
      String(myErr.message || '').includes('schema cache')
    if (missingTable) {
      return NextResponse.json({
        missingTable: true,
        myRequests: [],
        pendingApprovals: [],
        canApprove: ctx.canApprove,
      })
    }
    return NextResponse.json({ error: myErr.message }, { status: 500 })
  }

  let pendingApprovals: any[] = []
  if (ctx.canApprove) {
    const { data: allPending } = await sb2
      .from('profile_change_requests')
      .select('*')
      .eq('status', 'pending')
      .order('created_at', { ascending: false })
      .limit(100)

    pendingApprovals = (allPending ?? []).filter((req: any) => {
      if (ctx.isAdmin) return true
      return req.manager_id === ctx.userId || ctx.directReportIds.has(req.user_id)
    })
  }

  return NextResponse.json({
    missingTable: false,
    myRequests: myRequests ?? [],
    pendingApprovals,
    canApprove: ctx.canApprove,
  })
}

export async function POST(request: NextRequest) {
  const ctx = await getCallerContext()
  if (!ctx) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const sb2 = getSupabase2Admin()
  if (!sb2) {
    return NextResponse.json({ error: 'Supabase 2 is not configured.' }, { status: 500 })
  }

  const body = (await request.json()) as {
    new_phone?: string
    new_work_address?: string
    new_work_lat?: number | null
    new_work_lng?: number | null
    reason?: string
  }

  const newPhone = (body.new_phone || '').trim() || null
  const newAddress = (body.new_work_address || '').trim() || null
  const reason = (body.reason || '').trim()

  if (!newPhone && !newAddress) {
    return NextResponse.json(
      { error: 'Enter a new phone number, a new work address, or both.' },
      { status: 400 }
    )
  }
  if (!reason || reason.length < 4) {
    return NextResponse.json(
      { error: 'Please provide a brief reason for this update request.' },
      { status: 400 }
    )
  }
  if (newPhone && newPhone.length < 7) {
    return NextResponse.json({ error: 'Please enter a valid phone number.' }, { status: 400 })
  }
  if (newAddress) {
    const lat = Number(body.new_work_lat)
    const lng = Number(body.new_work_lng)
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      return NextResponse.json(
        { error: 'Please capture your new Work Location GPS pin on the map before submitting.' },
        { status: 400 }
      )
    }
  }

  // Fetch current onboarding record & direct reporting manager
  const [{ data: currentOnboarding }, managerRes] = await Promise.all([
    sb2
      .from('employee_onboarding_profiles')
      .select('phone, work_address')
      .eq('user_id', ctx.userId)
      .maybeSingle(),
    supabaseAdmin
      .from('user_approvers')
      .select('approver_id')
      .eq('user_id', ctx.userId)
      .order('priority', { ascending: true })
      .limit(1),
  ])

  const managerId =
    !managerRes.error && managerRes.data?.[0]?.approver_id
      ? managerRes.data[0].approver_id
      : null

  const { data: inserted, error: insErr } = await sb2
    .from('profile_change_requests')
    .insert({
      user_id: ctx.userId,
      employee_name: ctx.name,
      employee_email: ctx.email,
      manager_id: managerId,
      current_phone: currentOnboarding?.phone || null,
      current_address: currentOnboarding?.work_address || null,
      new_phone: newPhone,
      new_work_address: newAddress,
      new_work_lat: newAddress ? Number(body.new_work_lat) : null,
      new_work_lng: newAddress ? Number(body.new_work_lng) : null,
      reason,
      status: 'pending',
    })
    .select('*')
    .single()

  if (insErr) {
    return NextResponse.json({ error: insErr.message }, { status: 500 })
  }

  return NextResponse.json({ success: true, request: inserted })
}

export async function PATCH(request: NextRequest) {
  const ctx = await getCallerContext()
  if (!ctx) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const sb2 = getSupabase2Admin()
  if (!sb2) {
    return NextResponse.json({ error: 'Supabase 2 is not configured.' }, { status: 500 })
  }

  const body = (await request.json()) as {
    id?: string
    action?: 'approve' | 'reject'
    review_note?: string
  }

  if (!body.id || !body.action) {
    return NextResponse.json({ error: 'id and action are required.' }, { status: 400 })
  }

  const { data: reqRow, error: fetchErr } = await sb2
    .from('profile_change_requests')
    .select('*')
    .eq('id', body.id)
    .maybeSingle()

  if (fetchErr || !reqRow) {
    return NextResponse.json({ error: 'Change request not found.' }, { status: 404 })
  }

  if (reqRow.status !== 'pending') {
    return NextResponse.json({ error: 'This request has already been reviewed.' }, { status: 400 })
  }

  const isAuthorizedManager =
    ctx.isAdmin ||
    reqRow.manager_id === ctx.userId ||
    ctx.directReportIds.has(reqRow.user_id)

  if (!isAuthorizedManager) {
    return NextResponse.json(
      { error: 'Only the assigned Manager or Founder/Admin can review this request.' },
      { status: 403 }
    )
  }

  const now = new Date().toISOString()

  if (body.action === 'approve') {
    // 1. Immediately update employee_onboarding_profiles in Supabase 2
    const profilePatch: Record<string, unknown> = { updated_at: now }
    if (reqRow.new_phone) profilePatch.phone = reqRow.new_phone
    if (reqRow.new_work_address) {
      profilePatch.work_address = reqRow.new_work_address
      if (reqRow.new_work_lat != null && reqRow.new_work_lng != null) {
        profilePatch.work_lat = Number(reqRow.new_work_lat)
        profilePatch.work_lng = Number(reqRow.new_work_lng)
      }
    }

    const { error: updErr } = await sb2
      .from('employee_onboarding_profiles')
      .update(profilePatch)
      .eq('user_id', reqRow.user_id)

    if (updErr) {
      return NextResponse.json({ error: updErr.message }, { status: 500 })
    }

    // 2. Sync phone number into Supabase 1 user_profiles as well
    if (reqRow.new_phone) {
      await supabaseAdmin
        .from('user_profiles')
        .update({ phone: reqRow.new_phone })
        .eq('id', reqRow.user_id)
    }

    // 3. Mark request approved
    await sb2
      .from('profile_change_requests')
      .update({
        status: 'approved',
        reviewed_by: ctx.userId,
        reviewed_by_name: ctx.name,
        review_note: body.review_note?.trim() || null,
        reviewed_at: now,
      })
      .eq('id', body.id)

    return NextResponse.json({ success: true, status: 'approved' })
  }

  // Reject
  await sb2
    .from('profile_change_requests')
    .update({
      status: 'rejected',
      reviewed_by: ctx.userId,
      reviewed_by_name: ctx.name,
      review_note: body.review_note?.trim() || 'Rejected by manager',
      reviewed_at: now,
    })
    .eq('id', body.id)

  return NextResponse.json({ success: true, status: 'rejected' })
}
