// ============================================================
// Flowmingo ATS & Job Post Sync Adapter
// - Uses Flowmingo Integration API v1 (https://apis.flowmingo.ai/company/integration)
// - Automatically creates a Hiring Project + Job Post (with CV Evaluation)
//   and publishes/unpublishes it when roles are created/toggled/deleted in /company.
// ============================================================

const FLOWMINGO_BASE = 'https://apis.flowmingo.ai/company/integration'

export type FlowmingoWorkplaceType = 'Remote' | 'Hybrid' | 'On-site'
export type FlowmingoEmploymentType = 'Internship' | 'Full-time' | 'Part-time' | 'Contract'
export type FlowmingoAssessmentKind =
  | 'cv_evaluation'
  | 'skill_test'
  | 'technical_test'
  | 'ai_interview'
  | 'role_play'
  | 'showcase'

export interface FlowmingoRoleSyncInput {
  roleId: string
  title: string
  track: 'Internship' | 'Full-Time'
  department?: string
  duration?: string
  workplaceType: FlowmingoWorkplaceType
  employmentType: FlowmingoEmploymentType
  assessments?: FlowmingoAssessmentKind[]
  locationCity?: string
  locationState?: string
  locationCountry?: string
  salaryMin?: number | null
  salaryMax?: number | null
  salaryCurrency?: string
  compensationLabel?: string
  dailyTargetHours?: number
  workingDaysPerMonth?: number
  workTimings?: string
  noticePeriodDays?: number
  probationPeriodDays?: number
  highlights?: string
  requirements?: string
  prerequisites?: string
  examInterviewMethod?: string
  r2ExamDate?: string
  r2ExamTime?: string
  r3InterviewDate?: string
  r3InterviewTime?: string
  r4HrDate?: string
  r4HrTime?: string
  casualLeaves?: number
  holidayLeaves?: number
  medicalLeaves?: number
  leaveClauses?: string
  itAssetTitle?: string
  termsConditions?: string
}

export interface FlowmingoRoleSyncResult {
  synced: boolean
  published: boolean
  projectId?: string | null
  jobPostId?: string | null
  r1TestId?: string | null
  r2TestId?: string | null
  r3TestId?: string | null
  dashboardUrl?: string | null
  missingDetails?: string[] | null
  error?: string | null
}

function sanitizeTitle(text: string): string {
  return text.replace(/[<>]/g, '').replace(/\0/g, '').trim().slice(0, 255)
}

export const MANDATORY_HIRING_PROCESS_NOTICE = {
  title: 'Mandatory 4-Round Hiring Process & Selection Notice',
  rounds: [
    {
      round: 'Round 1',
      name: 'Automated CV & Profile Screening',
      detail: 'Reviewed automatically upon application submission.',
    },
    {
      round: 'Round 2',
      name: 'Online Assessment (Technical / Coding or MCQ)',
      detail: 'Role-specific technical, coding, or MCQ/practical evaluation depending on the job profile.',
    },
    {
      round: 'Round 3',
      name: 'AI Interview',
      detail: 'Structured online AI interview assessment.',
    },
    {
      round: 'Round 4',
      name: 'Final HR Interview (Zivic Nexus)',
      detail: 'Direct HR & culture-fit interview conducted by the Zivic Nexus team.',
    },
  ],
  selectionPolicy:
    'Important Notice: Due to high application volume, only shortlisted candidates are notified via email for each subsequent round. If you do not receive an email invitation for the next round, please consider your application not selected for the current hiring cycle.',
} as const

function formatRoundScheduleSuffix(date?: string, time?: string): string {
  const parts = [date?.trim(), time?.trim()].filter(Boolean)
  return parts.length > 0 ? ` — Scheduled: ${parts.join(' | ')}` : ''
}

