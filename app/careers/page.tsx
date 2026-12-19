import type { Metadata } from 'next'
import Link from 'next/link'
import {
  ArrowRight,
  Briefcase,
  Building2,
  Calendar,
  CheckCircle2,
  Clock,
  ExternalLink,
  GraduationCap,
  MapPin,
  ShieldAlert,
  Sparkles,
} from 'lucide-react'
import { getSupabase2Admin } from '@/lib/supabase/admin2'
import { listRoleSchedulesFromD1 } from '@/lib/offers-d1'
import { listHiringRolesFromTurso } from '@/lib/turso-recruiting'
import { MANDATORY_HIRING_PROCESS_NOTICE } from '@/lib/flowmingo'

export const revalidate = 120

export const metadata: Metadata = {
  title: 'Careers & Internships — Zivic Nexus',
  description:
    'Join Zivic Nexus in Lucknow or remotely. Apply for Internships and Full-Time roles in Digital Marketing, Web Development, Sales, HR, and Operations.',
}

interface CareerRoleCard {
  id: string
  title: string
  track: 'Internship' | 'Full-Time'
  department: string
  mode: string
  duration: string
  compensation: string
  workTimings: string
  highlights: string
  termsConditions: string
  leavesPerWeek: number | null
  leavesPerMonth: number | null
  leavesPerYear: number | null
  leavesTotal: number | null
  casualLeaves: number | null
  holidayLeaves: number | null
  medicalLeaves: number | null
  leaveClauses: string
  noticePeriodDays: number | null
  monthlySalary: number
  city: string
  state: string
  country: string
  flowmingoApplyUrl: string
  examInterviewMethod: string
  r2ExamDate: string
  r2ExamTime: string
  r3InterviewDate: string
  r3InterviewTime: string
  r4HrDate: string
  r4HrTime: string
}

async function fetchActiveCareerRoles(): Promise<CareerRoleCard[]> {
  const sb2 = getSupabase2Admin()
  if (!sb2) return []

  try {
    const [rolesRes, scheduleMap, tursoRoleMap] = await Promise.all([
      sb2
        .from('career_roles')
        .select('*')
        .eq('status', 'Recruiting')
        .order('created_at', { ascending: true }),
      listRoleSchedulesFromD1().catch(() => new Map()),
      listHiringRolesFromTurso().catch(() => new Map()),
    ])

    if (rolesRes.error || !Array.isArray(rolesRes.data)) {
      return []
    }

    return rolesRes.data.map((r: any) => {
      const track: 'Internship' | 'Full-Time' =
        r.track === 'Full-Time' ? 'Full-Time' : 'Internship'
      const dept = String(r.department || '').trim()
      const sched = scheduleMap.get(r.id)
      const tursoRole = tursoRoleMap.get(r.id)
      const applyUrl = String(
        tursoRole?.flowmingo_apply_url || sched?.flowmingo_apply_url || r.flowmingo_apply_url || ''
      ).trim()

      return {
        id: r.id,
        title: r.title,
        track,
        department: dept && dept.toLowerCase() !== 'general' ? dept : '',
        mode: r.location || sched?.joining_location || 'Lucknow',
        duration: r.duration || (track === 'Full-Time' ? 'Full-Time' : '3 – 6 Months'),
        compensation: r.compensation || '',
        workTimings: r.work_timings || '',
        highlights: r.highlights || '',
        termsConditions: r.terms_conditions || '',
        leavesPerWeek: r.leaves_per_week ?? null,
        leavesPerMonth: r.leaves_per_month ?? null,
        leavesPerYear: r.leaves_per_year ?? null,
        leavesTotal: r.leaves_total ?? null,
        casualLeaves: r.casual_leaves ?? null,
        holidayLeaves: r.holiday_leaves ?? null,
        medicalLeaves: r.medical_leaves ?? null,
        leaveClauses: r.leave_clauses || '',
        noticePeriodDays: r.notice_period_days ?? null,
        monthlySalary: Number(r.monthly_salary) || Number(sched?.salary_min) || 0,
        city: (sched?.location_city || 'Lucknow').trim(),
        state: (sched?.location_state || 'Uttar Pradesh').trim(),
        country: (sched?.location_country || 'India').trim(),
        flowmingoApplyUrl: applyUrl,
        examInterviewMethod: (sched?.exam_interview_method || '').trim(),
        r2ExamDate: (sched?.r2_exam_date || '').trim(),
        r2ExamTime: (sched?.r2_exam_time || '').trim(),
        r3InterviewDate: (sched?.r3_interview_date || '').trim(),
        r3InterviewTime: (sched?.r3_interview_time || '').trim(),
        r4HrDate: (sched?.r4_hr_date || '').trim(),
        r4HrTime: (sched?.r4_hr_time || '').trim(),
      }
    })
  } catch (err) {
    console.warn('[CareersPage] Failed to fetch active roles:', err)
    return []
  }
}

