import { NextResponse, type NextRequest } from 'next/server'
import { getSupabase2Admin } from '@/lib/supabase/admin2'
import { getServerAccessContext } from '@/lib/rbac-server'
import {
  deleteRoleScheduleInD1,
  getRoleScheduleFromD1,
  listRoleSchedulesFromD1,
  upsertRoleScheduleInD1,
} from '@/lib/offers-d1'
import {
  deleteRoleItAssetInD1,
  getRoleItAssetFromD1,
  listRoleItAssetsFromD1,
  upsertRoleItAssetInD1,
} from '@/lib/it-assets-d1'
import { sanitizeHttpUrl } from '@/lib/security-utils'
import { publishRoleToLinkedIn } from '@/lib/linkedin'
import { bustCacheTags, cachedQuery, CACHE_TAGS } from '@/lib/vercel-cache'
import {
  canManageCareerRoles,
  canReadCareerRoles,
  hasPermission,
} from '@/lib/rbac'

export const dynamic = 'force-dynamic'

export async function GET() {
  const caller = await getServerAccessContext()
  if (!caller) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  if (!canReadCareerRoles(caller.access.accessLevel)) {
    return NextResponse.json(
      { error: 'Restricted to Founder, Admin, Director, HR Admin & HR Executive.' },
      { status: 403 }
    )
  }

  const sb2 = getSupabase2Admin()
  if (!sb2) {
    return NextResponse.json({ error: 'Supabase 2 is not configured.' }, { status: 500 })
  }

  const [{ data, error }, scheduleMap, itAssetMap] = await cachedQuery(
    ['admin-career-roles-all'],
    [CACHE_TAGS.CAREER_ROLES],
    300,
    async () => {
      const [rolesRes, scheds, assets] = await Promise.all([
        sb2.from('career_roles').select('*').order('created_at', { ascending: true }),
        listRoleSchedulesFromD1().catch(() => new Map()),
        listRoleItAssetsFromD1().catch(() => new Map()),
      ])
      return [
        rolesRes,
        Array.from(scheds.entries()),
        Array.from(assets.entries()),
      ] as const
    }
  ).then(([rolesRes, schedEntries, assetEntries]) => [
    rolesRes,
    new Map(schedEntries),
    new Map(assetEntries),
  ] as const)

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  // Mask salary bands for HR Executive unless granted `view_compensation`
  const maskSalary =
    caller.access.accessLevel === 'hr_executive' &&
    !hasPermission(caller.access, 'view_compensation')

  const roles = (data || []).map((r: any) => {
    const sched = scheduleMap.get(r.id)
    const itAsset = itAssetMap.get(r.id)
    return {
      recordId: r.id,
      title: r.title,
      track: r.track === 'Full-Time' ? 'Full-Time' : 'Internship',
      department: r.department || 'Operations',
      location: r.location || 'Lucknow',
      duration: r.duration || (r.track === 'Full-Time' ? 'Full-Time' : '3 – 6 Months'),
      compensation: maskSalary ? 'Restricted' : r.compensation || '',
      monthly_salary: maskSalary ? null : Number(r.monthly_salary) || 0,
      daily_target_hours: Number(r.daily_target_hours) || 9,
      working_days_per_month: Number(r.working_days_per_month) || 26,
      notice_period_days: r.notice_period_days != null ? Number(r.notice_period_days) : 15,
      work_timings: r.work_timings || '',
      highlights: r.highlights || '',
      terms_conditions: r.terms_conditions || '',
      leaves_per_week: r.leaves_per_week ?? null,
      leaves_per_month: r.leaves_per_month ?? null,
      leaves_per_year: r.leaves_per_year ?? null,
      leaves_total: r.leaves_total ?? null,
      casual_leaves: r.casual_leaves != null ? Number(r.casual_leaves) : 6,
      holiday_leaves: r.holiday_leaves != null ? Number(r.holiday_leaves) : 10,
      medical_leaves: r.medical_leaves != null ? Number(r.medical_leaves) : 6,
      leave_clauses: r.leave_clauses || '',
      default_joining_date: sched?.default_joining_date || '',
      default_last_working_date: sched?.default_last_working_date || '',
      onboarding_date: sched?.onboarding_date || '',
      onboarding_time: sched?.onboarding_time || '',
      onboarding_meet_link: sched?.onboarding_meet_link || '',
      basic_pct: sched?.basic_pct != null ? Number(sched.basic_pct) : 50,
      hra_pct: sched?.hra_pct != null ? Number(sched.hra_pct) : 25,
      special_allowance_pct: sched?.special_allowance_pct != null ? Number(sched.special_allowance_pct) : 25,
      exam_interview_date: sched?.exam_interview_date || '',
      exam_interview_method: sched?.exam_interview_method || '',
      requirements: sched?.requirements || '',
      prerequisites: sched?.prerequisites || '',
      probation_period_days:
        sched?.probation_period_days != null
          ? Number(sched.probation_period_days)
          : r.track === 'Full-Time'
          ? 90
          : 0,
      probation_notice_days:
        sched?.probation_notice_days != null ? Number(sched.probation_notice_days) : 15,
      joining_location: sched?.joining_location || r.location || 'Lucknow',
      monthly_regularizations:
        sched?.monthly_regularizations != null ? Number(sched.monthly_regularizations) : 2,
      it_asset_title: itAsset?.asset_title || '',
      it_asset_description: itAsset?.asset_description || '',
      it_asset_cost_inr: itAsset?.asset_cost_inr ?? 0,
      it_asset_collection_location: itAsset?.collection_location || '',
      it_asset_collection_date: itAsset?.collection_date || '',
      status: r.status === 'Not recruiting' ? 'Not recruiting' : 'Recruiting',
    }
  })

  return NextResponse.json({
    roles,
    canManageRoles: canManageCareerRoles(caller.access),
  })
}