export function buildFlowmingoJobDescription(input: FlowmingoRoleSyncInput): string {
  const sections: string[] = []

  const headerParts = [
    `Role: ${input.title} (${input.employmentType})`,
    input.department ? `Department: ${input.department}` : '',
    `Workplace: ${input.workplaceType}`,
    input.locationCity || input.locationCountry
      ? `Location: ${[input.locationCity, input.locationCountry].filter(Boolean).join(', ')}`
      : '',
    input.duration ? `Duration: ${input.duration}` : '',
    input.compensationLabel ? `Compensation: ${input.compensationLabel}` : '',
  ].filter(Boolean)

  sections.push(headerParts.join('\n'))

  if (input.highlights?.trim()) {
    sections.push(`Role Overview & Key Skills:\n${input.highlights.trim()}`)
  }

  if (input.requirements?.trim()) {
    sections.push(`Requirements:\n${input.requirements.trim()}`)
  }

  if (input.prerequisites?.trim()) {
    sections.push(`Prerequisites:\n${input.prerequisites.trim()}`)
  }

  const r2Schedule = formatRoundScheduleSuffix(input.r2ExamDate, input.r2ExamTime)
  const r3Schedule = formatRoundScheduleSuffix(input.r3InterviewDate, input.r3InterviewTime)
  const r4Schedule = formatRoundScheduleSuffix(input.r4HrDate, input.r4HrTime)
  const hiringProcessLines = [
    `Every role at Zivic Nexus follows a mandatory 4-round selection process:`,
    `• Round 1 — Automated CV & Profile Screening: Reviewed automatically upon application submission.`,
    `• Round 2 — Online Assessment (Technical / Coding or MCQ depending on job profile)${r2Schedule}${
      input.examInterviewMethod?.trim() ? ` [${input.examInterviewMethod.trim()}]` : ''
    }`,
    `• Round 3 — AI Interview${r3Schedule}`,
    `• Round 4 — Final HR Interview (Zivic Nexus)${r4Schedule}`,
    MANDATORY_HIRING_PROCESS_NOTICE.selectionPolicy,
  ]
  sections.push(`${MANDATORY_HIRING_PROCESS_NOTICE.title}:\n${hiringProcessLines.join('\n')}`)

  const scheduleLines = [
    input.workTimings?.trim() ? `Work Timings: ${input.workTimings.trim()}` : '',
    `Daily Target: ${input.dailyTargetHours ?? 9} hours/day · ${input.workingDaysPerMonth ?? 26} working days/month`,
    input.noticePeriodDays != null ? `Mandatory Notice Period: ${input.noticePeriodDays} days` : '',
    input.probationPeriodDays && input.probationPeriodDays > 0
      ? `Probation Period: ${input.probationPeriodDays} days`
      : '',
  ].filter(Boolean)

  if (scheduleLines.length > 0) {
    sections.push(`Schedule & Policy:\n${scheduleLines.join('\n')}`)
  }

  const totalLeaves =
    (input.casualLeaves ?? 0) + (input.holidayLeaves ?? 0) + (input.medicalLeaves ?? 0)
  if (totalLeaves > 0 || input.leaveClauses?.trim()) {
    const leaveText = [
      totalLeaves > 0
        ? `Leave Allowance: ${totalLeaves} total (${input.casualLeaves ?? 0} Casual, ${input.holidayLeaves ?? 0} Holiday, ${input.medicalLeaves ?? 0} Medical)`
        : '',
      input.leaveClauses?.trim() || '',
    ]
      .filter(Boolean)
      .join('\n')
    sections.push(`Leave Policy:\n${leaveText}`)
  }

  if (input.itAssetTitle?.trim()) {
    sections.push(`IT Assets: ${input.itAssetTitle.trim()} (subject to IT Asset Custody policy)`)
  }

  if (input.termsConditions?.trim()) {
    const rawTerms = input.termsConditions.trim()
    const compactTerms =
      rawTerms.length > 2000
        ? `${rawTerms.slice(0, 2000).trim()}...\n\nFull role terms & conditions apply and are accepted on https://company.zivicnexus.com/careers`
        : `${rawTerms}\n\nFull role details: https://company.zivicnexus.com/careers`
    sections.push(`Key Terms & Conditions:\n${compactTerms}`)
  } else {
    sections.push(`Full role terms & conditions apply via https://company.zivicnexus.com/careers`)
  }

  return sections.join('\n\n').replace(/\0/g, '').slice(0, 14500)
}

