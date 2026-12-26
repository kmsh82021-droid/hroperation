import { NextResponse, type NextRequest } from 'next/server'
import { getSupabase2Admin } from '@/lib/supabase/admin2'
import { getServerAccessContext } from '@/lib/rbac-server'
import {
  deleteRoleScheduleInD1,
  getRoleScheduleFromD1,
  listRoleSchedulesFromD1,
  updateRoleFlowmingoInD1,
  upsertRoleScheduleInD1,
} from '@/lib/offers-d1'
import {
  deleteHiringRoleInTurso,
  listHiringRolesFromTurso,
  upsertHiringRoleInTurso,
} from '@/lib/turso-recruiting'
import {
  deleteRoleItAssetInD1,
  getRoleItAssetFromD1,
  listRoleItAssetsFromD1,
  upsertRoleItAssetInD1,
} from '@/lib/it-assets-d1'
import { sanitizeHttpUrl } from '@/lib/security-utils'
import { publishRoleToLinkedIn } from '@/lib/linkedin'
import {
  archiveFlowmingoProject,
  createAndPublishFlowmingoRole,
  listActiveFlowmingoProjects,
  setFlowmingoJobPostPublished,
  updateFlowmingoProject,
  type FlowmingoEmploymentType,
  type FlowmingoRoleSyncResult,
  type FlowmingoWorkplaceType,
} from '@/lib/flowmingo'
import { bustCacheTags, cachedQuery, CACHE_TAGS } from '@/lib/vercel-cache'
import {
  canManageCareerRoles,
  canReadCareerRoles,
  hasPermission,
} from '@/lib/rbac'

function normalizeWorkplaceType(val: unknown): FlowmingoWorkplaceType {
  if (val === 'Remote' || val === 'Hybrid' || val === 'On-site') return val
  return 'Hybrid'
}