export async function POST(request: NextRequest) {
  const caller = await getServerAccessContext()
  if (!caller) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!canManageCareerRoles(caller.access)) {
    return NextResponse.json(
      { error: 'Only Founder / Admin or staff with Manage Career Roles permission can create roles.' },
      { status: 403 }
    )
  }

  const sb2 = getSupabase2Admin()
  if (!sb2) return NextResponse.json({ error: 'Supabase 2 is not configured.' }, { status: 500 })

  const body = (await request.json()) as Record<string, any>
  const title = body.title?.trim()
  if (!title) return NextResponse.json({ error: 'Role title is required.' }, { status: 400 })

  const toNumOrNull = (v: unknown) => {
    if (v === '' || v === null || v === undefined) return null
    const n = Number(v)
    return Number.isFinite(n) && n >= 0 ? n : null
  }

  const track = body.track === 'Full-Time' ? 'Full-Time' : 'Internship'
  const { data, error } = await sb2
    .from('career_roles')
    .insert({
      title,
      track,
      department: body.department?.trim() || '',
      location: body.location?.trim() || 'Lucknow / Hybrid',
      duration: body.duration?.trim() || (track === 'Full-Time' ? 'Full-Time' : '3 – 6 Months'),
      compensation: body.compensation?.trim() || '',
      monthly_salary: toNumOrNull(body.monthly_salary) ?? 0,
      daily_target_hours: toNumOrNull(body.daily_target_hours) ?? 9,
      working_days_per_month: Math.max(1, Math.round(toNumOrNull(body.working_days_per_month) ?? 26)),
      notice_period_days: Math.max(
        0,
        Math.round(toNumOrNull(body.notice_period_days) ?? (track === 'Full-Time' ? 30 : 15))
      ),
      work_timings:
        body.work_timings?.trim() || 'Mon–Sat, 9:00 AM – 6:00 PM IST (Flexible — 9 Hours Daily)',
      highlights: body.highlights?.trim() || '',
      terms_conditions: body.terms_conditions?.trim() || '',
      leaves_per_week: toNumOrNull(body.leaves_per_week),
      leaves_per_month: toNumOrNull(body.leaves_per_month),
      leaves_per_year: toNumOrNull(body.leaves_per_year),
      casual_leaves: toNumOrNull(body.casual_leaves) ?? 0,
      holiday_leaves: toNumOrNull(body.holiday_leaves) ?? 0,
      medical_leaves: toNumOrNull(body.medical_leaves) ?? 0,
      leaves_total:
        toNumOrNull(body.leaves_total) ??
        (toNumOrNull(body.casual_leaves) ?? 0) +
          (toNumOrNull(body.holiday_leaves) ?? 0) +
          (toNumOrNull(body.medical_leaves) ?? 0),
      leave_clauses: body.leave_clauses?.trim() || '',
      status: 'Recruiting',
    })
    .select('id')
    .single()

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  const rawMeet = String(body.onboarding_meet_link || '').trim()
  const safeMeet = rawMeet ? sanitizeHttpUrl(rawMeet) : ''
  if (rawMeet && !safeMeet) {
    return NextResponse.json(
      { error: 'Onboarding meeting link must be a valid http:// or https:// URL.' },
      { status: 400 }
    )
  }

  if (data?.id) {
    await upsertRoleScheduleInD1({
      roleId: data.id,
      defaultJoiningDate: body.default_joining_date,
      defaultLastWorkingDate: body.default_last_working_date,
      onboardingDate: body.onboarding_date,
      onboardingTime: body.onboarding_time,
      onboardingMeetLink: safeMeet,
      basicPct: toNumOrNull(body.basic_pct) ?? 50,
      hraPct: toNumOrNull(body.hra_pct) ?? 25,
      specialAllowancePct: toNumOrNull(body.special_allowance_pct) ?? 25,
      examInterviewDate: body.exam_interview_date,
      examInterviewMethod: body.exam_interview_method,
      requirements: body.requirements,
      prerequisites: body.prerequisites,
      probationPeriodDays: toNumOrNull(body.probation_period_days) ?? (track === 'Full-Time' ? 90 : 0),
      probationNoticeDays: toNumOrNull(body.probation_notice_days) ?? 15,
      joiningLocation: body.joining_location || body.location || 'Lucknow / Hybrid',
      monthlyRegularizations: toNumOrNull(body.monthly_regularizations) ?? 2,
    }).catch(() => {})
    await upsertRoleItAssetInD1({
      roleId: data.id,
      assetTitle: body.it_asset_title,
      assetDescription: body.it_asset_description,
      assetCostInr: body.it_asset_cost_inr,
      collectionLocation: body.it_asset_collection_location,
      collectionDate: body.it_asset_collection_date,
    }).catch(() => {})
  }

  bustCacheTags(CACHE_TAGS.CAREER_ROLES)

  // Auto-post hiring announcement to LinkedIn Company Page (if LINKEDIN_ENABLE=1)
  const linkedInResult = await publishRoleToLinkedIn({
    title,
    track,
    location: body.location?.trim() || 'Lucknow / Hybrid',
    compensation: body.compensation?.trim() || '',
    duration: body.duration?.trim() || (track === 'Full-Time' ? 'Full-Time' : '3 – 6 Months'),
    highlights: body.highlights?.trim() || '',
  }).catch(() => ({ posted: false }))

  return NextResponse.json({ success: true, recordId: data?.id, linkedIn: linkedInResult })
}