export default async function CareersPage() {
  const allRoles = await fetchActiveCareerRoles()
  const internshipRoles = allRoles.filter((r) => r.track === 'Internship')
  const fullTimeRoles = allRoles.filter((r) => r.track === 'Full-Time')
  const fallbackFlowmingoUrl =
    process.env.NEXT_PUBLIC_FLOWMINGO_CAREERS_URL?.trim() || ''

  // Google for Jobs (JobPosting JSON-LD Structured Data)
  const todayIso = new Date().toISOString().slice(0, 10)
  const validThroughIso = new Date(Date.now() + 60 * 24 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10)

  const mandatoryProcessSummary = [
    MANDATORY_HIRING_PROCESS_NOTICE.title,
    ...MANDATORY_HIRING_PROCESS_NOTICE.rounds.map(
      (item) => `${item.round} (${item.name}): ${item.detail}`
    ),
    MANDATORY_HIRING_PROCESS_NOTICE.selectionPolicy,
  ].join('\n')

  const jobPostingJsonLd = allRoles.map((role) => {
    const isRemote = /remote|work from home|wfh/i.test(role.mode)
    const roundScheduleText = [
      role.r2ExamDate || role.r2ExamTime
        ? `Round 2 Schedule: ${[role.r2ExamDate, role.r2ExamTime].filter(Boolean).join(' | ')}`
        : '',
      role.r3InterviewDate || role.r3InterviewTime
        ? `Round 3 AI Interview Schedule: ${[role.r3InterviewDate, role.r3InterviewTime].filter(Boolean).join(' | ')}`
        : '',
      role.r4HrDate || role.r4HrTime
        ? `Round 4 HR Interview Schedule: ${[role.r4HrDate, role.r4HrTime].filter(Boolean).join(' | ')}`
        : '',
    ]
      .filter(Boolean)
      .join('\n')
    return {
      '@context': 'https://schema.org/',
      '@type': 'JobPosting',
      title: role.title,
      description:
        [role.highlights, roundScheduleText, mandatoryProcessSummary, role.termsConditions]
          .filter(Boolean)
          .join('\n\n') || `${role.title} (${role.track}) at Zivic Nexus.`,
      datePosted: todayIso,
      validThrough: validThroughIso,
      employmentType: role.track === 'Full-Time' ? 'FULL_TIME' : 'INTERN',
      hiringOrganization: {
        '@type': 'Organization',
        name: 'Zivic Nexus',
        sameAs: 'https://zivicnexus.com',
        logo: 'https://company.zivicnexus.com/logo2.png',
      },
      jobLocation: {
        '@type': 'Place',
        address: {
          '@type': 'PostalAddress',
          addressLocality: role.city || 'Lucknow',
          addressRegion: role.state || 'Uttar Pradesh',
          addressCountry: role.country || 'IN',
        },
      },
      ...(isRemote
        ? {
            jobLocationType: 'TELECOMMUTE',
            applicantLocationRequirements: { '@type': 'Country', name: 'India' },
          }
        : {}),
      ...(role.monthlySalary > 0
        ? {
            baseSalary: {
              '@type': 'MonetaryAmount',
              currency: 'INR',
              value: {
                '@type': 'QuantitativeValue',
                value: role.monthlySalary,
                unitText: 'MONTH',
              },
            },
          }
        : {}),
      directApply: true,
    }
  })

  return (
    <div className="min-h-screen bg-zinc-50 text-zinc-900 dark:bg-[#09090b] dark:text-zinc-100 flex flex-col">
      {jobPostingJsonLd.length > 0 && (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(jobPostingJsonLd) }}
        />
      )}

      {/* Top Navigation */}
      <header className="sticky top-0 z-30 border-b border-zinc-200/80 bg-white/90 backdrop-blur-md dark:border-zinc-800/80 dark:bg-[#09090b]/90">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <a
              href="https://zivicnexus.com"
              className="flex items-center gap-2.5 font-bold tracking-tight"
            >
              <img
                src="/logo2.png"
                alt="Zivic Nexus"
                className="h-8 w-auto object-contain"
              />
              <span className="text-base sm:text-lg font-extrabold text-zinc-900 dark:text-white">
                Zivic Nexus
              </span>
            </a>
            <span className="hidden sm:inline-flex items-center rounded-full border border-orange-500/30 bg-orange-500/10 px-2.5 py-0.5 text-[11px] font-bold text-orange-600 dark:text-orange-400">
              Careers &amp; Internships
            </span>
          </div>

          <div className="flex items-center gap-2 sm:gap-3">
            <a
              href="https://zivicnexus.com"
              className="hidden sm:inline-flex items-center rounded-lg px-3 py-1.5 text-xs font-semibold text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white transition"
            >
              Main Website
            </a>
            <Link
              href="/login"
              className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-red-600 to-orange-500 px-3.5 py-2 text-xs font-bold text-white shadow-sm hover:from-red-700 hover:to-orange-600 transition"
            >
              <Building2 className="h-3.5 w-3.5" />
              <span>Staff Portal Sign In</span>
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6 sm:py-12">
        {/* Hero Banner */}
        <section className="relative overflow-hidden rounded-3xl bg-[#0a0a0c] px-6 py-12 sm:px-10 sm:py-16 text-white shadow-2xl border border-orange-500/20">
          <div
            className="pointer-events-none absolute -top-24 -left-24 h-80 w-80 rounded-full opacity-35 blur-[110px]"
            style={{ background: 'radial-gradient(circle, #dc2626 0%, transparent 70%)' }}
          />
          <div
            className="pointer-events-none absolute -bottom-24 -right-24 h-80 w-80 rounded-full opacity-30 blur-[110px]"
            style={{ background: 'radial-gradient(circle, #f97316 0%, transparent 70%)' }}
          />

          <div className="relative z-10 flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
            <div className="max-w-2xl">
              <div className="inline-flex items-center gap-2 rounded-full border border-orange-500/30 bg-white/[0.06] px-3.5 py-1 text-xs font-semibold uppercase tracking-widest text-orange-300 mb-4">
                <Sparkles className="h-3.5 w-3.5 text-orange-400" />
                We&apos;re Hiring — Interns &amp; Full-Time
              </div>
              <h1 className="text-3xl sm:text-5xl font-extrabold tracking-tight leading-tight">
                Build Your Career at{' '}
                <span className="bg-gradient-to-r from-red-500 via-orange-400 to-amber-300 bg-clip-text text-transparent">
                  Zivic Nexus
                </span>
              </h1>
              <p className="mt-4 text-sm sm:text-base text-white/70 leading-relaxed">
                Join a fast-moving team transforming B2B services, digital marketing, and solid
                waste management across India. Explore our open roles below and submit your
                application directly — our HR team reviews every applicant.
              </p>
              <div className="mt-6 flex flex-wrap gap-3">
                <a
                  href="#open-roles"
                  className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-red-600 via-orange-600 to-orange-500 px-5 py-3 text-sm font-bold text-white shadow-lg shadow-orange-600/30 hover:from-red-700 hover:to-orange-600 transition-all"
                >
                  <span>Explore Open Roles</span>
                  <ArrowRight className="h-4 w-4" />
                </a>
              </div>
            </div>

            {/* Staff portal shortcut */}
            <div className="rounded-2xl border border-white/10 bg-white/[0.05] p-4 sm:p-5 backdrop-blur-md lg:max-w-xs w-full">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-orange-300 mb-1.5">
                <Building2 className="h-4 w-4" />
                Already on the Team?
              </div>
              <p className="text-xs text-white/65 mb-3">
                Current Zivic Nexus employees &amp; onboarded interns can sign into the Unified Staff
                Portal.
              </p>
              <Link
                href="/login"
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-orange-400/40 bg-orange-500/15 px-4 py-2.5 text-xs font-bold text-orange-200 hover:bg-orange-500/25 transition-all"
              >
                <span>Go to Staff Portal</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
          </div>
        </section>

        {/* Mandatory 4-Round Hiring Process & Selection Notice */}
        <section className="mt-8 rounded-2xl border border-amber-300/80 dark:border-amber-500/30 bg-amber-50/70 dark:bg-amber-950/20 p-5 sm:p-6 shadow-sm">
          <div className="flex flex-wrap items-center gap-2.5 mb-3">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-amber-500/15 text-amber-700 dark:text-amber-300">
              <ShieldAlert className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-sm sm:text-base font-extrabold tracking-tight text-zinc-900 dark:text-white">
                {MANDATORY_HIRING_PROCESS_NOTICE.title}
              </h2>
              <p className="text-[11px] font-medium text-amber-800 dark:text-amber-300/90">
                Applies to all Internship and Full-Time openings at Zivic Nexus
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            {MANDATORY_HIRING_PROCESS_NOTICE.rounds.map((item) => (
              <div
                key={item.round}
                className="rounded-xl border border-amber-200/80 dark:border-zinc-800 bg-white/90 dark:bg-zinc-900/80 p-3"
              >
                <div className="text-[10px] font-extrabold uppercase tracking-wider text-orange-600 dark:text-orange-400">
                  {item.round}
                </div>
                <div className="mt-0.5 text-xs font-bold text-zinc-900 dark:text-white">
                  {item.name}
                </div>
                <p className="mt-1 text-[11px] text-zinc-600 dark:text-zinc-400 leading-snug">
                  {item.detail}
                </p>
              </div>
            ))}
          </div>

          <p className="mt-3.5 rounded-xl border border-amber-300/60 dark:border-amber-500/25 bg-white/80 dark:bg-zinc-950/60 px-3.5 py-2.5 text-xs text-zinc-700 dark:text-zinc-300 leading-relaxed">
            <strong className="text-amber-800 dark:text-amber-300">Mandatory Notice: </strong>
            Due to high application volume, only shortlisted candidates are notified via email for each subsequent round.{' '}
            <strong>
              If you do not receive an email invitation for the next round, please consider your application not selected for the current hiring cycle.
            </strong>
          </p>
        </section>

        {/* Open Roles: Internships & Full-Time */}
        <section id="open-roles" className="mt-12 space-y-10">
          {/* Internships Track */}
          <div>
            <div className="flex items-center gap-3 mb-5">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-red-600 to-orange-500 text-white shadow-md">
                <GraduationCap className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-xl sm:text-2xl font-extrabold tracking-tight">
                  Internship Tracks
                </h2>
                <p className="text-xs sm:text-sm text-gray-500 dark:text-gray-400">
                  Hands-on experience, mentorship, completion certificate &amp; PPO opportunities
                </p>
              </div>
            </div>

            {internshipRoles.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-orange-200 dark:border-orange-500/25 bg-white/70 dark:bg-zinc-900/50 p-6 text-center text-sm text-gray-500 dark:text-gray-400">
                No open internship roles at the moment — check back soon for upcoming cohorts.
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {internshipRoles.map((role) => {
                  const applyHref = role.flowmingoApplyUrl || fallbackFlowmingoUrl
                  return (
                    <div
                      key={role.id || role.title}
                      className="group rounded-2xl border border-orange-200/70 dark:border-orange-500/20 bg-white dark:bg-zinc-900/90 p-5 shadow-sm hover:border-orange-500/60 hover:shadow-md transition-all"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <span className="inline-flex items-center rounded-full bg-orange-50 dark:bg-orange-500/15 px-2.5 py-0.5 text-[11px] font-bold text-orange-700 dark:text-orange-300 border border-orange-200/70 dark:border-orange-500/30">
                          {role.department || 'Internship'}
                        </span>
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-gray-500 dark:text-gray-400">
                          <Clock className="h-3.5 w-3.5 text-orange-500" />
                          {role.duration}
                        </span>
                      </div>
                      <h3 className="mt-3 text-base sm:text-lg font-bold text-gray-900 dark:text-white group-hover:text-orange-600 dark:group-hover:text-orange-400 transition-colors">
                        {role.title}
                      </h3>
                      {role.highlights && (
                        <p className="mt-1.5 text-xs sm:text-sm text-gray-600 dark:text-gray-400">
                          {role.highlights}
                        </p>
                      )}
                      {(role.compensation || role.workTimings || (role.noticePeriodDays != null && role.noticePeriodDays > 0)) && (
                        <div className="mt-3 flex flex-wrap gap-2 text-[11px] font-medium">
                          {role.compensation && (
                            <span className="inline-flex items-center rounded-lg bg-emerald-50 dark:bg-emerald-500/15 px-2.5 py-1 text-emerald-700 dark:text-emerald-300 border border-emerald-200/70 dark:border-emerald-500/30">
                              {role.compensation}
                            </span>
                          )}
                          {role.workTimings && (
                            <span className="inline-flex items-center gap-1 rounded-lg bg-gray-100 dark:bg-zinc-800 px-2.5 py-1 text-gray-700 dark:text-gray-300">
                              <Clock className="h-3 w-3 text-orange-500" />
                              {role.workTimings}
                            </span>
                          )}
                          {role.noticePeriodDays != null && role.noticePeriodDays > 0 && (
                            <span className="inline-flex items-center rounded-lg bg-amber-50 dark:bg-amber-500/15 px-2.5 py-1 text-amber-700 dark:text-amber-300 border border-amber-200/70 dark:border-amber-500/30">
                              Mandatory Notice: {role.noticePeriodDays} Days
                            </span>
                          )}
                        </div>
                      )}
                      {(role.r2ExamDate ||
                        role.r2ExamTime ||
                        role.r3InterviewDate ||
                        role.r3InterviewTime ||
                        role.r4HrDate ||
                        role.r4HrTime) && (
                        <div className="mt-3 rounded-xl border border-sky-200/80 dark:border-sky-500/25 bg-sky-50/70 dark:bg-sky-950/20 px-3 py-2.5 text-[11px] space-y-1">
                          <div className="flex items-center gap-1.5 font-bold text-sky-800 dark:text-sky-300">
                            <Calendar className="h-3.5 w-3.5" />
                            <span>Examination &amp; Interview Schedule (R1 CV Auto-Reviewed)</span>
                          </div>
                          {(role.r2ExamDate || role.r2ExamTime) && (
                            <p className="text-zinc-700 dark:text-zinc-300">
                              <strong>Round 2 (Assessment):</strong>{' '}
                              {[role.r2ExamDate, role.r2ExamTime].filter(Boolean).join(' · ')}
                              {role.examInterviewMethod ? ` (${role.examInterviewMethod})` : ''}
                            </p>
                          )}
                          {(role.r3InterviewDate || role.r3InterviewTime) && (
                            <p className="text-zinc-700 dark:text-zinc-300">
                              <strong>Round 3 (AI Interview):</strong>{' '}
                              {[role.r3InterviewDate, role.r3InterviewTime].filter(Boolean).join(' · ')}
                            </p>
                          )}
                          {(role.r4HrDate || role.r4HrTime) && (
                            <p className="text-zinc-700 dark:text-zinc-300">
                              <strong>Round 4 (Zivic Nexus HR Interview):</strong>{' '}
                              {[role.r4HrDate, role.r4HrTime].filter(Boolean).join(' · ')}
                            </p>
                          )}
                        </div>
                      )}
                      {(role.termsConditions ||
                        role.leaveClauses ||
                        role.leavesPerWeek != null ||
                        role.leavesPerMonth != null ||
                        role.leavesPerYear != null ||
                        role.leavesTotal != null ||
                        role.casualLeaves != null ||
                        role.holidayLeaves != null ||
                        role.medicalLeaves != null) && (
                        <details className="mt-3 rounded-xl border border-gray-100 dark:border-zinc-800 bg-gray-50/70 dark:bg-zinc-950/60 px-3 py-2 text-xs">
                          <summary className="cursor-pointer font-semibold text-gray-700 dark:text-gray-300 select-none">
                            View Leave Policy &amp; Terms &amp; Conditions
                          </summary>
                          <div className="mt-2 space-y-2 text-gray-600 dark:text-gray-400 leading-relaxed">
                            {(role.casualLeaves != null ||
                              role.holidayLeaves != null ||
                              role.medicalLeaves != null ||
                              role.leavesTotal != null) && (
                              <div className="flex flex-wrap gap-1.5">
                                {role.casualLeaves != null && (
                                  <span className="rounded-md bg-orange-50 dark:bg-orange-500/15 px-2 py-0.5 text-[11px] font-semibold text-orange-700 dark:text-orange-300">
                                    {role.casualLeaves} Casual
                                  </span>
                                )}
                                {role.holidayLeaves != null && (
                                  <span className="rounded-md bg-emerald-50 dark:bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                                    {role.holidayLeaves} Holiday
                                  </span>
                                )}
                                {role.medicalLeaves != null && (
                                  <span className="rounded-md bg-red-50 dark:bg-red-500/15 px-2 py-0.5 text-[11px] font-semibold text-red-700 dark:text-red-300">
                                    {role.medicalLeaves} Medical
                                  </span>
                                )}
                                {role.leavesTotal != null && (
                                  <span className="rounded-md bg-indigo-50 dark:bg-indigo-500/15 px-2 py-0.5 text-[11px] font-semibold text-indigo-700 dark:text-indigo-300">
                                    {role.leavesTotal} Total Leaves
                                  </span>
                                )}
                              </div>
                            )}
                            {role.leaveClauses && (
                              <p className="whitespace-pre-line">
                                <strong className="text-gray-800 dark:text-gray-200">
                                  Leave Clauses:{' '}
                                </strong>
                                {role.leaveClauses}
                              </p>
                            )}
                            {role.termsConditions && (
                              <p className="whitespace-pre-line">
                                <strong className="text-gray-800 dark:text-gray-200">
                                  Terms &amp; Conditions:{' '}
                                </strong>
                                {role.termsConditions}
                              </p>
                            )}
                          </div>
                        </details>
                      )}
                      <div className="mt-4 flex items-center justify-between pt-3 border-t border-gray-100 dark:border-zinc-800">
                        <span className="inline-flex items-center gap-1 text-xs text-gray-500 dark:text-gray-400">
                          <MapPin className="h-3.5 w-3.5 text-red-500" />
                          {role.mode}
                        </span>
                        {applyHref ? (
                          <a
                            href={applyHref}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-red-600 to-orange-500 px-3.5 py-1.5 text-xs font-bold text-white shadow-sm hover:from-red-700 hover:to-orange-600 transition-all"
                          >
                            Apply for Internship <ExternalLink className="h-3.5 w-3.5" />
                          </a>
                        ) : (
                          <span className="text-xs font-medium text-gray-400">
                            Apply link coming soon
                          </span>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </div>

          {/* Full-Time Track */}
          <div>
            <div className="flex items-center gap-3 mb-5">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-zinc-900 to-red-700 text-white shadow-md">
                <Briefcase className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-xl sm:text-2xl font-extrabold tracking-tight">
                  Full-Time Roles
                </h2>
                <p className="text-xs sm:text-sm text-gray-500 dark:text-gray-400">
                  Core roles for builders ready to own real outcomes at Zivic Nexus
                </p>
              </div>
            </div>

            {fullTimeRoles.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-gray-200 dark:border-zinc-800 bg-white/70 dark:bg-zinc-900/50 p-6 text-center text-sm text-gray-500 dark:text-gray-400">
                No open full-time roles at the moment — check back soon for new openings.
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {fullTimeRoles.map((role) => {
                  const applyHref = role.flowmingoApplyUrl || fallbackFlowmingoUrl
                  return (
                    <div
                      key={role.id || role.title}
                      className="group rounded-2xl border border-gray-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/90 p-5 shadow-sm hover:border-red-500/60 hover:shadow-md transition-all"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <span className="inline-flex items-center rounded-full bg-red-50 dark:bg-red-500/15 px-2.5 py-0.5 text-[11px] font-bold text-red-700 dark:text-red-300 border border-red-200/70 dark:border-red-500/30">
                          {role.department || 'Full-Time'}
                        </span>
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-gray-500 dark:text-gray-400">
                          <CheckCircle2 className="h-3.5 w-3.5 text-red-500" />
                          {role.duration}
                        </span>
                      </div>
                      <h3 className="mt-3 text-base sm:text-lg font-bold text-gray-900 dark:text-white group-hover:text-red-600 dark:group-hover:text-orange-400 transition-colors">
                        {role.title}
                      </h3>
                      {role.highlights && (
                        <p className="mt-1.5 text-xs sm:text-sm text-gray-600 dark:text-gray-400">
                          {role.highlights}
                        </p>
                      )}
                      {(role.compensation || role.workTimings || (role.noticePeriodDays != null && role.noticePeriodDays > 0)) && (
                        <div className="mt-3 flex flex-wrap gap-2 text-[11px] font-medium">
                          {role.compensation && (
                            <span className="inline-flex items-center rounded-lg bg-emerald-50 dark:bg-emerald-500/15 px-2.5 py-1 text-emerald-700 dark:text-emerald-300 border border-emerald-200/70 dark:border-emerald-500/30">
                              {role.compensation}
                            </span>
                          )}
                          {role.workTimings && (
                            <span className="inline-flex items-center gap-1 rounded-lg bg-gray-100 dark:bg-zinc-800 px-2.5 py-1 text-gray-700 dark:text-gray-300">
                              <Clock className="h-3 w-3 text-orange-500" />
                              {role.workTimings}
                            </span>
                          )}
                          {role.noticePeriodDays != null && role.noticePeriodDays > 0 && (
                            <span className="inline-flex items-center rounded-lg bg-amber-50 dark:bg-amber-500/15 px-2.5 py-1 text-amber-700 dark:text-amber-300 border border-amber-200/70 dark:border-amber-500/30">
                              Mandatory Notice: {role.noticePeriodDays} Days
                            </span>
                          )}
                        </div>
                      )}
                      {(role.r2ExamDate ||
                        role.r2ExamTime ||
                        role.r3InterviewDate ||
                        role.r3InterviewTime ||
                        role.r4HrDate ||
                        role.r4HrTime) && (
                        <div className="mt-3 rounded-xl border border-sky-200/80 dark:border-sky-500/25 bg-sky-50/70 dark:bg-sky-950/20 px-3 py-2.5 text-[11px] space-y-1">
                          <div className="flex items-center gap-1.5 font-bold text-sky-800 dark:text-sky-300">
                            <Calendar className="h-3.5 w-3.5" />
                            <span>Examination &amp; Interview Schedule (R1 CV Auto-Reviewed)</span>
                          </div>
                          {(role.r2ExamDate || role.r2ExamTime) && (
                            <p className="text-zinc-700 dark:text-zinc-300">
                              <strong>Round 2 (Assessment):</strong>{' '}
                              {[role.r2ExamDate, role.r2ExamTime].filter(Boolean).join(' · ')}
                              {role.examInterviewMethod ? ` (${role.examInterviewMethod})` : ''}
                            </p>
                          )}
                          {(role.r3InterviewDate || role.r3InterviewTime) && (
                            <p className="text-zinc-700 dark:text-zinc-300">
                              <strong>Round 3 (AI Interview):</strong>{' '}
                              {[role.r3InterviewDate, role.r3InterviewTime].filter(Boolean).join(' · ')}
                            </p>
                          )}
                          {(role.r4HrDate || role.r4HrTime) && (
                            <p className="text-zinc-700 dark:text-zinc-300">
                              <strong>Round 4 (Zivic Nexus HR Interview):</strong>{' '}
                              {[role.r4HrDate, role.r4HrTime].filter(Boolean).join(' · ')}
                            </p>
                          )}
                        </div>
                      )}
                      {(role.termsConditions ||
                        role.leaveClauses ||
                        role.leavesPerWeek != null ||
                        role.leavesPerMonth != null ||
                        role.leavesPerYear != null ||
                        role.leavesTotal != null ||
                        role.casualLeaves != null ||
                        role.holidayLeaves != null ||
                        role.medicalLeaves != null) && (
                        <details className="mt-3 rounded-xl border border-gray-100 dark:border-zinc-800 bg-gray-50/70 dark:bg-zinc-950/60 px-3 py-2 text-xs">
                          <summary className="cursor-pointer font-semibold text-gray-700 dark:text-gray-300 select-none">
                            View Leave Policy &amp; Terms &amp; Conditions
                          </summary>
                          <div className="mt-2 space-y-2 text-gray-600 dark:text-gray-400 leading-relaxed">
                            {(role.casualLeaves != null ||
                              role.holidayLeaves != null ||
                              role.medicalLeaves != null ||
                              role.leavesTotal != null) && (
                              <div className="flex flex-wrap gap-1.5">
                                {role.casualLeaves != null && (
                                  <span className="rounded-md bg-orange-50 dark:bg-orange-500/15 px-2 py-0.5 text-[11px] font-semibold text-orange-700 dark:text-orange-300">
                                    {role.casualLeaves} Casual
                                  </span>
                                )}
                                {role.holidayLeaves != null && (
                                  <span className="rounded-md bg-emerald-50 dark:bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                                    {role.holidayLeaves} Holiday
                                  </span>
                                )}
                                {role.medicalLeaves != null && (
                                  <span className="rounded-md bg-red-50 dark:bg-red-500/15 px-2 py-0.5 text-[11px] font-semibold text-red-700 dark:text-red-300">
                                    {role.medicalLeaves} Medical
                                  </span>
                                )}
                                {role.leavesTotal != null && (
                                  <span className="rounded-md bg-indigo-50 dark:bg-indigo-500/15 px-2 py-0.5 text-[11px] font-semibold text-indigo-700 dark:text-indigo-300">
                                    {role.leavesTotal} Total Leaves
                                  </span>
                                )}
                              </div>
                            )}
                            {role.leaveClauses && (
                              <p className="whitespace-pre-line">
                                <strong className="text-gray-800 dark:text-gray-200">
                                  Leave Clauses:{' '}
                                </strong>
                                {role.leaveClauses}
                              </p>
                            )}
                            {role.termsConditions && (
                              <p className="whitespace-pre-line">
                                <strong className="text-gray-800 dark:text-gray-200">
                                  Terms &amp; Conditions:{' '}
                                </strong>
                                {role.termsConditions}
                              </p>
                            )}
                          </div>
                        </details>
                      )}
                      <div className="mt-4 flex items-center justify-between pt-3 border-t border-gray-100 dark:border-zinc-800">
                        <span className="inline-flex items-center gap-1 text-xs text-gray-500 dark:text-gray-400">
                          <MapPin className="h-3.5 w-3.5 text-orange-500" />
                          {role.mode}
                        </span>
                        {applyHref ? (
                          <a
                            href={applyHref}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-red-600 to-orange-500 px-3.5 py-1.5 text-xs font-bold text-white shadow-sm hover:from-red-700 hover:to-orange-600 transition-all"
                          >
                            Apply Full-Time <ExternalLink className="h-3.5 w-3.5" />
                          </a>
                        ) : (
                          <span className="text-xs font-medium text-gray-400">
                            Apply link coming soon
                          </span>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </section>
      </main>

      <footer className="border-t border-zinc-200/80 dark:border-zinc-800/80 py-6 text-center text-xs text-zinc-500 dark:text-zinc-400">
        © {new Date().getFullYear()} Zivic Nexus ·{' '}
        <a href="https://zivicnexus.com" className="hover:text-orange-500 font-medium">
          zivicnexus.com
        </a>{' '}
        ·{' '}
        <Link href="/login" className="hover:text-orange-500 font-medium">
          Staff Portal
        </Link>
      </footer>
    </div>
  )
}
