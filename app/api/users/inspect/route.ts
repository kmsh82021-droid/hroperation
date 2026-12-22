import { NextResponse, type NextRequest } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { getSupabase2Admin } from '@/lib/supabase/admin2'
import {
  getServerAccessContext,
  readD1StaffAccess,
  resolveTargetUserAccess,
} from '@/lib/rbac-server'
import {
  ACCESS_TIER_DEFINITIONS,
  type AccessLevel,
  canInspectRestrictedTabs,
  canManageOrg,
  canResetTargetFaceId,
  canToggleTargetActive,
  canVerifyAndPurgeKyc,
  canViewTargetCompensation,
  canViewTargetKyc,
  getGrantablePermissions,
  getGrantableTiers,
  isPrivilegedDirectoryViewer,
  resolveUserAccess,
} from '@/lib/rbac'
import { getWorkSchedule } from '@/lib/actions/schedule'
import { getEmployeeIdForUserInD1 } from '@/lib/offers-d1'
import { syncLarkDepartmentsToSupabase1 } from '@/lib/lark-sync'

export const dynamic = 'force-dynamic'

function maskKycDocuments(
  docs: Record<string, any> | null | undefined,
  visibility: 'full' | 'status_only' | 'none'
) {
  if (!docs || typeof docs !== 'object' || visibility === 'none') return null
  const out: Record<string, any> = {}
  for (const [docType, val] of Object.entries(docs)) {
    if (!val || typeof val !== 'object') continue
    const verified = Boolean(val.verified)
    const purged = Boolean(val.purged_at)
    const maskedId = typeof val.masked_id === 'string' ? val.masked_id : null
    if (visibility === 'status_only') {
      out[docType] = {
        uploaded: Boolean(val.url || purged || verified),
        verified,
        purged,
        masked_id: docType === 'pan' || docType === 'aadhaar' ? maskedId : null,
        verified_at: val.verified_at ?? null,
        purged_at: val.purged_at ?? null,
        url: null,
        name: verified ? 'Verified' : purged ? 'Purged' : 'Uploaded (Restricted)',
      }
    } else {
      out[docType] = {
        uploaded: Boolean(val.url || purged || verified),
        verified,
        purged,
        masked_id: maskedId,
        verified_by: val.verified_by ?? null,
        verified_at: val.verified_at ?? null,
        purged_at: val.purged_at ?? null,
        url: purged ? null : (val.url ?? null),
        name: val.name ?? docType,
      }
    }
  }
  return out
}