export async function PATCH(request: NextRequest) {
  const caller = await getServerAccessContext()
  if (!caller) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!canManageCareerRoles(caller.access)) {
    return NextResponse.json(
      { error: 'Only Founder / Admin or staff with Manage Career Roles permission can edit roles.' },
      { status: 403 }
    )
  }

  const sb2 = getSupabase2Admin()
  if (!sb2) return NextResponse.json({ error: 'Supabase 2 is not configured.' }, { status: 500 })

  const body = (await request.json()) as Record<string, any>
  if (!body.recordId) return NextResponse.json({ error: 'recordId is required.' }, { status: 400 })

  const toNumOrNull = (v: unknown) => {
    if (v === '' || v === null || v === undefined) return null
    const n = Number(v)
    return Number.isFinite(n) && n >= 0 ? n : null
  }

  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() }
  if (body.status) patch.status = body.status
  if (body.title !== undefined) patch.title = body.title.trim()
  if (body.track) patch.track = body.track
  if (body.department !== undefined) patch.department = body.department.trim()
  if (body.location !== undefined) patch.location = body.location.trim()
  if (body.duration !== undefined) patch.duration = body.duration.trim()
  if (body.compensation !== undefined) patch.compensation = body.compensation.trim()
  if (body.monthly_salary !== undefined) patch.monthly_salary = toNumOrNull(body.monthly_salary) ?? 0
  if (body.daily_target_hours !== undefined) patch.daily_target_hours = toNumOrNull(body.daily_target_hours) ?? 9
  if (body.working_days_per_month !== undefined) {
    patch.working_days_per_month = Math.max(1, Math.round(toNumOrNull(body.working_days_per_month) ?? 26))
  }
  if (body.notice_period_days !== undefined) {
    patch.notice_period_days = Math.max(0, Math.round(toNumOrNull(body.notice_period_days) ?? 0))
  }
  if (body.work_timings !== undefined) patch.work_timings = body.work_timings.trim()
  if (body.highlights !== undefined) patch.highlights = body.highlights.trim()
  if (body.terms_conditions !== undefined) patch.terms_conditions = body.terms_conditions.trim()
  if (body.leaves_per_week !== undefined) patch.leaves_per_week = toNumOrNull(body.leaves_per_week)
  if (body.leaves_per_month !== undefined) patch.leaves_per_month = toNumOrNull(body.leaves_per_month)
  if (body.leaves_per_year !== undefined) patch.leaves_per_year = toNumOrNull(body.leaves_per_year)
  if (body.casual_leaves !== undefined) patch.casual_leaves = toNumOrNull(body.casual_leaves) ?? 0
  if (body.holiday_leaves !== undefined) patch.holiday_leaves = toNumOrNull(body.holiday_leaves) ?? 0
  if (body.medical_leaves !== undefined) patch.medical_leaves = toNumOrNull(body.medical_leaves) ?? 0
  if (body.leaves_total !== undefined) {
    patch.leaves_total = toNumOrNull(body.leaves_total)
  } else if (
    body.casual_leaves !== undefined ||
    body.holiday_leaves !== undefined ||
    body.medical_leaves !== undefined
  ) {
    patch.leaves_total =
      (toNumOrNull(body.casual_leaves) ?? 0) +
      (toNumOrNull(body.holiday_leaves) ?? 0) +
      (toNumOrNull(body.medical_leaves) ?? 0)
  }
  if (body.leave_clauses !== undefined) patch.leave_clauses = body.leave_clauses.trim()

  const { error } = await sb2.from('career_roles').update(patch).eq('id', body.recordId)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  if (
    body.default_joining_date !== undefined ||
    body.default_last_working_date !== undefined ||
    body.onboarding_date !== undefined ||
    body.onboarding_time !== undefined ||
    body.onboarding_meet_link !== undefined ||
    body.basic_pct !== undefined ||
    body.hra_pct !== undefined ||
    body.special_allowance_pct !== undefined ||
    body.exam_interview_date !== undefined ||
    body.exam_interview_method !== undefined ||
    body.requirements !== undefined ||
    body.prerequisites !== undefined ||
    body.probation_period_days !== undefined ||
    body.probation_notice_days !== undefined ||
    body.joining_location !== undefined ||
    body.monthly_regularizations !== undefined
  ) {
    const rawMeet = body.onboarding_meet_link !== undefined ? String(body.onboarding_meet_link || '').trim() : undefined
    if (rawMeet) {
      const checked = sanitizeHttpUrl(rawMeet)
      if (!checked) {
        return NextResponse.json(
          { error: 'Onboarding meeting link must be a valid http:// or https:// URL.' },
          { status: 400 }
        )
      }
    }
    const existingSched = await getRoleScheduleFromD1(body.recordId).catch(() => null)
    await upsertRoleScheduleInD1({
      roleId: body.recordId,
      defaultJoiningDate:
        body.default_joining_date !== undefined
          ? body.default_joining_date
          : existingSched?.default_joining_date,
      defaultLastWorkingDate:
        body.default_last_working_date !== undefined
          ? body.default_last_working_date
          : existingSched?.default_last_working_date,
      onboardingDate:
        body.onboarding_date !== undefined ? body.onboarding_date : existingSched?.onboarding_date,
      onboardingTime:
        body.onboarding_time !== undefined ? body.onboarding_time : existingSched?.onboarding_time,
      onboardingMeetLink:
        rawMeet !== undefined ? (rawMeet ? sanitizeHttpUrl(rawMeet) : '') : existingSched?.onboarding_meet_link,
      basicPct:
        body.basic_pct !== undefined ? toNumOrNull(body.basic_pct) ?? 50 : existingSched?.basic_pct ?? 50,
      hraPct:
        body.hra_pct !== undefined ? toNumOrNull(body.hra_pct) ?? 25 : existingSched?.hra_pct ?? 25,
      specialAllowancePct:
        body.special_allowance_pct !== undefined
          ? toNumOrNull(body.special_allowance_pct) ?? 25
          : existingSched?.special_allowance_pct ?? 25,
      examInterviewDate:
        body.exam_interview_date !== undefined
          ? body.exam_interview_date
          : existingSched?.exam_interview_date,
      examInterviewMethod:
        body.exam_interview_method !== undefined
          ? body.exam_interview_method
          : existingSched?.exam_interview_method,
      requirements:
        body.requirements !== undefined ? body.requirements : existingSched?.requirements,
      prerequisites:
        body.prerequisites !== undefined ? body.prerequisites : existingSched?.prerequisites,
      probationPeriodDays:
        body.probation_period_days !== undefined
          ? toNumOrNull(body.probation_period_days) ?? 90
          : existingSched?.probation_period_days ?? 90,
      probationNoticeDays:
        body.probation_notice_days !== undefined
          ? toNumOrNull(body.probation_notice_days) ?? 15
          : existingSched?.probation_notice_days ?? 15,
      joiningLocation:
        body.joining_location !== undefined ? body.joining_location : existingSched?.joining_location,
      monthlyRegularizations:
        body.monthly_regularizations !== undefined
          ? toNumOrNull(body.monthly_regularizations) ?? 2
          : existingSched?.monthly_regularizations ?? 2,
    }).catch(() => {})
  }

  if (
    body.it_asset_title !== undefined ||
    body.it_asset_description !== undefined ||
    body.it_asset_cost_inr !== undefined ||
    body.it_asset_collection_location !== undefined ||
    body.it_asset_collection_date !== undefined
  ) {
    const existingAsset = await getRoleItAssetFromD1(body.recordId).catch(() => null)
    await upsertRoleItAssetInD1({
      roleId: body.recordId,
      assetTitle:
        body.it_asset_title !== undefined ? body.it_asset_title : existingAsset?.asset_title,
      assetDescription:
        body.it_asset_description !== undefined
          ? body.it_asset_description
          : existingAsset?.asset_description,
      assetCostInr:
        body.it_asset_cost_inr !== undefined
          ? Number(body.it_asset_cost_inr) || 0
          : existingAsset?.asset_cost_inr ?? 0,
      collectionLocation:
        body.it_asset_collection_location !== undefined
          ? body.it_asset_collection_location
          : existingAsset?.collection_location,
      collectionDate:
        body.it_asset_collection_date !== undefined
          ? body.it_asset_collection_date
          : existingAsset?.collection_date,
    }).catch(() => {})
  }

  bustCacheTags(CACHE_TAGS.CAREER_ROLES)
  return NextResponse.json({ success: true })
}

export async function DELETE(request: NextRequest) {
  const caller = await getServerAccessContext()
  if (!caller) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!canManageCareerRoles(caller.access)) {
    return NextResponse.json(
      { error: 'Only Founder / Admin or staff with Manage Career Roles permission can delete roles.' },
      { status: 403 }
    )
  }

  const sb2 = getSupabase2Admin()
  if (!sb2) return NextResponse.json({ error: 'Supabase 2 is not configured.' }, { status: 500 })

  const recordId = new URL(request.url).searchParams.get('recordId')?.trim()
  if (!recordId) return NextResponse.json({ error: 'recordId is required.' }, { status: 400 })

  const { error } = await sb2.from('career_roles').delete().eq('id', recordId)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  await deleteRoleScheduleInD1(recordId).catch(() => {})
  await deleteRoleItAssetInD1(recordId).catch(() => {})
  bustCacheTags(CACHE_TAGS.CAREER_ROLES)
  return NextResponse.json({ success: true })
}