const INDIAN_CITY_TO_STATE: Record<string, string> = {
  lucknow: 'Uttar Pradesh',
  kanpur: 'Uttar Pradesh',
  noida: 'Uttar Pradesh',
  'greater noida': 'Uttar Pradesh',
  ghaziabad: 'Uttar Pradesh',
  agra: 'Uttar Pradesh',
  varanasi: 'Uttar Pradesh',
  prayagraj: 'Uttar Pradesh',
  allahabad: 'Uttar Pradesh',
  meerut: 'Uttar Pradesh',
  gorakhpur: 'Uttar Pradesh',
  delhi: 'Delhi',
  'new delhi': 'Delhi',
  mumbai: 'Maharashtra',
  pune: 'Maharashtra',
  nagpur: 'Maharashtra',
  thane: 'Maharashtra',
  'navi mumbai': 'Maharashtra',
  nashik: 'Maharashtra',
  bengaluru: 'Karnataka',
  bangalore: 'Karnataka',
  mysuru: 'Karnataka',
  mysore: 'Karnataka',
  hyderabad: 'Telangana',
  chennai: 'Tamil Nadu',
  coimbatore: 'Tamil Nadu',
  madurai: 'Tamil Nadu',
  kolkata: 'West Bengal',
  ahmedabad: 'Gujarat',
  surat: 'Gujarat',
  vadodara: 'Gujarat',
  rajkot: 'Gujarat',
  jaipur: 'Rajasthan',
  udaipur: 'Rajasthan',
  jodhpur: 'Rajasthan',
  gurugram: 'Haryana',
  gurgaon: 'Haryana',
  faridabad: 'Haryana',
  chandigarh: 'Chandigarh',
  mohali: 'Punjab',
  ludhiana: 'Punjab',
  amritsar: 'Punjab',
  bhopal: 'Madhya Pradesh',
  indore: 'Madhya Pradesh',
  patna: 'Bihar',
  ranchi: 'Jharkhand',
  bhubaneswar: 'Odisha',
  kochi: 'Kerala',
  thiruvananthapuram: 'Kerala',
  dehradun: 'Uttarakhand',
  guwahati: 'Assam',
  visakhapatnam: 'Andhra Pradesh',
  vijayawada: 'Andhra Pradesh',
  raipur: 'Chhattisgarh',
  panaji: 'Goa',
  srinagar: 'Jammu and Kashmir',
  jammu: 'Jammu and Kashmir',
  shimla: 'Himachal Pradesh',
}

function buildFlowmingoLocation(
  rawCity?: string,
  rawState?: string,
  rawCountry?: string
): Record<string, string> | null {
  const country = (rawCountry || '').trim()
  if (!country) return null

  let city = (rawCity || '').trim()
  let state = (rawState || '').trim()

  // Support "City, State" entered in the City field
  if (city.includes(',') && !state) {
    const parts = city.split(',').map((p) => p.trim()).filter(Boolean)
    if (parts.length >= 2) {
      city = parts[0]
      state = parts[1]
    }
  }

  if (!city) {
    return state ? { country, state } : { country }
  }

  if (!state && country.toLowerCase() === 'india') {
    state = INDIAN_CITY_TO_STATE[city.toLowerCase()] || ''
  }

  // Flowmingo requires `state` whenever `city` is provided
  if (!state) {
    state = city
  }

  return { country, state, city }
}

function buildJobPostBlock(input: FlowmingoRoleSyncInput): Record<string, unknown> {
  const minSal = Number(input.salaryMin ?? 0)
  const maxSal = Number(input.salaryMax ?? 0)

  let salary: Record<string, unknown> | null = null
  if (minSal > 0 || maxSal > 0) {
    const low = minSal > 0 ? minSal : maxSal
    const high = maxSal >= low ? maxSal : low
    salary = {
      min: low,
      max: high,
      currency: (input.salaryCurrency || 'INR').trim().toUpperCase(),
      period: 'monthly',
    }
  }

  const block: Record<string, unknown> = {
    workplace_types: [input.workplaceType],
    employment_types: [input.employmentType],
    salary,
    external_id: input.roleId,
  }

  const location = buildFlowmingoLocation(
    input.locationCity,
    input.locationState,
    input.locationCountry
  )
  if (location) {
    block.locations = [location]
  }

  return block
}