export async function GET(request: NextRequest) {
  const caller = await getServerAccessContext()
  if (!caller) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const url = new URL(request.url)
  const requestedUserId = url.searchParams.get('userId')?.trim() || null
  const requestedEmail = url.searchParams.get('email')?.trim().toLowerCase() || null

  if (!requestedUserId && !requestedEmail) {
    return NextResponse.json({ error: 'Either userId or email is required.' }, { status: 400 })
  }

  // 1. Resolve target profile in SB1
  let profile: any = null
  if (requestedUserId && /^[0-9a-f-]{36}$/i.test(requestedUserId)) {
    const { data } = await supabaseAdmin
      .from('user_profiles')
      .select('id, email, full_name, display_name, gender, department_id, designation, phone, joining_date, is_active, created_at, updated_at')
      .eq('id', requestedUserId)
      .maybeSingle()
    profile = data
  }
  if (!profile && requestedEmail) {
    const { data } = await supabaseAdmin
      .from('user_profiles')
      .select('id, email, full_name, display_name, gender, department_id, designation, phone, joining_date, is_active, created_at, updated_at')
      .ilike('email', requestedEmail)
      .maybeSingle()
    profile = data
  }

  // Load reference lists (departments + active staff for manager picker)
  const [{ data: initialDepartments }, { data: allStaffRows }] = await Promise.all([
    supabaseAdmin.from('departments').select('id, name, description').order('name'),
    supabaseAdmin
      .from('user_profiles')
      .select('id, full_name, display_name, email, designation, department_id, is_active')
      .order('full_name'),
  ])

  let departments = initialDepartments ?? []
  if (departments.length === 0) {
    const syncRes = await syncLarkDepartmentsToSupabase1().catch(() => null)
    if (syncRes?.success && syncRes.departments.length > 0) {
      departments = syncRes.departments as any
    }
  }

  const deptMap = new Map<string, string>((departments ?? []).map((d: any) => [d.id, d.name]))
  const staffById = new Map<string, any>((allStaffRows ?? []).map((s: any) => [s.id, s]))

  // ── Case A: Email-only (e.g., Lark user not yet registered in portal) ──
  if (!profile) {
    if (!requestedEmail) {
      return NextResponse.json({ error: 'User not found.' }, { status: 404 })
    }
    const d1Rec = await readD1StaffAccess(`email:${requestedEmail}`, requestedEmail)
    const resolved = resolveUserAccess({
      email: requestedEmail,
      dbRoles: ['employee'],
      d1Record: d1Rec,
    })

    const canViewRestrictedTabs = canInspectRestrictedTabs(caller.access.accessLevel)
    const grantableTiers = canViewRestrictedTabs
      ? getGrantableTiers({
          actorLevel: caller.access.accessLevel,
          targetCurrentLevel: resolved.accessLevel,
          isSelf: false,
          targetEmail: requestedEmail,
        })
      : []

    return NextResponse.json({
      isPortalRegistered: false,
      user: {
        id: null,
        employeeId: await getEmployeeIdForUserInD1({ email: requestedEmail }).catch(() => null),
        email: requestedEmail,
        fullName: requestedEmail.split('@')[0],
        displayName: requestedEmail.split('@')[0],
        designation: null,
        phone: null,
        departmentId: null,
        departmentName: null,
        joiningDate: null,
        isActive: false,
        avatarUrl: null,
        manager: null,
        directReports: [],
      },
      access: {
        accessLevel: resolved.accessLevel,
        label: resolved.tier.label,
        shortLabel: resolved.tier.shortLabel,
        badgeClass: resolved.tier.badgeClass,
        dbRoles: resolved.dbRoles,
        permissions: resolved.permissions,
        scopedDepartments: resolved.scopedDepartments,
        isCustomized: resolved.isCustomized,
        isFounder: resolved.isFounder,
      },
      employment: null,
      attendance: [],
      leaveBalances: [],
      recentLeaves: [],
      tasks: [],
      onboarding: null,
      capabilities: {
        isSelf: false,
        canViewRestrictedTabs,
        canManageAccess: canViewRestrictedTabs && grantableTiers.length > 0,
        grantableTiers,
        grantablePermissions: canViewRestrictedTabs && grantableTiers.length > 0 ? getGrantablePermissions(caller.access) : [],
        canToggleActive: false,
        canEditOrg: canViewRestrictedTabs && grantableTiers.length > 0,
        canViewCompensation: false,
        kycVisibility: 'none' as const,
        canVerifyKyc: false,
        canResetFaceId: false,
      },
      references: {
        departments: departments ?? [],
        managers: (allStaffRows ?? [])
          .filter((s: any) => s.is_active)
          .map((s: any) => ({
            id: s.id,
            name: s.display_name || s.full_name || s.email,
            email: s.email,
            designation: s.designation ?? null,
          })),
      },
    })
  }

  // ── Case B: Registered Portal User ──
  const targetUserId: string = profile.id
  const targetEmail = (profile.email || '').trim().toLowerCase()
  const isSelf = targetUserId === caller.userId

  // Inactive staff are only inspectable by privileged viewers (Founder/Admin/Director/HR Admin)
  if (!profile.is_active && !isSelf && !isPrivilegedDirectoryViewer(caller.access.accessLevel)) {
    return NextResponse.json({ error: 'User profile is inactive.' }, { status: 403 })
  }

  const targetResolved = await resolveTargetUserAccess(targetUserId, targetEmail)
  const targetLevel: AccessLevel = targetResolved.access.accessLevel

  // Determine reporting relationship
  const [{ data: approverRows }, { data: reportRows }] = await Promise.all([
    supabaseAdmin
      .from('user_approvers')
      .select('approver_id, priority')
      .eq('user_id', targetUserId)
      .order('priority', { ascending: true }),
    supabaseAdmin
      .from('user_approvers')
      .select('user_id')
      .eq('approver_id', targetUserId),
  ])

  const primaryManagerId = approverRows?.[0]?.approver_id ?? null
  const primaryManagerRow = primaryManagerId ? staffById.get(primaryManagerId) : null
  const isCallerDirectManager = (approverRows ?? []).some((r: any) => r.approver_id === caller.userId)

  const directReports = (reportRows ?? [])
    .map((r: any) => staffById.get(r.user_id))
    .filter(Boolean)
    .map((s: any) => ({
      id: s.id,
      name: s.display_name || s.full_name || s.email,
      email: s.email,
      designation: s.designation ?? null,
      isActive: Boolean(s.is_active),
    }))

  // Server-side visibility flags
  const canViewRestrictedTabs = canInspectRestrictedTabs(caller.access.accessLevel)
  const canViewComp = canViewTargetCompensation({
    actor: caller.access,
    targetLevel,
    isSelf,
  })
  const kycVisibility = canViewRestrictedTabs
    ? canViewTargetKyc({
        actor: caller.access,
        targetLevel,
        isSelf,
      })
    : ('none' as const)
  const canVerifyKyc = canViewRestrictedTabs
    ? canVerifyAndPurgeKyc({
        actor: caller.access,
        targetLevel,
      })
    : false
  const canResetFace = canViewRestrictedTabs
    ? canResetTargetFaceId({
        actor: caller.access,
        targetLevel,
      })
    : false
  const grantableTiers = canViewRestrictedTabs
    ? getGrantableTiers({
        actorLevel: caller.access.accessLevel,
        targetCurrentLevel: targetLevel,
        isSelf,
        targetEmail,
      })
    : []
  const toggleActiveCheck = canViewRestrictedTabs
    ? canToggleTargetActive({
        actorLevel: caller.access.accessLevel,
        targetCurrentLevel: targetLevel,
        isSelf,
        targetEmail,
      })
    : { allowed: false, reason: 'Restricted to Founder, Admin, Director & HR Admin.' }
  const canEditOrg =
    canViewRestrictedTabs &&
    canManageOrg(caller.access.accessLevel) &&
    (targetLevel !== 'founder' || caller.access.accessLevel === 'founder')

  const canViewOperationalDetails =
    isSelf ||
    isCallerDirectManager ||
    ['founder', 'admin', 'director', 'hr_admin', 'hr_executive', 'accounts'].includes(
      caller.access.accessLevel
    )

  // Non-founders cannot view Founder's operational/HR details (keep public work profile only)
  const founderShielded = targetLevel === 'founder' && !isSelf && caller.access.accessLevel !== 'founder'

  // Fetch operational data (attendance, leaves, schedule, SB2 job assignment, tasks, onboarding)
  const sb2 = getSupabase2Admin()
  const currentYear = new Date().getFullYear()
  const thirtyFiveDaysAgo = new Date(Date.now() - 35 * 24 * 60 * 60 * 1000).toISOString().split('T')[0]

  const [attRes, balRes, reqRes, schedule, jobRes, tasksRes, onboardRes] = await Promise.all([
    canViewOperationalDetails && !founderShielded
      ? supabaseAdmin
          .from('attendance')
          .select('id, work_date, clock_in, clock_out, total_hours, status, early_leave')
          .eq('user_id', targetUserId)
          .gte('work_date', thirtyFiveDaysAgo)
          .order('work_date', { ascending: false })
          .limit(35)
      : Promise.resolve({ data: [] }),
    canViewOperationalDetails && !founderShielded
      ? supabaseAdmin
          .from('leave_balances')
          .select('leave_type, total, used, year')
          .eq('user_id', targetUserId)
          .eq('year', currentYear)
      : Promise.resolve({ data: [] }),
    canViewOperationalDetails && !founderShielded
      ? supabaseAdmin
          .from('leave_requests')
          .select('id, leave_type, start_date, end_date, days_count, status, reason, created_at')
          .eq('user_id', targetUserId)
          .order('created_at', { ascending: false })
          .limit(8)
      : Promise.resolve({ data: [] }),
    canViewOperationalDetails && !founderShielded ? getWorkSchedule(targetUserId) : Promise.resolve(null),
    sb2 && !founderShielded
      ? (async () => {
          const byId = await sb2
            .from('employee_job_assignments')
            .select('*')
            .eq('user_id', targetUserId)
            .eq('status', 'active')
            .limit(1)
            .maybeSingle()
          if (byId.data) return byId
          if (!targetEmail) return { data: null }
          return sb2
            .from('employee_job_assignments')
            .select('*')
            .eq('employee_email', targetEmail)
            .eq('status', 'active')
            .limit(1)
            .maybeSingle()
        })()
      : Promise.resolve({ data: null }),
    sb2 && canViewOperationalDetails && !founderShielded
      ? sb2
          .from('employee_tasks')
          .select('id, title, priority, status, due_date, period_type, created_at')
          .eq('assigned_to', targetUserId)
          .order('created_at', { ascending: false })
          .limit(8)
      : Promise.resolve({ data: [] }),
    sb2 && kycVisibility !== 'none' && !founderShielded
      ? sb2
          .from('employee_onboarding_profiles')
          .select(
            'user_id, phone, work_address, work_lat, work_lng, allowed_radius_m, face_photo_data_url, terms_accepted, terms_accepted_at, is_locked, updated_at, documents'
          )
          .eq('user_id', targetUserId)
          .maybeSingle()
      : Promise.resolve({ data: null }),
  ])

  const rawJob = jobRes?.data as any
  const employment = rawJob
    ? {
        id: rawJob.id,
        roleTitle: rawJob.role_title,
        track: rawJob.track,
        department: rawJob.department,
        location: rawJob.location,
        duration: rawJob.duration,
        workTimings: rawJob.work_timings,
        dailyTargetHours: rawJob.daily_target_hours,
        workingDaysPerMonth: rawJob.working_days_per_month,
        noticePeriodDays: rawJob.notice_period_days,
        joinedDate: rawJob.joined_date,
        leavesTotal: rawJob.leaves_total,
        casualLeaves: rawJob.casual_leaves,
        holidayLeaves: rawJob.holiday_leaves,
        medicalLeaves: rawJob.medical_leaves,
        // STRICT SERVER-SIDE COMPENSATION MASKING
        compensationVisible: canViewComp,
        monthlySalary: canViewComp ? Number(rawJob.monthly_salary) || 0 : null,
        compensationLabel: canViewComp ? rawJob.compensation_label || null : null,
        currency: canViewComp ? rawJob.currency || 'INR' : null,
      }
    : null

  const rawOnboard = onboardRes?.data as any
  // NOTE: NEVER return `face_descriptor` (biometric SPDI template) to ANY caller!
  const onboarding = rawOnboard
    ? {
        completed: Boolean(rawOnboard.terms_accepted),
        termsAcceptedAt: rawOnboard.terms_accepted_at ?? null,
        isLocked: Boolean(rawOnboard.is_locked),
        faceEnrolled: Boolean(rawOnboard.face_photo_data_url || rawOnboard.is_locked),
        facePhotoPreview: kycVisibility === 'full' ? (rawOnboard.face_photo_data_url ?? null) : null,
        workAddress: kycVisibility === 'full' ? (rawOnboard.work_address ?? null) : null,
        allowedRadiusM: kycVisibility === 'full' ? (rawOnboard.allowed_radius_m ?? 500) : null,
        documents: maskKycDocuments(rawOnboard.documents, kycVisibility),
        updatedAt: rawOnboard.updated_at ?? null,
      }
    : null

  const avatarUrl =
    (typeof targetResolved.userMetadata.avatar_url === 'string'
      ? targetResolved.userMetadata.avatar_url
      : null) ||
    (kycVisibility === 'full' && rawOnboard?.face_photo_data_url ? rawOnboard.face_photo_data_url : null)

  const employeeId = await getEmployeeIdForUserInD1({
    userId: targetUserId,
    email: targetEmail,
  }).catch(() => null)

  return NextResponse.json({
    isPortalRegistered: true,
    user: {
      id: targetUserId,
      employeeId,
      email: targetEmail,
      fullName: profile.full_name,
      displayName: profile.display_name || profile.full_name,
      designation: profile.designation ?? rawJob?.role_title ?? null,
      phone: !founderShielded || isSelf ? (profile.phone ?? rawOnboard?.phone ?? null) : null,
      gender: isSelf || canManageOrg(caller.access.accessLevel) ? (profile.gender ?? null) : null,
      departmentId: profile.department_id ?? null,
      departmentName: profile.department_id ? deptMap.get(profile.department_id) ?? null : null,
      joiningDate: profile.joining_date ?? profile.created_at?.split('T')[0] ?? null,
      isActive: Boolean(profile.is_active),
      avatarUrl,
      manager: primaryManagerRow
        ? {
            id: primaryManagerRow.id,
            name: primaryManagerRow.display_name || primaryManagerRow.full_name || primaryManagerRow.email,
            email: primaryManagerRow.email,
            designation: primaryManagerRow.designation ?? null,
          }
        : null,
      directReports,
      schedule,
    },
    access: {
      accessLevel: targetLevel,
      label: ACCESS_TIER_DEFINITIONS[targetLevel].label,
      shortLabel: ACCESS_TIER_DEFINITIONS[targetLevel].shortLabel,
      badgeClass: ACCESS_TIER_DEFINITIONS[targetLevel].badgeClass,
      dbRoles: targetResolved.access.dbRoles,
      permissions: targetResolved.access.permissions,
      scopedDepartments: targetResolved.access.scopedDepartments,
      isCustomized: targetResolved.access.isCustomized,
      isFounder: targetResolved.access.isFounder,
    },
    employment,
    attendance: attRes?.data ?? [],
    leaveBalances: balRes?.data ?? [],
    recentLeaves: reqRes?.data ?? [],
    tasks: tasksRes?.data ?? [],
    onboarding,
    capabilities: {
      isSelf,
      canViewRestrictedTabs,
      canManageAccess: canViewRestrictedTabs && grantableTiers.length > 0,
      grantableTiers,
      grantablePermissions: canViewRestrictedTabs && grantableTiers.length > 0 ? getGrantablePermissions(caller.access) : [],
      canToggleActive: toggleActiveCheck.allowed,
      toggleActiveReason: toggleActiveCheck.reason ?? null,
      canEditOrg,
      canViewCompensation: canViewComp,
      kycVisibility,
      canVerifyKyc,
      canResetFaceId: canResetFace,
    },
    references: {
      departments: departments ?? [],
      managers: (allStaffRows ?? [])
        .filter((s: any) => s.is_active && s.id !== targetUserId)
        .map((s: any) => ({
          id: s.id,
          name: s.display_name || s.full_name || s.email,
          email: s.email,
          designation: s.designation ?? null,
        })),
    },
  })
}
