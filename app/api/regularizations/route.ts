import { NextResponse, type NextRequest } from 'next/server'
import { getServerAccessContext } from '@/lib/rbac-server'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { listOffersFromD1 } from '@/lib/offers-d1'
import {
  countMonthlyRegularizations,
  createRegularizationRequest,
  getRegularizationById,
  listRegularizationRequests,
  updateRegularizationStatus,
  type RegularizationType,
} from '@/lib/regularization-mongo'
import { sendEmail } from '@/lib/email'
import { escapeHtml } from '@/lib/security-utils'
import { upsertMonthlyAttendanceDay } from '@/lib/attendance-monthly-mongo'
import { getMongoDb } from '@/lib/mongodb'
import { canSelfRegularizeAttendance } from '@/lib/rbac'

export const dynamic = 'force-dynamic'

const HR_ADMIN_LEVELS = new Set(['founder', 'admin', 'director', 'hr_admin'])
const QUOTA_EXEMPT_LEVELS = new Set(['founder', 'admin', 'director', 'hr_admin'])

async function getUserHierarchyLevel(userId: string): Promise<number | null> {
  try {
    const db = await getMongoDb()
    const node = await db
      .collection<{ user_id: string; hierarchy_level?: number }>('hr_org_hierarchy_nodes')
      .findOne({ user_id: userId }, { projection: { _id: 0, hierarchy_level: 1 } })
    return typeof node?.hierarchy_level === 'number' ? node.hierarchy_level : null
  } catch {
    return null
  }
}

async function creditRegularizedAttendance(params: {
  userId: string
  targetDate: string
  type: RegularizationType
  approvedByName: string
}): Promise<void> {
  const hours = params.type === 'half_day' ? 4.5 : 9
  const clockInIso = `${params.targetDate}T03:30:00.000Z` // 9:00 AM IST
  const clockOutIso =
    params.type === 'half_day'
      ? `${params.targetDate}T08:00:00.000Z` // 1:30 PM IST
      : `${params.targetDate}T12:30:00.000Z` // 6:00 PM IST
  await upsertMonthlyAttendanceDay({
    user_id: params.userId,
    work_date: params.targetDate,
    clock_in: clockInIso,
    clock_out: clockOutIso,
    total_hours: hours,
    status: params.type === 'half_day' ? 'half_day' : 'present',
    notes: `Regularized (${params.type === 'half_day' ? 'Half Day' : 'Full Day'}) — Approved by ${params.approvedByName}`,
  })
}

async function getEmployeeMonthlyRegularizationQuota(email: string): Promise<number> {
  try {
    const offers = await listOffersFromD1()
    const clean = email.trim().toLowerCase()
    const match = offers.find(
      (o) =>
        o.candidate_email?.toLowerCase() === clean ||
        o.official_email?.toLowerCase() === clean
    )
    if (match && match.monthly_regularizations != null) {
      return Math.max(0, Number(match.monthly_regularizations))
    }
  } catch {
    // fallback default
  }
  return 2
}

export async function GET(request: NextRequest) {
  const caller = await getServerAccessContext()
  if (!caller) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const monthKey = new URL(request.url).searchParams.get('month')?.trim() || undefined
  const isHrAdmin = HR_ADMIN_LEVELS.has(caller.access.accessLevel)
  const hierarchyLevel = await getUserHierarchyLevel(caller.userId)
  const canSelfRegularize = canSelfRegularizeAttendance({
    accessLevel: caller.access.accessLevel,
    hierarchyLevel,
  })
  const isQuotaExempt = canSelfRegularize && QUOTA_EXEMPT_LEVELS.has(caller.access.accessLevel)

  const [requests, quota] = await Promise.all([
    listRegularizationRequests({
      all: isHrAdmin,
      userId: caller.userId,
      managerId: caller.userId,
      monthKey,
    }),
    getEmployeeMonthlyRegularizationQuota(caller.email),
  ])

  const currentMonth = monthKey || new Date().toISOString().slice(0, 7)
  const usedThisMonth = await countMonthlyRegularizations(caller.userId, currentMonth)

  return NextResponse.json({
    requests,
    quota,
    usedThisMonth,
    remainingThisMonth: isQuotaExempt ? 999 : Math.max(0, quota - usedThisMonth),
    canReviewAll: isHrAdmin,
    canSelfRegularize,
    isQuotaExempt,
  })
}