async function flowmingoRequest<T>(
  path: string,
  init?: RequestInit
): Promise<{ ok: boolean; status: number; body: T; rawText: string }> {
  const apiKey = process.env.FLOWMINGO_API_KEY?.trim() || ''
  if (!apiKey) {
    throw new Error('FLOWMINGO_API_KEY is not configured.')
  }

  const res = await fetch(`${FLOWMINGO_BASE}${path}`, {
    ...init,
    headers: {
      'X-API-Key': apiKey,
      Accept: 'application/json',
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init?.headers || {}),
    },
    cache: 'no-store',
  })

  const rawText = await res.text().catch(() => '')
  let body: unknown = {}
  if (rawText) {
    try {
      body = JSON.parse(rawText)
    } catch {
      body = { message: rawText }
    }
  }

  return { ok: res.ok, status: res.status, body: body as T, rawText }
}

export async function setFlowmingoJobPostPublished(
  jobPostId: string,
  publish: boolean
): Promise<{ ok: boolean; error?: string }> {
  const apiKey = process.env.FLOWMINGO_API_KEY?.trim() || ''
  if (!apiKey || !jobPostId.trim()) {
    return { ok: false, error: 'Missing Flowmingo API key or job post ID.' }
  }

  try {
    const action = publish ? 'publish' : 'unpublish'
    const res = await flowmingoRequest<{ message?: string }>(
      `/hiring/job-posts/${encodeURIComponent(jobPostId.trim())}/${action}/v1`,
      { method: 'POST' }
    )
    if (!res.ok) {
      return {
        ok: false,
        error: res.body?.message || `Flowmingo ${action} failed (${res.status})`,
      }
    }
    return { ok: true }
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Flowmingo network error',
    }
  }
}

export async function createAndPublishFlowmingoRole(
  input: FlowmingoRoleSyncInput
): Promise<FlowmingoRoleSyncResult> {
  const enabled = process.env.FLOWMINGO_AUTO_PUBLISH?.trim() !== '0'
  const apiKey = process.env.FLOWMINGO_API_KEY?.trim() || ''
  if (!enabled || !apiKey) {
    return {
      synced: false,
      published: false,
      error: !apiKey ? 'FLOWMINGO_API_KEY not configured' : 'FLOWMINGO_AUTO_PUBLISH=0',
    }
  }

  const safeTitle = sanitizeTitle(input.title)
  const description = buildFlowmingoJobDescription(input)
  const jobPost = buildJobPostBlock(input)
  const validKinds = new Set<FlowmingoAssessmentKind>([
    'cv_evaluation',
    'skill_test',
    'technical_test',
    'ai_interview',
    'role_play',
    'showcase',
  ])
  const requestedAssessments = Array.isArray(input.assessments) && input.assessments.length > 0
    ? input.assessments.filter((a) => validKinds.has(a))
    : (['cv_evaluation', 'skill_test', 'technical_test', 'ai_interview'] as FlowmingoAssessmentKind[])
  const assessments: FlowmingoAssessmentKind[] = Array.from(
    new Set<FlowmingoAssessmentKind>(['cv_evaluation', ...requestedAssessments])
  )

  try {
    const createRes = await flowmingoRequest<{
      id?: string
      job_post?: { id?: string; status?: string } | null
      missing_details?: string[] | null
      message?: string
      code?: string
    }>('/hiring/projects/v1', {
      method: 'POST',
      body: JSON.stringify({
        title: safeTitle,
        position: safeTitle,
        description,
        external_id: input.roleId,
        idempotency_key: `zn-role-${input.roleId}`,
        assessments,
        job_post: jobPost,
      }),
    })

    if (!createRes.ok && createRes.status !== 202) {
      return {
        synced: false,
        published: false,
        error:
          createRes.body?.message ||
          createRes.body?.code ||
          `Flowmingo create failed (${createRes.status})`,
      }
    }

    const projectId = createRes.body?.id || null
    const jobPostId = createRes.body?.job_post?.id || null
    const dashboardUrl = projectId
      ? `https://team.flowmingo.ai/company/hiring-project/${projectId}/job-post`
      : null

    let published = createRes.body?.job_post?.status === 'active'
    let publishError: string | null = null

    if (jobPostId) {
      const pub = await setFlowmingoJobPostPublished(jobPostId, true)
      if (pub.ok) {
        published = true
      } else {
        publishError = pub.error || null
      }
    }

    // Lookup auto-created assessment set IDs for R1 / R2 / R3 AI Interview
    let r1TestId: string | null = null
    let r2TestId: string | null = null
    let r3TestId: string | null = null
    if (projectId) {
      try {
        const setsRes = await flowmingoRequest<{
          data?: Array<{ id: string; assessment_type: string; project_ids?: string[] }>
        }>('/hiring/interview-sets/v1?limit=100')
        if (setsRes.ok && Array.isArray(setsRes.body?.data)) {
          const mine = setsRes.body.data.filter(
            (s) => Array.isArray(s.project_ids) && s.project_ids.includes(projectId)
          )
          r1TestId = mine.find((s) => s.assessment_type === 'skill_test')?.id ?? null
          r2TestId =
            mine.find((s) => s.assessment_type === 'technical_test')?.id ??
            mine.find((s) => s.assessment_type === 'showcase')?.id ??
            mine.find((s) => s.assessment_type === 'role_play')?.id ??
            null
          r3TestId = mine.find((s) => s.assessment_type === 'ai_interview')?.id ?? null
        }
      } catch {
        // Non-fatal
      }
    }

    return {
      synced: Boolean(projectId),
      published,
      projectId,
      jobPostId,
      r1TestId,
      r2TestId,
      r3TestId,
      dashboardUrl,
      missingDetails: createRes.body?.missing_details ?? null,
      error: publishError,
    }
  } catch (err) {
    return {
      synced: false,
      published: false,
      error: err instanceof Error ? err.message : 'Flowmingo network error',
    }
  }
}

