import { NextResponse, type NextRequest } from 'next/server'
import { revalidatePath } from 'next/cache'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { getSupabase2Admin } from '@/lib/supabase/admin2'
import { writeAuditLog } from '@/lib/audit'
import {
  canManageItTickets,
  canManageOrg,
  canUpdateApplicantStage,
  isFounderEmail,
} from '@/lib/rbac'
import { getServerAccessContext } from '@/lib/rbac-server'
import {
  DEFAULT_ASSET_LIABILITY_TERMS,
  getEmployeeItAssetsFromD1,
  getOnboardingAddressApprovalFromD1,
  listAllEmployeeItAssetsFromD1,
  listOnboardingAddressApprovalsFromD1,
  reviewOnboardingAddressInD1,
  upsertEmployeeItAssetsInD1,
} from '@/lib/it-assets-d1'

export const dynamic = 'force-dynamic'

export async function GET() {
  const caller = await getServerAccessContext()
  if (!caller) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const canManageAssets =
    canManageOrg(caller.access.accessLevel) ||
    canUpdateApplicantStage(caller.access.accessLevel) ||
    canManageItTickets(caller.access.accessLevel) ||
    isFounderEmail(caller.email)

  const [{ data: approverRows }, myAssets, myAddressApproval, allAssetsMap, allAddressMap, profilesRes] =
    await Promise.all([
      supabaseAdmin.from('user_approvers').select('user_id').eq('approver_id', caller.userId),
      getEmployeeItAssetsFromD1(caller.userId).catch(() => null),
      getOnboardingAddressApprovalFromD1(caller.userId).catch(() => null),
      canManageAssets ? listAllEmployeeItAssetsFromD1().catch(() => new Map()) : Promise.resolve(new Map()),
      listOnboardingAddressApprovalsFromD1().catch(() => new Map()),
      supabaseAdmin
        .from('user_profiles')
        .select('id, full_name, display_name, email, is_active')
        .eq('is_active', true)
        .order('full_name'),
    ])

  const directReportIds = new Set(
    ((approverRows ?? []) as Array<{ user_id: string }>).map((r) => r.user_id)
  )
  const activeProfiles = (profilesRes.data ?? []) as Array<{
    id: string
    full_name: string
    display_name: string | null
    email: string
    is_active: boolean
  }>
  const profileById = new Map(activeProfiles.map((p) => [p.id, p]))

  const pendingAddressApprovals = Array.from(allAddressMap.values())
    .filter((a) => {
      if (a.status !== 'pending') return false
      if (canManageOrg(caller.access.accessLevel) || isFounderEmail(caller.email)) return true
      return a.manager_id === caller.userId || directReportIds.has(a.user_id)
    })
    .map((a) => {
      const p = profileById.get(a.user_id)
      return {
        ...a,
        employee_name: p ? p.display_name || p.full_name || p.email : a.user_id,
        employee_email: p?.email || '',
      }
    })

  const staffAssets = canManageAssets
    ? activeProfiles
        .filter((p) => !isFounderEmail(p.email))
        .map((p) => {
          const rec = allAssetsMap.get(p.id)
          return {
            user_id: p.id,
            name: p.display_name || p.full_name || p.email,
            email: p.email,
            asset_count_declared: rec?.asset_count_declared ?? 0,
            assets: rec?.assets ?? [],
            liability_terms: rec?.liability_terms ?? DEFAULT_ASSET_LIABILITY_TERMS,
            acknowledged_by_employee: rec?.acknowledged_by_employee ?? false,
            acknowledged_at: rec?.acknowledged_at ?? null,
            updated_by_name: rec?.updated_by_name ?? null,
          }
        })
    : []

  return NextResponse.json({
    canManageAssets,
    myAssets: myAssets ?? {
      user_id: caller.userId,
      asset_count_declared: 0,
      assets: [],
      liability_terms: DEFAULT_ASSET_LIABILITY_TERMS,
      acknowledged_by_employee: false,
      acknowledged_at: null,
      updated_by_user_id: null,
      updated_by_name: null,
      updated_at: null,
    },
    myAddressApproval,
    pendingAddressApprovals,
    staffAssets,
  })
}