export async function POST(request: NextRequest) {
  const caller = await getServerAccessContext()
  if (!caller) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = (await request.json().catch(() => ({}))) as {
    target_date?: string
    type?: RegularizationType
    reason?: string
  }

  const targetDate = String(body.target_date || '').trim()
  const type: RegularizationType = body.type === 'half_day' ? 'half_day' : 'full_day'
  const reason = String(body.reason || '').trim()

  if (!/^\d{4}-\d{2}-\d{2}$/.test(targetDate)) {
    return NextResponse.json({ error: 'target_date must be YYYY-MM-DD.' }, { status: 400 })
  }
  if (reason.length < 10) {
    return NextResponse.json(
      { error: 'Please provide a clear reason (at least 10 characters) for attendance regularization.' },
      { status: 400 }
    )
  }

  const monthKey = targetDate.slice(0, 7)
  const [hierarchyLevel, quota, used] = await Promise.all([
    getUserHierarchyLevel(caller.userId),
    getEmployeeMonthlyRegularizationQuota(caller.email),
    countMonthlyRegularizations(caller.userId, monthKey),
  ])
  const canSelfRegularize = canSelfRegularizeAttendance({
    accessLevel: caller.access.accessLevel,
    hierarchyLevel,
  })
  const isQuotaExempt = canSelfRegularize && QUOTA_EXEMPT_LEVELS.has(caller.access.accessLevel)

  if (!isQuotaExempt && used >= quota) {
    return NextResponse.json(
      {
        error: `Monthly attendance regularization limit reached (${used}/${quota} used for ${monthKey}).`,
      },
      { status: 400 }
    )
  }

  const [{ data: profile }, { data: approverRow }] = await Promise.all([
    supabaseAdmin
      .from('user_profiles')
      .select('id, full_name, email')
      .eq('id', caller.userId)
      .maybeSingle(),
    supabaseAdmin
      .from('user_approvers')
      .select('approver_id')
      .eq('user_id', caller.userId)
      .limit(1)
      .maybeSingle(),
  ])

  const approverName = profile?.full_name || caller.displayName
  const created = await createRegularizationRequest({
    userId: caller.userId,
    employeeName: approverName,
    employeeEmail: profile?.email || caller.email,
    managerId: (approverRow as { approver_id?: string } | null)?.approver_id ?? null,
    targetDate,
    type,
    reason,
    autoApproveBy: canSelfRegularize ? { id: caller.userId, name: approverName } : null,
  })

  if (canSelfRegularize) {
    try {
      await creditRegularizedAttendance({
        userId: caller.userId,
        targetDate,
        type,
        approvedByName: approverName,
      })
    } catch {
      // Non-fatal
    }
  }

  return NextResponse.json({
    success: true,
    autoApproved: canSelfRegularize,
    request: created,
    quota,
    usedThisMonth: used + 1,
    remainingThisMonth: isQuotaExempt ? 999 : Math.max(0, quota - (used + 1)),
  })
}