export async function updateFlowmingoProject(
  projectId: string,
  input: FlowmingoRoleSyncInput
): Promise<FlowmingoRoleSyncResult> {
  const apiKey = process.env.FLOWMINGO_API_KEY?.trim() || ''
  if (!apiKey || !projectId.trim()) {
    return { synced: false, published: false, error: 'Missing API key or project ID.' }
  }

  const safeTitle = sanitizeTitle(input.title)
  const description = buildFlowmingoJobDescription(input)

  try {
    const res = await flowmingoRequest<{ message?: string; code?: string }>(
      `/hiring/projects/${encodeURIComponent(projectId.trim())}/update/v1`,
      {
        method: 'POST',
        body: JSON.stringify({
          title: safeTitle,
          position: safeTitle,
          description,
          job_post: {
            title: safeTitle,
            description,
          },
        }),
      }
    )

    if (!res.ok) {
      return {
        synced: false,
        published: false,
        projectId,
        error: res.body?.message || res.body?.code || `Flowmingo update failed (${res.status})`,
      }
    }

    return {
      synced: true,
      published: true,
      projectId,
      dashboardUrl: `https://team.flowmingo.ai/company/hiring-project/${projectId}/job-post`,
    }
  } catch (err) {
    return {
      synced: false,
      published: false,
      projectId,
      error: err instanceof Error ? err.message : 'Flowmingo network error',
    }
  }
}

export interface FlowmingoProjectSummary {
  id: string
  title: string
  position: string | null
  status: 'active' | 'draft' | 'archived' | string
  externalId: string | null
  candidates: number
  createdAt: string | null
  jobPostId: string | null
  jobPostStatus: string | null
  jobPostPublicState: string | null
  jobPostActive: boolean
  description: string | null
}