export async function POST(request: NextRequest) {
  const caller = await getServerAccessContext()
  if (!caller) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const body = (await request.json().catch(() => ({}))) as {
    action?: 'save_assets' | 'review_address'
    targetUserId?: string
    assets?: Array<{
      id?: string
      title: string
      description: string
      cost_inr: number
      issued_date: string
      returned?: boolean
    }>
    liabilityTerms?: string
    decision?: 'approved' | 'rejected'
    rejectionReason?: string
  }

  const targetUserId = String(body.targetUserId || '').trim()
  if (!targetUserId) {
    return NextResponse.json({ error: 'targetUserId is required.' }, { status: 400 })
  }

  // ── 1. IT / HR Save Employee Issued Assets (0 or list) ──
  if (body.action === 'save_assets') {
    const canManageAssets =
      canManageOrg(caller.access.accessLevel) ||
      canUpdateApplicantStage(caller.access.accessLevel) ||
      canManageItTickets(caller.access.accessLevel) ||
      isFounderEmail(caller.email)

    if (!canManageAssets) {
      return NextResponse.json(
        { error: 'Only IT Department, HR, or Founder can assign or edit company assets.' },
        { status: 403 }
      )
    }

    const saved = await upsertEmployeeItAssetsInD1({
      userId: targetUserId,
      assets: Array.isArray(body.assets) ? body.assets : [],
      liabilityTerms: body.liabilityTerms,
      actorId: caller.userId,
      actorName: caller.displayName,
      resetAcknowledgement: false,
    })

    await writeAuditLog({
      actorId: caller.userId,
      actorEmail: caller.email,
      action: 'user_updated',
      entityTable: 'employee_it_assets',
      entityId: targetUserId,
      afterData: {
        asset_count: saved.asset_count_declared,
        total_cost_inr: saved.assets.reduce((s, a) => s + (Number(a.cost_inr) || 0), 0),
      },
    }).catch(() => {})

    try {
      revalidatePath('/onboarding')
    } catch {
      // Non-fatal
    }

    return NextResponse.json({ success: true, record: saved })
  }

  // ── 2. Manager / HR Approve or Reject Onboarding Work Address ──
  if (body.action === 'review_address') {
    if (body.decision !== 'approved' && body.decision !== 'rejected') {
      return NextResponse.json(
        { error: 'decision must be "approved" or "rejected".' },
        { status: 400 }
      )
    }

    const isPrivileged = canManageOrg(caller.access.accessLevel) || isFounderEmail(caller.email)
    const { data: approverRow } = await supabaseAdmin
      .from('user_approvers')
      .select('user_id')
      .eq('user_id', targetUserId)
      .eq('approver_id', caller.userId)
      .maybeSingle()

    if (!isPrivileged && !approverRow) {
      return NextResponse.json(
        { error: 'Only the employee’s Direct Reporting Manager or HR/Founder can approve their work address.' },
        { status: 403 }
      )
    }

    await reviewOnboardingAddressInD1({
      userId: targetUserId,
      decision: body.decision,
      reviewerId: caller.userId,
      reviewerName: caller.displayName,
      rejectionReason: body.rejectionReason ?? null,
    })

    // If rejected, unlock employee's onboarding profile so they can re-submit a corrected address
    if (body.decision === 'rejected') {
      const sb2 = getSupabase2Admin()
      if (sb2) {
        await sb2
          .from('employee_onboarding_profiles')
          .update({ is_locked: false, updated_at: new Date().toISOString() })
          .eq('user_id', targetUserId)
      }
    }

    await writeAuditLog({
      actorId: caller.userId,
      actorEmail: caller.email,
      action: 'user_updated',
      entityTable: 'onboarding_address_approvals',
      entityId: targetUserId,
      afterData: {
        decision: body.decision,
        rejection_reason: body.rejectionReason ?? null,
      },
    }).catch(() => {})

    try {
      revalidatePath('/onboarding')
      revalidatePath('/attendance')
    } catch {
      // Non-fatal
    }

    return NextResponse.json({ success: true, decision: body.decision })
  }

  return NextResponse.json({ error: 'Unsupported action.' }, { status: 400 })
}