export async function PATCH(request: NextRequest) {
  const caller = await getServerAccessContext()
  if (!caller) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = (await request.json().catch(() => ({}))) as {
    id?: string
    action?: 'approve' | 'reject' | 'flag_misuse'
    note?: string
  }

  const id = String(body.id || '').trim()
  const action = body.action
  const note = String(body.note || '').trim()

  if (!id || !action || !['approve', 'reject', 'flag_misuse'].includes(action)) {
    return NextResponse.json(
      { error: 'id and action (approve | reject | flag_misuse) are required.' },
      { status: 400 }
    )
  }

  const existing = await getRegularizationById(id)
  if (!existing) {
    return NextResponse.json({ error: 'Regularization request not found.' }, { status: 404 })
  }

  const hierarchyLevel = await getUserHierarchyLevel(caller.userId)
  const canSelfRegularize = canSelfRegularizeAttendance({
    accessLevel: caller.access.accessLevel,
    hierarchyLevel,
  })
  const isSelfRequest = existing.user_id === caller.userId
  if (isSelfRequest && !canSelfRegularize) {
    return NextResponse.json({ error: 'You cannot review your own regularization request.' }, { status: 403 })
  }

  const isHrAdmin = HR_ADMIN_LEVELS.has(caller.access.accessLevel)
  const isDirectManager = existing.manager_id === caller.userId
  if (!isHrAdmin && !isDirectManager && !(isSelfRequest && canSelfRegularize)) {
    return NextResponse.json(
      { error: 'Only the Direct Reporting Manager or HR/Admin can review this request.' },
      { status: 403 }
    )
  }

  if (action === 'flag_misuse' && note.length < 10) {
    return NextResponse.json(
      { error: 'Please enter a brief justification (min 10 chars) when flagging regularization misuse as misconduct.' },
      { status: 400 }
    )
  }

  const nextStatus =
    action === 'approve' ? 'approved' : action === 'reject' ? 'rejected' : 'flagged_misuse'

  let misconductCaseId: string | null = null
  if (action === 'approve') {
    // Credit regularized day in packed MongoDB monthly attendance store
    try {
      await creditRegularizedAttendance({
        userId: existing.user_id,
        targetDate: existing.target_date,
        type: existing.type,
        approvedByName: caller.displayName,
      })
    } catch {
      // Non-fatal
    }
  } else if (action === 'flag_misuse') {
    // Notify employee & record formal misconduct warning email
    misconductCaseId = `MISUSE-${existing.id.slice(0, 8).toUpperCase()}`
    try {
      await sendEmail({
        to: existing.employee_email,
        subject: `Formal Misconduct Notice — Regularization Misuse (${existing.target_date})`,
        html: `
          <div style="font-family:Segoe UI,Arial,sans-serif;max-width:600px;margin:0 auto;color:#111827;line-height:1.6;">
            <div style="background:#991b1b;color:#fff;padding:18px 22px;border-radius:10px 10px 0 0;">
              <h2 style="margin:0;font-size:17px;">Zivic Nexus — Misconduct Warning (Regularization Misuse)</h2>
            </div>
            <div style="border:1px solid #e5e7eb;border-top:none;padding:22px;border-radius:0 0 10px 10px;">
              <p>Dear <strong>${escapeHtml(existing.employee_name)}</strong>,</p>
              <p>Your attendance regularization request for <strong>${escapeHtml(existing.target_date)}</strong> (${escapeHtml(existing.type)}) has been flagged by <strong>${escapeHtml(caller.displayName)}</strong> as <strong>misuse of attendance regularization in place of leave</strong>.</p>
              <p><strong>Reference ID:</strong> ${escapeHtml(misconductCaseId)}<br/><strong>Manager Note:</strong> ${escapeHtml(note)}</p>
              <p>As stated in your Offer Cum Appointment Letter, misusing attendance regularizations as unapproved leave is recorded as formal misconduct, may be reported to National Employment Verification Registries, and may lead to disciplinary termination.</p>
            </div>
          </div>
        `,
      })
    } catch {
      // Non-fatal
    }
  }

  const updated = await updateRegularizationStatus({
    id,
    status: nextStatus,
    reviewerId: caller.userId,
    reviewerName: caller.displayName,
    reviewerNote: note || null,
    misconductCaseId,
  })

  return NextResponse.json({
    success: true,
    request: updated,
    misconductCaseId,
  })
}