export async function listActiveFlowmingoProjects(): Promise<FlowmingoProjectSummary[]> {
  const apiKey = process.env.FLOWMINGO_API_KEY?.trim() || ''
  if (!apiKey) return []

  const [projRes, postsRes] = await Promise.all([
    flowmingoRequest<{
      data?: Array<{
        id: string
        title?: string
        external_id?: string | null
        candidates?: number
        created_at?: string | null
      }>
    }>('/hiring/projects/v1?limit=100'),
    flowmingoRequest<{
      data?: Array<{
        id: string
        title?: string
        status?: number | string
        com_project_id?: string | null
        external_id?: string | null
      }>
    }>('/hiring/job-posts/v1?limit=100').catch(() => ({
      ok: false,
      status: 500,
      body: { data: [] as Array<{ id: string; status?: number | string; com_project_id?: string | null }> },
      rawText: '',
    })),
  ])

  if (!projRes.ok || !Array.isArray(projRes.body?.data)) {
    return []
  }

  const postByProjectId = new Map<
    string,
    { id: string; status?: number | string; com_project_id?: string | null }
  >()
  if (Array.isArray(postsRes.body?.data)) {
    for (const jp of postsRes.body.data) {
      if (jp.com_project_id) {
        postByProjectId.set(jp.com_project_id, jp)
      }
    }
  }

  const list = projRes.body.data.slice(0, 30)
  const details = await Promise.all(
    list.map((p) =>
      flowmingoRequest<{
        id?: string
        title?: string
        position?: string | null
        status?: string
        description?: string | null
        external_id?: string | null
        created_at?: string | null
        job_post?: {
          id?: string
          status?: string
          public_state?: string
          description?: string | null
        } | null
      }>(`/hiring/projects/${encodeURIComponent(p.id)}/v1`)
        .then((res) => (res.ok ? res.body : null))
        .catch(() => null)
    )
  )

  const out: FlowmingoProjectSummary[] = []
  for (let i = 0; i < list.length; i++) {
    const p = list[i]
    const d = details[i]
    const status = String(d?.status || 'active').toLowerCase()
    if (status === 'archived') continue

    const jpList = postByProjectId.get(p.id)
    const jpStatusRaw = d?.job_post?.status ?? (jpList?.status === 1 ? 'active' : jpList?.status === 0 ? 'inactive' : null)
    const jobPostStatus = jpStatusRaw != null ? String(jpStatusRaw) : null
    const jobPostPublicState = d?.job_post?.public_state ? String(d.job_post.public_state) : null
    const jobPostActive =
      jobPostStatus === 'active' ||
      jobPostPublicState === 'on' ||
      jobPostPublicState === 'live' ||
      jpList?.status === 1

    out.push({
      id: p.id,
      title: String(d?.title || p.title || 'Untitled Project').trim(),
      position: d?.position ? String(d.position).trim() : null,
      status,
      externalId: d?.external_id ?? p.external_id ?? null,
      candidates: typeof p.candidates === 'number' ? p.candidates : 0,
      createdAt: d?.created_at ?? p.created_at ?? null,
      jobPostId: d?.job_post?.id ?? jpList?.id ?? null,
      jobPostStatus,
      jobPostPublicState,
      jobPostActive,
      description: d?.job_post?.description ?? d?.description ?? null,
    })
  }

  return out
}

export async function archiveFlowmingoProject(params: {
  projectId?: string | null
  jobPostId?: string | null
}): Promise<{
  ok: boolean
  archived: boolean
  unpublished: boolean
  projectId: string | null
  jobPostId: string | null
  error?: string
}> {
  const apiKey = process.env.FLOWMINGO_API_KEY?.trim() || ''
  const projectId = params.projectId?.trim() || null
  let jobPostId = params.jobPostId?.trim() || null

  if (!apiKey || (!projectId && !jobPostId)) {
    return {
      ok: false,
      archived: false,
      unpublished: false,
      projectId,
      jobPostId,
      error: !apiKey ? 'FLOWMINGO_API_KEY not configured' : 'Missing Flowmingo project/job post ID',
    }
  }

  // Discover jobPostId from project detail if missing
  if (projectId && !jobPostId) {
    try {
      const detail = await flowmingoRequest<{ job_post?: { id?: string } | null }>(
        `/hiring/projects/${encodeURIComponent(projectId)}/v1`
      )
      if (detail.ok && detail.body?.job_post?.id) {
        jobPostId = String(detail.body.job_post.id)
      }
    } catch {
      // Non-fatal
    }
  }

  let unpublished = false
  let archived = false
  const errors: string[] = []

  if (jobPostId) {
    const unpub = await setFlowmingoJobPostPublished(jobPostId, false)
    if (unpub.ok) {
      unpublished = true
    } else if (unpub.error) {
      errors.push(unpub.error)
    }
  }

  if (projectId) {
    try {
      const archRes = await flowmingoRequest<{ message?: string; code?: string }>(
        `/hiring/projects/${encodeURIComponent(projectId)}/status/v1`,
        {
          method: 'POST',
          body: JSON.stringify({ status: 'archived' }),
        }
      )
      if (archRes.ok) {
        archived = true
      } else {
        errors.push(
          archRes.body?.message || archRes.body?.code || `Flowmingo archive failed (${archRes.status})`
        )
      }
    } catch (err) {
      errors.push(err instanceof Error ? err.message : 'Flowmingo archive network error')
    }
  }

  return {
    ok: archived || unpublished,
    archived,
    unpublished,
    projectId,
    jobPostId,
    ...(errors.length > 0 ? { error: errors.join(' | ') } : {}),
  }
}