function normalizeEmploymentType(
  val: unknown,
  track: 'Internship' | 'Full-Time'
): FlowmingoEmploymentType {
  if (val === 'Internship' || val === 'Full-time' || val === 'Part-time' || val === 'Contract') {
    return val
  }
  return track === 'Full-Time' ? 'Full-time' : 'Internship'
}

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

  const [[{ data, error }, scheduleMap, itAssetMap, tursoRoleMap], flowmingoProjects] =
    await Promise.all([
      cachedQuery(
        ['admin-career-roles-all'],
        [CACHE_TAGS.CAREER_ROLES],
        300,
        async () => {
          const [rolesRes, scheds, assets, tursoRoles] = await Promise.all([
            sb2.from('career_roles').select('*').order('created_at', { ascending: true }),
            listRoleSchedulesFromD1().catch(() => new Map()),
            listRoleItAssetsFromD1().catch(() => new Map()),
            listHiringRolesFromTurso().catch(() => new Map()),
          ])
          return [
            rolesRes,
            Array.from(scheds.entries()),
            Array.from(assets.entries()),
            Array.from(tursoRoles.entries()),
          ] as const
        }
      ).then(([rolesRes, schedEntries, assetEntries, tursoEntries]) => [
        rolesRes,
        new Map(schedEntries),
        new Map(assetEntries),
        new Map(tursoEntries),
      ] as const),
      listActiveFlowmingoProjects().catch(() => []),
    ])

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  const flowmingoByProjectId = new Map(flowmingoProjects.map((p) => [p.id, p]))
  const matchedProjectIds = new Set<string>()
  const matchedRoleIds = new Set<string>()

  // Mask salary bands for HR Executive unless granted `view_compensation`
  const maskSalary =
    caller.access.accessLevel === 'hr_executive' &&
    !hasPermission(caller.access, 'view_compensation')

  const roles = (data || []).map((r: any) => {
    const sched = scheduleMap.get(r.id)
    const itAsset = itAssetMap.get(r.id)
    const tursoRole = tursoRoleMap.get(r.id)
    const fmProjectId = tursoRole?.flowmingo_project_id || sched?.flowmingo_project_id || null
    const fmProject = fmProjectId ? flowmingoByProjectId.get(fmProjectId) : undefined
    matchedRoleIds.add(String(r.id))
    if (fmProjectId) matchedProjectIds.add(String(fmProjectId))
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
      exam_syllabus: sched?.exam_syllabus || '',
      r2_exam_date: sched?.r2_exam_date || '',
      r2_exam_time: sched?.r2_exam_time || '',
      r3_interview_date: sched?.r3_interview_date || '',
      r3_interview_time: sched?.r3_interview_time || '',
      r4_hr_date: sched?.r4_hr_date || '',
      r4_hr_time: sched?.r4_hr_time || '',
      r2_meet_link: sched?.r2_meet_link || '',
      r3_meet_link: sched?.r3_meet_link || '',
      r4_meet_link: sched?.r4_meet_link || '',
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
      workplace_type: normalizeWorkplaceType(sched?.workplace_type),
      employment_type: normalizeEmploymentType(
        sched?.employment_type,
        r.track === 'Full-Time' ? 'Full-Time' : 'Internship'
      ),
      location_city: sched?.location_city || 'Lucknow',
      location_state: sched?.location_state || 'Uttar Pradesh',
      location_country: sched?.location_country || 'India',
      salary_min: maskSalary ? null : (sched?.salary_min ?? null),
      salary_max: maskSalary ? null : (sched?.salary_max ?? null),
      salary_currency: sched?.salary_currency || 'INR',
      flowmingo_project_id: fmProjectId,
      flowmingo_job_post_id:
        tursoRole?.flowmingo_job_post_id || sched?.flowmingo_job_post_id || fmProject?.jobPostId || null,
      flowmingo_apply_url: tursoRole?.flowmingo_apply_url || sched?.flowmingo_apply_url || null,
      flowmingo_sync_status: sched?.flowmingo_sync_status || null,
      flowmingo_sync_error: sched?.flowmingo_sync_error || null,
      flowmingo_project_status: fmProject?.status || null,
      flowmingo_candidates_count: fmProject ? fmProject.candidates : null,
      isFlowmingoOnly: false,
      it_asset_title: itAsset?.asset_title || '',
      it_asset_description: itAsset?.asset_description || '',
      it_asset_cost_inr: itAsset?.asset_cost_inr ?? 0,
      it_asset_collection_location: itAsset?.collection_location || '',
      it_asset_collection_date: itAsset?.collection_date || '',
      it_asset_collection_time: itAsset?.collection_time || '',
      status: r.status === 'Not recruiting' ? 'Not recruiting' : 'Recruiting',
    }
  })

  // Include active Flowmingo projects that aren't yet linked to a Supabase career_roles row
  const flowmingoOnlyRoles = flowmingoProjects
    .filter(
      (p) =>
        !matchedProjectIds.has(p.id) &&
        !(p.externalId && matchedRoleIds.has(p.externalId))
    )
    .map((p) => {
      const inferredTrack = /intern/i.test(`${p.title} ${p.position || ''}`)
        ? ('Internship' as const)
        : ('Full-Time' as const)
      return {
        recordId: `flowmingo:${p.id}`,
        isFlowmingoOnly: true,
        title: p.title,
        track: inferredTrack,
        department: p.position && p.position !== p.title ? p.position : 'Flowmingo ATS',
        location: 'Flowmingo ATS',
        duration: '',
        compensation: '',
        monthly_salary: maskSalary ? null : 0,
        daily_target_hours: 9,
        working_days_per_month: 26,
        notice_period_days: inferredTrack === 'Full-Time' ? 30 : 15,
        work_timings: '',
        highlights: '',
        terms_conditions: '',
        leaves_per_week: null,
        leaves_per_month: null,
        leaves_per_year: null,
        leaves_total: null,
        casual_leaves: null,
        holiday_leaves: null,
        medical_leaves: null,
        leave_clauses: '',
        default_joining_date: '',
        default_last_working_date: '',
        onboarding_date: '',
        onboarding_time: '',
        onboarding_meet_link: '',
        basic_pct: 50,
        hra_pct: 25,
        special_allowance_pct: 25,
        exam_interview_date: '',
        exam_interview_method: '',
        exam_syllabus: '',
        r2_exam_date: '',
        r2_exam_time: '',
        r3_interview_date: '',
        r3_interview_time: '',
        r4_hr_date: '',
        r4_hr_time: '',
        r2_meet_link: '',
        r3_meet_link: '',
        r4_meet_link: '',
        requirements: '',
        prerequisites: '',
        probation_period_days: inferredTrack === 'Full-Time' ? 90 : 0,
        probation_notice_days: 15,
        joining_location: '',
        monthly_regularizations: 2,
        workplace_type: 'Hybrid' as const,
        employment_type: inferredTrack === 'Full-Time' ? ('Full-time' as const) : ('Internship' as const),
        location_city: 'Lucknow',
        location_state: 'Uttar Pradesh',
        location_country: 'India',
        salary_min: null,
        salary_max: null,
        salary_currency: 'INR',
        flowmingo_project_id: p.id,
        flowmingo_job_post_id: p.jobPostId,
        flowmingo_apply_url: null,
        flowmingo_sync_status: p.jobPostActive ? 'published' : 'unpublished',
        flowmingo_sync_error: null,
        flowmingo_project_status: p.status,
        flowmingo_candidates_count: p.candidates,
        it_asset_title: '',
        it_asset_description: '',
        it_asset_cost_inr: 0,
        it_asset_collection_location: '',
        it_asset_collection_date: '',
        status: p.jobPostActive ? ('Recruiting' as const) : ('Not recruiting' as const),
      }
    })

  return NextResponse.json({
    roles: [...roles, ...flowmingoOnlyRoles],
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
        body.work_timings?.trim() || 'Mon–Sat, 9:00 AM – 6:00 PM IST (incl. 45m + 30m breaks; Flex Hours post-probation >90% eff.)',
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

  const rawApplyUrl = String(body.flowmingo_apply_url || '').trim()
  const safeApplyUrl = rawApplyUrl ? sanitizeHttpUrl(rawApplyUrl) : ''
  if (rawApplyUrl && !safeApplyUrl) {
    return NextResponse.json(
      { error: 'Flowmingo Apply URL must be a valid http:// or https:// URL.' },
      { status: 400 }
    )
  }

  const workplaceType = normalizeWorkplaceType(body.workplace_type)
  const employmentType = normalizeEmploymentType(body.employment_type, track)
  const locationCity = String(body.location_city ?? 'Lucknow').trim()
  const locationState = String(body.location_state ?? '').trim()
  const locationCountry = String(body.location_country ?? 'India').trim()
  const salaryMin = toNumOrNull(body.salary_min) ?? toNumOrNull(body.monthly_salary)
  const salaryMax = toNumOrNull(body.salary_max) ?? salaryMin
  const salaryCurrency = String(body.salary_currency || 'INR').trim().toUpperCase() || 'INR'

  if (data?.id) {
    if (safeApplyUrl) {
      Promise.resolve(
        sb2
          .from('career_roles')
          .update({ flowmingo_apply_url: safeApplyUrl })
          .eq('id', data.id)
      ).catch(() => {})
    }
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
      examSyllabus: body.exam_syllabus,
      r2ExamDate: body.r2_exam_date,
      r2ExamTime: body.r2_exam_time,
      r3InterviewDate: body.r3_interview_date,
      r3InterviewTime: body.r3_interview_time,
      r4HrDate: body.r4_hr_date,
      r4HrTime: body.r4_hr_time,
      r2MeetLink: body.r2_meet_link ? sanitizeHttpUrl(String(body.r2_meet_link).trim()) || '' : '',
      r3MeetLink: body.r3_meet_link ? sanitizeHttpUrl(String(body.r3_meet_link).trim()) || '' : '',
      r4MeetLink: body.r4_meet_link ? sanitizeHttpUrl(String(body.r4_meet_link).trim()) || '' : '',
      requirements: body.requirements,
      prerequisites: body.prerequisites,
      probationPeriodDays: toNumOrNull(body.probation_period_days) ?? (track === 'Full-Time' ? 90 : 0),
      probationNoticeDays: toNumOrNull(body.probation_notice_days) ?? 15,
      joiningLocation: body.joining_location || body.location || 'Lucknow / Hybrid',
      monthlyRegularizations: toNumOrNull(body.monthly_regularizations) ?? 2,
      workplaceType,
      employmentType,
      locationCity,
      locationState,
      locationCountry,
      salaryMin,
      salaryMax,
      salaryCurrency,
      flowmingoApplyUrl: safeApplyUrl || null,
    }).catch(() => {})
    await upsertRoleItAssetInD1({
      roleId: data.id,
      assetTitle: body.it_asset_title,
      assetDescription: body.it_asset_description,
      assetCostInr: body.it_asset_cost_inr,
      collectionLocation: body.it_asset_collection_location,
      collectionDate: body.it_asset_collection_date,
      collectionTime: body.it_asset_collection_time,
    }).catch(() => {})
  }

  const importProjectId =
    typeof body.import_flowmingo_project_id === 'string'
      ? body.import_flowmingo_project_id.trim()
      : ''
  const importJobPostId =
    typeof body.import_flowmingo_job_post_id === 'string'
      ? body.import_flowmingo_job_post_id.trim()
      : ''

  let flowmingoResult: FlowmingoRoleSyncResult = { synced: false, published: false }
  if (importProjectId && data?.id) {
    // Linking an existing Flowmingo project into HR Portal without creating a duplicate
    flowmingoResult = {
      synced: true,
      published: true,
      projectId: importProjectId,
      jobPostId: importJobPostId || null,
      dashboardUrl: `https://team.flowmingo.ai/company/hiring-project/${importProjectId}/job-post`,
    }
    await updateRoleFlowmingoInD1({
      roleId: data.id,
      projectId: importProjectId,
      jobPostId: importJobPostId || null,
      syncStatus: 'published',
      syncError: null,
    }).catch(() => {})
  } else if (data?.id && body.sync_to_flowmingo !== false) {
    flowmingoResult = await createAndPublishFlowmingoRole({
      roleId: data.id,
      title,
      track,
      department: body.department?.trim() || '',
      duration: body.duration?.trim() || (track === 'Full-Time' ? 'Full-Time' : '3 – 6 Months'),
      workplaceType,
      employmentType,
      locationCity,
      locationState,
      locationCountry,
      salaryMin,
      salaryMax,
      salaryCurrency,
      compensationLabel: body.compensation?.trim() || '',
      dailyTargetHours: toNumOrNull(body.daily_target_hours) ?? 9,
      workingDaysPerMonth: Math.max(1, Math.round(toNumOrNull(body.working_days_per_month) ?? 26)),
      workTimings:
        body.work_timings?.trim() || 'Mon–Sat, 9:00 AM – 6:00 PM IST (incl. 45m + 30m breaks; Flex Hours post-probation >90% eff.)',
      noticePeriodDays: Math.max(
        0,
        Math.round(toNumOrNull(body.notice_period_days) ?? (track === 'Full-Time' ? 30 : 15))
      ),
      probationPeriodDays: toNumOrNull(body.probation_period_days) ?? (track === 'Full-Time' ? 90 : 0),
      highlights: body.highlights?.trim() || '',
      requirements: body.requirements?.trim() || '',
      prerequisites: body.prerequisites?.trim() || '',
      examInterviewMethod: body.exam_interview_method?.trim() || '',
      r2ExamDate: body.r2_exam_date?.trim() || '',
      r2ExamTime: body.r2_exam_time?.trim() || '',
      r3InterviewDate: body.r3_interview_date?.trim() || '',
      r3InterviewTime: body.r3_interview_time?.trim() || '',
      r4HrDate: body.r4_hr_date?.trim() || '',
      r4HrTime: body.r4_hr_time?.trim() || '',
      casualLeaves: toNumOrNull(body.casual_leaves) ?? 0,
      holidayLeaves: toNumOrNull(body.holiday_leaves) ?? 0,
      medicalLeaves: toNumOrNull(body.medical_leaves) ?? 0,
      leaveClauses: body.leave_clauses?.trim() || '',
      itAssetTitle: body.it_asset_title?.trim() || '',
      termsConditions: body.terms_conditions?.trim() || '',
      assessments: Array.isArray(body.flowmingo_assessments)
        ? body.flowmingo_assessments
        : undefined,
    }).catch((err) => ({
      synced: false,
      published: false,
      error: err instanceof Error ? err.message : 'Flowmingo sync error',
    }))

    await updateRoleFlowmingoInD1({
      roleId: data.id,
      projectId: flowmingoResult.projectId ?? null,
      jobPostId: flowmingoResult.jobPostId ?? null,
      syncStatus: flowmingoResult.published
        ? 'published'
        : flowmingoResult.synced
        ? 'synced'
        : flowmingoResult.error
        ? 'error'
        : 'skipped',
      syncError: flowmingoResult.error ?? null,
    }).catch(() => {})
  }

  if (data?.id) {
    const casualL = toNumOrNull(body.casual_leaves) ?? 0
    const holidayL = toNumOrNull(body.holiday_leaves) ?? 0
    const medicalL = toNumOrNull(body.medical_leaves) ?? 0
    await upsertHiringRoleInTurso({
      roleId: data.id,
      title,
      track,
      department: body.department?.trim() || 'Operations',
      status: 'Recruiting',
      flowmingoProjectId: flowmingoResult.projectId ?? null,
      flowmingoJobPostId: flowmingoResult.jobPostId ?? null,
      flowmingoApplyUrl: safeApplyUrl || null,
      r1TestId: flowmingoResult.r1TestId ?? null,
      r2TestId: flowmingoResult.r2TestId ?? null,
      r3TestId: flowmingoResult.r3TestId ?? null,
      location: body.location?.trim() || 'Lucknow / Hybrid',
      duration: body.duration?.trim() || (track === 'Full-Time' ? 'Full-Time' : '3 – 6 Months'),
      compensation: body.compensation?.trim() || '',
      workTimings:
        body.work_timings?.trim() || 'Mon–Sat, 9:00 AM – 6:00 PM IST (incl. 45m + 30m breaks; Flex Hours post-probation >90% eff.)',
      highlights: body.highlights?.trim() || '',
      termsConditions: body.terms_conditions?.trim() || '',
      noticePeriodDays: Math.max(
        0,
        Math.round(toNumOrNull(body.notice_period_days) ?? (track === 'Full-Time' ? 30 : 15))
      ),
      monthlySalary: toNumOrNull(body.monthly_salary) ?? salaryMin ?? 0,
      casualLeaves: casualL,
      holidayLeaves: holidayL,
      medicalLeaves: medicalL,
      leavesTotal: toNumOrNull(body.leaves_total) ?? casualL + holidayL + medicalL,
      leaveClauses: body.leave_clauses?.trim() || '',
      workplaceType,
      locationCity,
      locationState,
      locationCountry,
      examInterviewMethod: body.exam_interview_method?.trim() || '',
      examSyllabus: body.exam_syllabus?.trim() || '',
      r2ExamDate: body.r2_exam_date?.trim() || '',
      r2ExamTime: body.r2_exam_time?.trim() || '',
      r3InterviewDate: body.r3_interview_date?.trim() || '',
      r3InterviewTime: body.r3_interview_time?.trim() || '',
      r4HrDate: body.r4_hr_date?.trim() || '',
      r4HrTime: body.r4_hr_time?.trim() || '',
      r2MeetLink: body.r2_meet_link ? sanitizeHttpUrl(String(body.r2_meet_link).trim()) || '' : '',
      r3MeetLink: body.r3_meet_link ? sanitizeHttpUrl(String(body.r3_meet_link).trim()) || '' : '',
      r4MeetLink: body.r4_meet_link ? sanitizeHttpUrl(String(body.r4_meet_link).trim()) || '' : '',
      onboardingDate: body.onboarding_date?.trim() || '',
      onboardingTime: body.onboarding_time?.trim() || '',
      itAssetCollectionDate: body.it_asset_collection_date?.trim() || '',
      itAssetCollectionTime: body.it_asset_collection_time?.trim() || '',
      publishedOnCareers: true,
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

  return NextResponse.json({
    success: true,
    recordId: data?.id,
    linkedIn: linkedInResult,
    flowmingo: flowmingoResult,
  })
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

  const hasPatchFields = Object.keys(patch).length > 1
  if (hasPatchFields) {
    const { error } = await sb2.from('career_roles').update(patch).eq('id', body.recordId)
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  }

  const existingSched = await getRoleScheduleFromD1(body.recordId).catch(() => null)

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
    body.exam_syllabus !== undefined ||
    body.r2_exam_date !== undefined ||
    body.r2_exam_time !== undefined ||
    body.r3_interview_date !== undefined ||
    body.r3_interview_time !== undefined ||
    body.r4_hr_date !== undefined ||
    body.r4_hr_time !== undefined ||
    body.r2_meet_link !== undefined ||
    body.r3_meet_link !== undefined ||
    body.r4_meet_link !== undefined ||
    body.requirements !== undefined ||
    body.prerequisites !== undefined ||
    body.probation_period_days !== undefined ||
    body.probation_notice_days !== undefined ||
    body.joining_location !== undefined ||
    body.monthly_regularizations !== undefined ||
    body.workplace_type !== undefined ||
    body.employment_type !== undefined ||
    body.location_city !== undefined ||
    body.location_state !== undefined ||
    body.location_country !== undefined ||
    body.salary_min !== undefined ||
    body.salary_max !== undefined ||
    body.salary_currency !== undefined ||
    body.flowmingo_apply_url !== undefined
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
    const rawApplyUrl =
      body.flowmingo_apply_url !== undefined ? String(body.flowmingo_apply_url || '').trim() : undefined
    if (rawApplyUrl) {
      const checkedApply = sanitizeHttpUrl(rawApplyUrl)
      if (!checkedApply) {
        return NextResponse.json(
          { error: 'Flowmingo Apply URL must be a valid http:// or https:// URL.' },
          { status: 400 }
        )
      }
    }
    if (rawApplyUrl !== undefined) {
      Promise.resolve(
        sb2
          .from('career_roles')
          .update({ flowmingo_apply_url: rawApplyUrl ? sanitizeHttpUrl(rawApplyUrl) || '' : '' })
          .eq('id', body.recordId)
      ).catch(() => {})
    }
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
      examSyllabus:
        body.exam_syllabus !== undefined
          ? body.exam_syllabus
          : existingSched?.exam_syllabus,
      r2ExamDate:
        body.r2_exam_date !== undefined ? body.r2_exam_date : existingSched?.r2_exam_date,
      r2ExamTime:
        body.r2_exam_time !== undefined ? body.r2_exam_time : existingSched?.r2_exam_time,
      r3InterviewDate:
        body.r3_interview_date !== undefined
          ? body.r3_interview_date
          : existingSched?.r3_interview_date,
      r3InterviewTime:
        body.r3_interview_time !== undefined
          ? body.r3_interview_time
          : existingSched?.r3_interview_time,
      r4HrDate:
        body.r4_hr_date !== undefined ? body.r4_hr_date : existingSched?.r4_hr_date,
      r4HrTime:
        body.r4_hr_time !== undefined ? body.r4_hr_time : existingSched?.r4_hr_time,
      r2MeetLink:
        body.r2_meet_link !== undefined
          ? (String(body.r2_meet_link).trim() ? sanitizeHttpUrl(String(body.r2_meet_link).trim()) || '' : '')
          : existingSched?.r2_meet_link,
      r3MeetLink:
        body.r3_meet_link !== undefined
          ? (String(body.r3_meet_link).trim() ? sanitizeHttpUrl(String(body.r3_meet_link).trim()) || '' : '')
          : existingSched?.r3_meet_link,
      r4MeetLink:
        body.r4_meet_link !== undefined
          ? (String(body.r4_meet_link).trim() ? sanitizeHttpUrl(String(body.r4_meet_link).trim()) || '' : '')
          : existingSched?.r4_meet_link,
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
      workplaceType:
        body.workplace_type !== undefined
          ? normalizeWorkplaceType(body.workplace_type)
          : existingSched?.workplace_type,
      employmentType:
        body.employment_type !== undefined
          ? normalizeEmploymentType(body.employment_type, body.track === 'Full-Time' ? 'Full-Time' : 'Internship')
          : existingSched?.employment_type,
      locationCity:
        body.location_city !== undefined ? String(body.location_city).trim() : existingSched?.location_city,
      locationState:
        body.location_state !== undefined ? String(body.location_state).trim() : existingSched?.location_state,
      locationCountry:
        body.location_country !== undefined
          ? String(body.location_country).trim()
          : existingSched?.location_country,
      salaryMin:
        body.salary_min !== undefined ? toNumOrNull(body.salary_min) : existingSched?.salary_min,
      salaryMax:
        body.salary_max !== undefined ? toNumOrNull(body.salary_max) : existingSched?.salary_max,
      salaryCurrency:
        body.salary_currency !== undefined
          ? String(body.salary_currency || 'INR').trim().toUpperCase()
          : existingSched?.salary_currency,
      flowmingoApplyUrl:
        rawApplyUrl !== undefined
          ? (rawApplyUrl ? sanitizeHttpUrl(rawApplyUrl) : '')
          : existingSched?.flowmingo_apply_url,
    }).catch(() => {})
  }

  let flowmingoResult: FlowmingoRoleSyncResult | undefined
  if (body.status && existingSched?.flowmingo_job_post_id) {
    const publish = body.status === 'Recruiting'
    const pubRes = await setFlowmingoJobPostPublished(
      existingSched.flowmingo_job_post_id,
      publish
    )
    await updateRoleFlowmingoInD1({
      roleId: body.recordId,
      syncStatus: pubRes.ok ? (publish ? 'published' : 'unpublished') : 'error',
      syncError: pubRes.ok ? null : pubRes.error || null,
    }).catch(() => {})
    flowmingoResult = {
      synced: true,
      published: pubRes.ok ? publish : false,
      projectId: existingSched.flowmingo_project_id,
      jobPostId: existingSched.flowmingo_job_post_id,
      error: pubRes.ok ? null : pubRes.error || null,
    }
  }

  if (body.sync_to_flowmingo === true) {
    const [{ data: roleRow }, latestSched, latestAsset] = await Promise.all([
      sb2.from('career_roles').select('*').eq('id', body.recordId).single(),
      getRoleScheduleFromD1(body.recordId).catch(() => existingSched),
      getRoleItAssetFromD1(body.recordId).catch(() => null),
    ])

    if (roleRow) {
      const roleTrack = roleRow.track === 'Full-Time' ? 'Full-Time' : 'Internship'
      const syncInput = {
        roleId: body.recordId,
        title: roleRow.title,
        track: roleTrack as 'Internship' | 'Full-Time',
        department: roleRow.department || '',
        duration: roleRow.duration || '',
        workplaceType: normalizeWorkplaceType(latestSched?.workplace_type),
        employmentType: normalizeEmploymentType(latestSched?.employment_type, roleTrack),
        locationCity: latestSched?.location_city || 'Lucknow',
        locationState: latestSched?.location_state || '',
        locationCountry: latestSched?.location_country || 'India',
        salaryMin: latestSched?.salary_min ?? (Number(roleRow.monthly_salary) || null),
        salaryMax: latestSched?.salary_max ?? (Number(roleRow.monthly_salary) || null),
        salaryCurrency: latestSched?.salary_currency || 'INR',
        compensationLabel: roleRow.compensation || '',
        dailyTargetHours: Number(roleRow.daily_target_hours) || 9,
        workingDaysPerMonth: Number(roleRow.working_days_per_month) || 26,
        workTimings: roleRow.work_timings || '',
        noticePeriodDays: Number(roleRow.notice_period_days) || 15,
        probationPeriodDays: latestSched?.probation_period_days ?? 0,
        highlights: roleRow.highlights || '',
        requirements: latestSched?.requirements || '',
        prerequisites: latestSched?.prerequisites || '',
        examInterviewMethod: latestSched?.exam_interview_method || '',
        r2ExamDate: latestSched?.r2_exam_date || '',
        r2ExamTime: latestSched?.r2_exam_time || '',
        r3InterviewDate: latestSched?.r3_interview_date || '',
        r3InterviewTime: latestSched?.r3_interview_time || '',
        r4HrDate: latestSched?.r4_hr_date || '',
        r4HrTime: latestSched?.r4_hr_time || '',
        casualLeaves: Number(roleRow.casual_leaves) || 0,
        holidayLeaves: Number(roleRow.holiday_leaves) || 0,
        medicalLeaves: Number(roleRow.medical_leaves) || 0,
        leaveClauses: roleRow.leave_clauses || '',
        itAssetTitle: latestAsset?.asset_title || '',
        termsConditions: roleRow.terms_conditions || '',
      }

      flowmingoResult = latestSched?.flowmingo_project_id
        ? await updateFlowmingoProject(latestSched.flowmingo_project_id, syncInput)
        : await createAndPublishFlowmingoRole(syncInput)

      await updateRoleFlowmingoInD1({
        roleId: body.recordId,
        projectId: flowmingoResult.projectId ?? latestSched?.flowmingo_project_id ?? null,
        jobPostId: flowmingoResult.jobPostId ?? latestSched?.flowmingo_job_post_id ?? null,
        syncStatus: flowmingoResult.published
          ? 'published'
          : flowmingoResult.synced
          ? 'synced'
          : 'error',
        syncError: flowmingoResult.error ?? null,
      }).catch(() => {})
    }
  }

  // Mirror full role career & recruiting metadata into shared Turso store (powers assessment.zivicnexus.com)
  if (
    body.it_asset_title !== undefined ||
    body.it_asset_description !== undefined ||
    body.it_asset_cost_inr !== undefined ||
    body.it_asset_collection_location !== undefined ||
    body.it_asset_collection_date !== undefined ||
    body.it_asset_collection_time !== undefined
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
      collectionTime:
        body.it_asset_collection_time !== undefined
          ? body.it_asset_collection_time
          : existingAsset?.collection_time,
    }).catch(() => {})
  }

  try {
    const [{ data: latestRole }, latestSchedForTurso, latestAssetForTurso] = await Promise.all([
      sb2.from('career_roles').select('*').eq('id', body.recordId).maybeSingle(),
      getRoleScheduleFromD1(body.recordId).catch(() => existingSched),
      getRoleItAssetFromD1(body.recordId).catch(() => null),
    ])
    if (latestRole) {
      const patchApplyUrl =
        body.flowmingo_apply_url !== undefined
          ? String(body.flowmingo_apply_url || '').trim()
          : undefined
      const applyUrlVal =
        patchApplyUrl !== undefined
          ? (patchApplyUrl ? sanitizeHttpUrl(patchApplyUrl) : '')
          : latestSchedForTurso?.flowmingo_apply_url || latestRole.flowmingo_apply_url || null
      await upsertHiringRoleInTurso({
        roleId: body.recordId,
        title: latestRole.title,
        track: latestRole.track === 'Full-Time' ? 'Full-Time' : 'Internship',
        department: latestRole.department || '',
        status: latestRole.status || 'Recruiting',
        flowmingoProjectId:
          flowmingoResult?.projectId ?? latestSchedForTurso?.flowmingo_project_id ?? null,
        flowmingoJobPostId:
          flowmingoResult?.jobPostId ?? latestSchedForTurso?.flowmingo_job_post_id ?? null,
        flowmingoApplyUrl: applyUrlVal,
        r1TestId: flowmingoResult?.r1TestId ?? null,
        r2TestId: flowmingoResult?.r2TestId ?? null,
        r3TestId: flowmingoResult?.r3TestId ?? null,
        location: latestRole.location || latestSchedForTurso?.joining_location || 'Lucknow',
        duration:
          latestRole.duration || (latestRole.track === 'Full-Time' ? 'Full-Time' : '3 – 6 Months'),
        compensation: latestRole.compensation || '',
        workTimings: latestRole.work_timings || '',
        highlights: latestRole.highlights || '',
        termsConditions: latestRole.terms_conditions || '',
        noticePeriodDays: latestRole.notice_period_days ?? null,
        monthlySalary: Number(latestRole.monthly_salary) || Number(latestSchedForTurso?.salary_min) || 0,
        casualLeaves: latestRole.casual_leaves ?? null,
        holidayLeaves: latestRole.holiday_leaves ?? null,
        medicalLeaves: latestRole.medical_leaves ?? null,
        leavesTotal: latestRole.leaves_total ?? null,
        leaveClauses: latestRole.leave_clauses || '',
        workplaceType: latestSchedForTurso?.workplace_type || '',
        locationCity: latestSchedForTurso?.location_city || 'Lucknow',
        locationState: latestSchedForTurso?.location_state || 'Uttar Pradesh',
        locationCountry: latestSchedForTurso?.location_country || 'India',
        examInterviewMethod: latestSchedForTurso?.exam_interview_method || '',
        examSyllabus: latestSchedForTurso?.exam_syllabus || '',
        r2ExamDate: latestSchedForTurso?.r2_exam_date || '',
        r2ExamTime: latestSchedForTurso?.r2_exam_time || '',
        r3InterviewDate: latestSchedForTurso?.r3_interview_date || '',
        r3InterviewTime: latestSchedForTurso?.r3_interview_time || '',
        r4HrDate: latestSchedForTurso?.r4_hr_date || '',
        r4HrTime: latestSchedForTurso?.r4_hr_time || '',
        r2MeetLink: latestSchedForTurso?.r2_meet_link || '',
        r3MeetLink: latestSchedForTurso?.r3_meet_link || '',
        r4MeetLink: latestSchedForTurso?.r4_meet_link || '',
        onboardingDate: latestSchedForTurso?.onboarding_date || '',
        onboardingTime: latestSchedForTurso?.onboarding_time || '',
        itAssetCollectionDate: latestAssetForTurso?.collection_date || '',
        itAssetCollectionTime: latestAssetForTurso?.collection_time || '',
        publishedOnCareers: true,
      })
    }
  } catch {
    // Non-fatal
  }

  bustCacheTags(CACHE_TAGS.CAREER_ROLES)
  return NextResponse.json({
    success: true,
    ...(flowmingoResult ? { flowmingo: flowmingoResult } : {}),
  })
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

  const url = new URL(request.url)
  const recordId = url.searchParams.get('recordId')?.trim()
  const qsProjectId = url.searchParams.get('flowmingoProjectId')?.trim() || null
  const qsJobPostId = url.searchParams.get('flowmingoJobPostId')?.trim() || null
  if (!recordId) return NextResponse.json({ error: 'recordId is required.' }, { status: 400 })

  // Case A: Flowmingo-only project (not stored in Supabase career_roles)
  if (recordId.startsWith('flowmingo:')) {
    const projectId = recordId.slice('flowmingo:'.length).trim() || qsProjectId
    const fm = await archiveFlowmingoProject({
      projectId,
      jobPostId: qsJobPostId,
    })
    if (projectId) {
      await deleteHiringRoleInTurso(projectId, projectId).catch(() => {})
    }
    bustCacheTags(CACHE_TAGS.CAREER_ROLES)
    if (!fm.ok) {
      return NextResponse.json(
        { error: fm.error || 'Could not archive project in Flowmingo.', flowmingo: fm },
        { status: 502 }
      )
    }
    return NextResponse.json({ success: true, flowmingo: fm })
  }

  // Case B: Normal HR Portal role (remove from Supabase 2, D1, Turso + archive/unpublish in Flowmingo)
  const [existingSched, tursoRoles] = await Promise.all([
    getRoleScheduleFromD1(recordId).catch(() => null),
    listHiringRolesFromTurso().catch(() => new Map()),
  ])
  const tursoRole = tursoRoles.get(recordId)
  const projectId =
    qsProjectId ||
    existingSched?.flowmingo_project_id ||
    tursoRole?.flowmingo_project_id ||
    null
  const jobPostId =
    qsJobPostId ||
    existingSched?.flowmingo_job_post_id ||
    tursoRole?.flowmingo_job_post_id ||
    null

  let fm: Awaited<ReturnType<typeof archiveFlowmingoProject>> | undefined
  if (projectId || jobPostId) {
    fm = await archiveFlowmingoProject({ projectId, jobPostId }).catch((err) => ({
      ok: false,
      archived: false,
      unpublished: false,
      projectId,
      jobPostId,
      error: err instanceof Error ? err.message : 'Flowmingo archive error',
    }))
  }

  const { error } = await sb2.from('career_roles').delete().eq('id', recordId)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  await Promise.all([
    deleteRoleScheduleInD1(recordId).catch(() => {}),
    deleteHiringRoleInTurso(recordId, projectId).catch(() => {}),
    deleteRoleItAssetInD1(recordId).catch(() => {}),
  ])
  bustCacheTags(CACHE_TAGS.CAREER_ROLES)
  return NextResponse.json({ success: true, ...(fm ? { flowmingo: fm } : {}) })
}
