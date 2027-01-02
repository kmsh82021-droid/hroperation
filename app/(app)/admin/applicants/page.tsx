"use client"

import { useEffect, useMemo, useState } from "react"
import { useAuth } from "@/lib/providers"
import { getIstDateString } from "@/lib/payroll"
import { computeStatutoryCompensation } from "@/lib/statutory-india"
import { canManageOfficialAccounts } from "@/lib/rbac"
import {
  OFFICIAL_EMAIL_DOMAIN,
  generateTempPassword,
  isAcceptableTempPassword,
  isOfficialTeamEmail,
  suggestOfficialEmail,
} from "@/lib/official-account"
import { computeCandidateEmployeeId, normalizeDobToDdmmyyyy } from "@/lib/employee-id"
import { toast } from "sonner"
import {
  Briefcase,
  Search,
  RefreshCw,
  ExternalLink,
  FileText,
  Mail,
  Phone,
  ShieldCheck,
  AlertCircle,
  Users,
  CheckCircle2,
  Clock,
  Plus,
  Trash2,
  PauseCircle,
  PlayCircle,
  Pencil,
  X,
  IndianRupee,
  BadgeCheck,
  KeyRound,
  Send,
  Copy,
  Eye,
  EyeOff,
  Calendar,
  Video,
} from "lucide-react"

function parseDurationMonths(duration?: string | null, track?: string | null): number | null {
  const raw = String(duration || "").trim().toLowerCase()
  const isIntern = String(track || "").toLowerCase().includes("intern")
  if (!isIntern && (/permanent|full[\s-]*time/.test(raw) || !raw)) return null
  const mMatch = raw.match(/(\d+)\s*(?:–|-|to\s*\d+\s*)?\s*month/)
  if (mMatch) {
    const n = Number(mMatch[1])
    if (Number.isFinite(n) && n >= 1 && n <= 36) return n
  }
  const dMatch = raw.match(/(\d+)\s*day/)
  if (dMatch) {
    const days = Number(dMatch[1])
    if (Number.isFinite(days) && days >= 28) return Math.max(1, Math.round(days / 30))
  }
  return isIntern ? 3 : null
}

function addMonthsToIsoDate(ymd: string, months: number): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd) || !Number.isFinite(months) || months <= 0) return ""
  const [y, m, d] = ymd.split("-").map(Number)
  const targetZeroMonth = m - 1 + months
  const targetYear = y + Math.floor(targetZeroMonth / 12)
  const targetMonth = ((targetZeroMonth % 12) + 12) % 12
  const lastDayOfTargetMonth = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate()
  const clampedDay = Math.min(d, lastDayOfTargetMonth)
  return `${targetYear}-${String(targetMonth + 1).padStart(2, "0")}-${String(clampedDay).padStart(2, "0")}`
}

interface ResumeItem {
  file_token: string
  name: string
  size: number
}

interface Applicant {
  recordId: string
  candidateName: string
  dob?: string | null
  email: string
  phone: string
  passportPhotoUrl?: string | null
  channel: string
  resumeEvaluation: string
  interviewProgress: string
  offerStatus: string
  hiringStatus: string
  verified: boolean
  tags: string[]
  resumes: ResumeItem[]
  cvLink?: string | null
  cvScore?: number | null
  accessCode?: string | null
  roleTitle?: string | null
  flowmingoApplyUrl?: string | null
  mcqStatus?: string | null
  megaexamScore?: number | null
  megaexamTotal?: number | null
  tabSwitches?: number
  flowmingoStatus?: string | null
  flowmingoScore?: number | null
  r1Status?: string | null
  r1Score?: number | null
  r2Status?: string | null
  r2Score?: number | null
  r3Status?: string | null
  r3Score?: number | null
  finalScore?: number | null
  examInviteSentAt?: string | null
  promotedOfferId?: string | null
  source?: string
}

interface OpenRole {
  recordId: string
  title: string
  track: "Internship" | "Full-Time"
  department: string
  location: string
  duration: string
  compensation?: string
  monthly_salary?: number
  daily_target_hours?: number
  working_days_per_month?: number
  notice_period_days?: number
  work_timings?: string
  highlights: string
  terms_conditions?: string
  leaves_per_week?: number | null
  leaves_per_month?: number | null
  leaves_per_year?: number | null
  leaves_total?: number | null
  casual_leaves?: number | null
  holiday_leaves?: number | null
  medical_leaves?: number | null
  leave_clauses?: string
  default_joining_date?: string
  default_last_working_date?: string
  onboarding_date?: string
  onboarding_time?: string
  onboarding_meet_link?: string
  exam_interview_date?: string
  exam_interview_method?: string
  exam_syllabus?: string
  r2_exam_date?: string
  r2_exam_time?: string
  r3_interview_date?: string
  r3_interview_time?: string
  r4_hr_date?: string
  r4_hr_time?: string
  workplace_type?: "Remote" | "Hybrid" | "On-site"
  employment_type?: "Internship" | "Full-time" | "Part-time" | "Contract"
  location_city?: string
  location_state?: string
  location_country?: string
  salary_min?: number | null
  salary_max?: number | null
  salary_currency?: string
  flowmingo_project_id?: string | null
  flowmingo_job_post_id?: string | null
  flowmingo_apply_url?: string | null
  flowmingo_sync_status?: string | null
  flowmingo_sync_error?: string | null
  flowmingo_project_status?: string | null
  flowmingo_candidates_count?: number | null
  isFlowmingoOnly?: boolean
  status: "Recruiting" | "Not recruiting"
}

interface AssignableRole {
  id: string
  title: string
  track: string
  department: string
  location: string
  duration: string
  compensation: string
  monthly_salary: number
  daily_target_hours: number
  working_days_per_month: number
  work_timings: string
  notice_period_days?: number
  casual_leaves?: number
  holiday_leaves?: number
  medical_leaves?: number
  leave_clauses?: string
  default_joining_date?: string
  default_last_working_date?: string
  onboarding_date?: string
  onboarding_time?: string
  onboarding_meet_link?: string
  leaves_per_week: number | null
  leaves_per_month: number | null
  leaves_per_year: number | null
  leaves_total: number | null
  terms_conditions: string
}

interface JobAssignment {
  id: string
  user_id: string | null
  employee_email: string
  employee_name: string
  career_role_id: string | null
  role_title: string
  monthly_salary: number
  daily_target_hours: number
  working_days_per_month: number
  leaves_per_month: number | null
  leaves_per_year: number | null
  leaves_total: number | null
  joined_date: string
}

interface OfferLogItem {
  id?: string
  status: string
  token?: string
  offer_ref?: string | null
  accepted_at?: string | null
  role_title?: string
  official_email?: string | null
  credentials_sent_at?: string | null
  credentials_sent_by?: string | null
  candidate_dob?: string | null
  employee_id?: string | null
  acceptance_email_verified_at?: string | null
}

const EVAL_OPTIONS = ["To be evaluated", "Passed", "Rejected"]
const INTERVIEW_OPTIONS = [
  "",
  "Waiting for the 1st interview",
  "Passed the 1st interview",
  "Failed the 1st interview",
  "Waiting for the 2nd interview",
  "Passed the 2nd interview",
  "Failed the 2nd interview",
]
const HIRING_OPTIONS = ["", "Hired", "Not hired"]

export default function AdminApplicantsPage() {
  const { accessLevel, can } = useAuth()
  const isStrictAdmin = ["founder", "admin", "director"].includes(accessLevel) || can("manage_career_roles")
  const canManageOfficial = canManageOfficialAccounts(accessLevel)

  const [activeTab, setActiveTab] = useState<"applicants" | "roles">("applicants")
  const [applicants, setApplicants] = useState<Applicant[]>([])
  const [openRoles, setOpenRoles] = useState<OpenRole[]>([])
  const [baseUrl, setBaseUrl] = useState<string>(
    "https://sjp924zz9ubo.jp.larksuite.com/base/UPjZbxNA3asuOasy0AgjChX6pbf"
  )
  const [loading, setLoading] = useState(true)
  const [rolesLoading, setRolesLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [rolesError, setRolesError] = useState<string | null>(null)
  const [query, setQuery] = useState("")
  const [filterEval, setFilterEval] = useState("ALL")
  const [updatingId, setUpdatingId] = useState<string | null>(null)
  const [canPurge, setCanPurge] = useState(false)
  const [dataStore, setDataStore] = useState<string>("turso")
  const [syncingFlowmingo, setSyncingFlowmingo] = useState(false)
  const [sendingExamId, setSendingExamId] = useState<string | null>(null)
  const [openingCoordinator, setOpeningCoordinator] = useState(false)

  // New / Edit Role form state (Founder / Admin only)
  const [editingRoleId, setEditingRoleId] = useState<string | null>(null)
  const [newTitle, setNewTitle] = useState("")
  const [newTrack, setNewTrack] = useState<"Internship" | "Full-Time">("Internship")
  const [newDept, setNewDept] = useState("")
  const [newLocation, setNewLocation] = useState("Lucknow / Hybrid")
  const [newDuration, setNewDuration] = useState("3 – 6 Months")
  const [newCompensation, setNewCompensation] = useState("")
  const [newMonthlySalary, setNewMonthlySalary] = useState("")
  const [newDailyHours, setNewDailyHours] = useState("9")
  const [newWorkingDays, setNewWorkingDays] = useState("26")
  const [newNoticeDays, setNewNoticeDays] = useState("15")
  const [newWorkTimings, setNewWorkTimings] = useState("Mon–Sat, 9:00 AM – 6:00 PM IST (incl. 45m + 30m breaks; Flex Hours post-probation >90% eff.)")
  const [newHighlights, setNewHighlights] = useState("")
  const [newTerms, setNewTerms] = useState("")
  const [newCasualLeaves, setNewCasualLeaves] = useState("6")
  const [newHolidayLeaves, setNewHolidayLeaves] = useState("10")
  const [newMedicalLeaves, setNewMedicalLeaves] = useState("6")
  const [newLeaveClauses, setNewLeaveClauses] = useState("")
  const [newDefaultJoiningDate, setNewDefaultJoiningDate] = useState("")
  const [newDefaultLastWorkingDate, setNewDefaultLastWorkingDate] = useState("")
  const [newOnboardingDate, setNewOnboardingDate] = useState("")
  const [newOnboardingTime, setNewOnboardingTime] = useState("")
  const [newOnboardingMeetLink, setNewOnboardingMeetLink] = useState("")
  const [newItAssetTitle, setNewItAssetTitle] = useState("")
  const [newItAssetDescription, setNewItAssetDescription] = useState("")
  const [newItAssetCostInr, setNewItAssetCostInr] = useState("")
  const [newItAssetLocation, setNewItAssetLocation] = useState("")
  const [newItAssetDate, setNewItAssetDate] = useState("")
  const [newItAssetTime, setNewItAssetTime] = useState("")
  const [newBasicPct, setNewBasicPct] = useState("50")
  const [newHraPct, setNewHraPct] = useState("25")
  const [newExamDate, setNewExamDate] = useState("")
  const [newExamMethod, setNewExamMethod] = useState("")
  const [newExamSyllabus, setNewExamSyllabus] = useState("")
  const [newR2ExamDate, setNewR2ExamDate] = useState("")
  const [newR2ExamTime, setNewR2ExamTime] = useState("")
  const [newR3InterviewDate, setNewR3InterviewDate] = useState("")
  const [newR3InterviewTime, setNewR3InterviewTime] = useState("")
  const [newR4HrDate, setNewR4HrDate] = useState("")
  const [newR4HrTime, setNewR4HrTime] = useState("")
  const [newR2MeetLink, setNewR2MeetLink] = useState("")
  const [newR3MeetLink, setNewR3MeetLink] = useState("")
  const [newR4MeetLink, setNewR4MeetLink] = useState("")
  const [newRequirements, setNewRequirements] = useState("")
  const [newPrerequisites, setNewPrerequisites] = useState("")
  const [newProbationDays, setNewProbationDays] = useState("0")
  const [newProbationNoticeDays, setNewProbationNoticeDays] = useState("15")
  const [newJoiningLocation, setNewJoiningLocation] = useState("Lucknow / Hybrid")
  const [newMonthlyRegularizations, setNewMonthlyRegularizations] = useState("2")
  const [newWorkplaceType, setNewWorkplaceType] = useState<"Remote" | "Hybrid" | "On-site">("Hybrid")
  const [newEmploymentType, setNewEmploymentType] = useState<"Internship" | "Full-time" | "Part-time" | "Contract">("Internship")
  const [newLocationCity, setNewLocationCity] = useState("Lucknow")
  const [newLocationState, setNewLocationState] = useState("Uttar Pradesh")
  const [newLocationCountry, setNewLocationCountry] = useState("India")
  const [newSalaryMin, setNewSalaryMin] = useState("")
  const [newSalaryMax, setNewSalaryMax] = useState("")
  const [newSalaryCurrency, setNewSalaryCurrency] = useState("INR")
  const [newFlowmingoApplyUrl, setNewFlowmingoApplyUrl] = useState("")
  const [newSyncToFlowmingo, setNewSyncToFlowmingo] = useState(true)
  const [newFlowmingoAssessments, setNewFlowmingoAssessments] = useState<string[]>([
    "cv_evaluation",
    "skill_test",
    "technical_test",
    "ai_interview",
  ])
  const [savingRole, setSavingRole] = useState(false)

  // Job Assignment modal state (Apply job role, salary & leave terms when hired)
  const [assignableRoles, setAssignableRoles] = useState<AssignableRole[]>([])
  const [assignmentsByEmail, setAssignmentsByEmail] = useState<Record<string, JobAssignment>>({})
  const [offersByEmail, setOffersByEmail] = useState<Record<string, OfferLogItem>>({})
  const [assignModalApplicant, setAssignModalApplicant] = useState<Applicant | null>(null)
  const [sendOfferOnSave, setSendOfferOnSave] = useState(false)
  const [selectedRoleId, setSelectedRoleId] = useState("")
  const [overrideSalary, setOverrideSalary] = useState("")
  const [overrideHours, setOverrideHours] = useState("9")
  const [overrideWorkDays, setOverrideWorkDays] = useState("26")
  const [overrideJoinedDate, setOverrideJoinedDate] = useState(
    () => getIstDateString()
  )
  const [overrideLastWorkingDate, setOverrideLastWorkingDate] = useState("")
  const [overrideOnboardingDate, setOverrideOnboardingDate] = useState("")
  const [overrideOnboardingTime, setOverrideOnboardingTime] = useState("")
  const [overrideOnboardingMeetLink, setOverrideOnboardingMeetLink] = useState("")
  const [offerValidDays, setOfferValidDays] = useState("10")
  const [savingAssignment, setSavingAssignment] = useState(false)

  // Official @team.zivicnexus.com ID + Temporary Credentials delivery modal
  const [credModalApplicant, setCredModalApplicant] = useState<Applicant | null>(null)
  const [credModalOffer, setCredModalOffer] = useState<OfferLogItem | null>(null)
  const [officialEmailInput, setOfficialEmailInput] = useState("")
  const [tempPasswordInput, setTempPasswordInput] = useState("")
  const [candidateDobInput, setCandidateDobInput] = useState("")
  const [acceptanceEmailVerified, setAcceptanceEmailVerified] = useState(false)
  const [showCredPassword, setShowCredPassword] = useState(true)
  const [sendingCredentials, setSendingCredentials] = useState(false)

  async function fetchApplicants() {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch("/api/admin/applicants", { cache: "no-store" })
      const data = await res.json()
      if (!res.ok) {
        setError(data.error || "Could not load applicants.")
        setApplicants([])
      } else {
        setApplicants(data.applicants || [])
        if (data.baseUrl) setBaseUrl(data.baseUrl)
        if (data.store) setDataStore(data.store)
        setCanPurge(typeof data.canPurge === "boolean" ? data.canPurge : isStrictAdmin)
      }
    } catch {
      setError("Network error while fetching applicants.")
    } finally {
      setLoading(false)
    }
  }

  async function handleSyncFlowmingo() {
    setSyncingFlowmingo(true)
    try {
      const res = await fetch("/api/admin/applicants", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "sync_flowmingo" }),
      })
      const data = await res.json()
      if (!res.ok) {
        toast.error(data.error || "Failed to sync applicants from Flowmingo.")
      } else {
        toast.success(
          `Synced ${data.fetched ?? 0} Flowmingo applicant(s) into Turso (${data.inserted ?? 0} new, ${data.updated ?? 0} updated).`
        )
        await fetchApplicants()
      }
    } catch {
      toast.error("Network error while syncing from Flowmingo.")
    } finally {
      setSyncingFlowmingo(false)
    }
  }

  async function handleSendExamInvite(a: Applicant) {
    setSendingExamId(a.recordId)
    try {
      const res = await fetch("/api/admin/applicants", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "send_exam_invite",
          recordId: a.recordId,
          email: a.email,
        }),
      })
      const data = await res.json()
      if (!res.ok) {
        toast.error(data.error || "Failed to send assessment invite.")
      } else {
        toast.success(`Assessment invite emailed to ${a.email} (Code: ${data.accessCode}).`)
        await fetchApplicants()
      }
    } catch {
      toast.error("Network error while sending assessment invite.")
    } finally {
      setSendingExamId(null)
    }
  }

  async function handleOpenExamCoordinator() {
    setOpeningCoordinator(true)
    try {
      const res = await fetch("/api/admin/assessment-sso", { cache: "no-store" })
      const data = await res.json()
      const targetUrl = data?.url || "https://assessment.zivicnexus.com/admin/"
      window.open(targetUrl, "_blank", "noopener,noreferrer")
    } catch {
      window.open("https://assessment.zivicnexus.com/admin/", "_blank", "noopener,noreferrer")
    } finally {
      setOpeningCoordinator(false)
    }
  }

  async function fetchOpenRoles() {
    if (!isStrictAdmin) return
    setRolesLoading(true)
    setRolesError(null)
    try {
      const res = await fetch("/api/admin/roles", { cache: "no-store" })
      const data = await res.json()
      if (!res.ok) {
        setRolesError(data.error || "Could not load open roles.")
      } else {
        setOpenRoles(data.roles || [])
      }
    } catch {
      setRolesError("Network error while fetching open roles.")
    } finally {
      setRolesLoading(false)
    }
  }

  async function fetchJobAssignments() {
    try {
      const [assignRes, offersRes] = await Promise.all([
        fetch("/api/admin/job-assignments", { cache: "no-store" }),
        fetch("/api/admin/offers", { cache: "no-store" }),
      ])
      if (assignRes.ok) {
        const data = await assignRes.json()
        setAssignableRoles(data.roles || [])
        const map: Record<string, JobAssignment> = {}
        for (const a of data.assignments || []) {
          if (a.employee_email) {
            map[String(a.employee_email).toLowerCase()] = a
          }
        }
        setAssignmentsByEmail(map)
      }
      if (offersRes.ok) {
        const oData = await offersRes.json()
        const oMap: Record<string, OfferLogItem> = {}
        for (const o of oData.offers || []) {
          const em = String(o.candidate_email || "").toLowerCase()
          if (em && !oMap[em]) {
            oMap[em] = o
          }
        }
        setOffersByEmail(oMap)
      }
    } catch {
      // Non-fatal
    }
  }

  useEffect(() => {
    fetchApplicants()
    fetchJobAssignments()
  }, [])

  useEffect(() => {
    if (isStrictAdmin) {
      fetchOpenRoles()
    }
  }, [isStrictAdmin])

  function openAssignModal(applicant: Applicant, withOfferEmail = false) {
    setSendOfferOnSave(withOfferEmail)
    const existing = applicant.email
      ? assignmentsByEmail[applicant.email.trim().toLowerCase()]
      : undefined
    // Auto-match the job role they applied for from Candidate Name "[Track: Role]" if present
    const matchedFromName = assignableRoles.find((r) =>
      applicant.candidateName.toLowerCase().includes(r.title.toLowerCase())
    )
    const defaultRoleId =
      existing?.career_role_id || matchedFromName?.id || assignableRoles[0]?.id || ""
    const matchedRole = assignableRoles.find((r) => r.id === defaultRoleId)

    setAssignModalApplicant(applicant)
    setSelectedRoleId(defaultRoleId)
    setOverrideSalary(
      existing?.monthly_salary != null
        ? String(existing.monthly_salary)
        : matchedRole?.monthly_salary
        ? String(matchedRole.monthly_salary)
        : ""
    )
    setOverrideHours(
      String(existing?.daily_target_hours ?? matchedRole?.daily_target_hours ?? 9)
    )
    setOverrideWorkDays(
      String(existing?.working_days_per_month ?? matchedRole?.working_days_per_month ?? 26)
    )
    const initialJoined =
      existing?.joined_date || matchedRole?.default_joining_date || getIstDateString()
    setOverrideJoinedDate(initialJoined)
    const months = parseDurationMonths(matchedRole?.duration, matchedRole?.track)
    const computedEnd =
      months && initialJoined ? addMonthsToIsoDate(initialJoined, months) : ""
    setOverrideLastWorkingDate(
      existing?.joined_date && months
        ? computedEnd
        : matchedRole?.default_last_working_date || computedEnd
    )
    setOverrideOnboardingDate(matchedRole?.onboarding_date || "")
    setOverrideOnboardingTime(matchedRole?.onboarding_time || "")
    setOverrideOnboardingMeetLink(matchedRole?.onboarding_meet_link || "")
  }

  function handleSelectModalRole(roleId: string) {
    setSelectedRoleId(roleId)
    const r = assignableRoles.find((item) => item.id === roleId)
    if (r) {
      setOverrideSalary(r.monthly_salary ? String(r.monthly_salary) : "")
      setOverrideHours(String(r.daily_target_hours || 9))
      setOverrideWorkDays(String(r.working_days_per_month || 26))
      const nextJoined = r.default_joining_date || overrideJoinedDate || getIstDateString()
      if (r.default_joining_date) setOverrideJoinedDate(r.default_joining_date)
      const months = parseDurationMonths(r.duration, r.track)
      setOverrideLastWorkingDate(
        r.default_last_working_date ||
          (months && nextJoined ? addMonthsToIsoDate(nextJoined, months) : "")
      )
      setOverrideOnboardingDate(r.onboarding_date || "")
      setOverrideOnboardingTime(r.onboarding_time || "")
      setOverrideOnboardingMeetLink(r.onboarding_meet_link || "")
    }
  }

  async function handleSaveJobAssignment(e: React.FormEvent) {
    e.preventDefault()
    if (!assignModalApplicant || !selectedRoleId) return
    if (!assignModalApplicant.email?.trim()) {
      toast.error("This applicant has no email address to link their job terms.")
      return
    }
    setSavingAssignment(true)
    try {
      const res = await fetch("/api/admin/job-assignments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          career_role_id: selectedRoleId,
          employee_email: assignModalApplicant.email.trim().toLowerCase(),
          employee_name: assignModalApplicant.candidateName || "",
          monthly_salary: overrideSalary === "" ? null : Number(overrideSalary),
          daily_target_hours: overrideHours === "" ? 9 : Number(overrideHours),
          working_days_per_month: overrideWorkDays === "" ? 26 : Number(overrideWorkDays),
          joined_date: overrideJoinedDate,
        }),
      })
      const data = await res.json()
      if (!res.ok) {
        toast.error(data.error || "Could not apply job terms.")
        return
      }

      if (sendOfferOnSave) {
        const offerRes = await fetch("/api/admin/offers", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            lark_record_id: assignModalApplicant.recordId,
            candidate_name: assignModalApplicant.candidateName || "",
            candidate_email: assignModalApplicant.email.trim().toLowerCase(),
            candidate_phone: assignModalApplicant.phone || "",
            candidate_dob: assignModalApplicant.dob || undefined,
            career_role_id: selectedRoleId,
            joined_date: overrideJoinedDate,
            last_working_date: overrideLastWorkingDate.trim(),
            onboarding_date: overrideOnboardingDate.trim(),
            onboarding_time: overrideOnboardingTime.trim(),
            onboarding_meet_link: overrideOnboardingMeetLink.trim(),
            monthly_salary: overrideSalary === "" ? null : Number(overrideSalary),
            daily_target_hours: overrideHours === "" ? 9 : Number(overrideHours),
            working_days_per_month: overrideWorkDays === "" ? 26 : Number(overrideWorkDays),
            valid_days: Math.max(1, Math.min(60, Number(offerValidDays) || 10)),
          }),
        })
        const offerData = await offerRes.json()
        if (!offerRes.ok) {
          toast.error(offerData.error || "Job assigned, but could not send Offer Email.")
        } else {
          if (offerData.offer) {
            const em = String(assignModalApplicant.email || "").trim().toLowerCase()
            if (em) {
              setOffersByEmail((prev) => ({ ...prev, [em]: offerData.offer }))
            }
          }
          toast.success(
            `Candidate accepted! Official Offer Letter emailed to ${assignModalApplicant.email} & logged in Cloudflare D1.`
          )
        }
      } else {
        // Ensure Lark Hiring Status is marked Hired if not already
        if (assignModalApplicant.hiringStatus !== "Hired") {
          await updateField(assignModalApplicant.recordId, { hiringStatus: "Hired" })
        }
        toast.success(
          data.linkedUserId
            ? `Job terms applied & synced to ${assignModalApplicant.candidateName}'s portal account!`
            : `Job terms saved! They will auto-apply when ${assignModalApplicant.email} logs into the portal.`
        )
      }

      await fetchJobAssignments()
      await fetchApplicants()
      setSendOfferOnSave(false)
      setAssignModalApplicant(null)
    } finally {
      setSavingAssignment(false)
    }
  }

  function openCredentialsModal(applicant: Applicant, offerLog: OfferLogItem) {
    setCredModalApplicant(applicant)
    setCredModalOffer(offerLog)
    setOfficialEmailInput(offerLog.official_email || suggestOfficialEmail(applicant.candidateName))
    setTempPasswordInput(generateTempPassword(14))
    setCandidateDobInput(offerLog.candidate_dob || "")
    setAcceptanceEmailVerified(
      Boolean(offerLog.acceptance_email_verified_at || offerLog.credentials_sent_at)
    )
    setShowCredPassword(true)
  }

  async function handleSendOfficialCredentials(e: React.FormEvent) {
    e.preventDefault()
    if (!credModalApplicant || !credModalOffer?.id) return
    const normalizedEmail = officialEmailInput.trim().toLowerCase()
    if (!isOfficialTeamEmail(normalizedEmail)) {
      toast.error(`Official email must be a valid @${OFFICIAL_EMAIL_DOMAIN} address.`)
      return
    }
    if (!isAcceptableTempPassword(tempPasswordInput)) {
      toast.error("Temporary password must be 8–128 characters with no spaces.")
      return
    }
    if (!acceptanceEmailVerified) {
      toast.error(
        "Please confirm that the candidate forwarded 'I accept...' to contact@zivicnexus.com."
      )
      return
    }
    const parsedDob = candidateDobInput.trim() ? normalizeDobToDdmmyyyy(candidateDobInput.trim()) : null
    if (!credModalOffer.employee_id && !parsedDob) {
      toast.error("Candidate Date of Birth is required to generate their unique Employee ID.")
      return
    }
    setSendingCredentials(true)
    try {
      const res = await fetch("/api/admin/offers/credentials", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          offer_id: credModalOffer.id,
          official_email: normalizedEmail,
          temp_password: tempPasswordInput,
          candidate_dob: parsedDob?.isoDate || candidateDobInput.trim() || undefined,
          acceptance_email_verified: acceptanceEmailVerified,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast.error(data.error || "Could not send credentials email.")
        return
      }
      const emKey = String(credModalApplicant.email || "").trim().toLowerCase()
      if (emKey) {
        setOffersByEmail((prev) => ({
          ...prev,
          [emKey]: {
            ...(prev[emKey] || credModalOffer),
            official_email: normalizedEmail,
            employee_id: data.employee_id || prev[emKey]?.employee_id || credModalOffer.employee_id,
            candidate_dob: data.candidate_dob || parsedDob?.isoDate || credModalOffer.candidate_dob,
            credentials_sent_at: new Date().toISOString(),
            acceptance_email_verified_at: new Date().toISOString(),
          },
        }))
      }
      toast.success(
        `Credentials${data.employee_id ? ` & Employee ID (${data.employee_id})` : ""} emailed to ${credModalApplicant.email}!`
      )
      setTempPasswordInput("")
      setCandidateDobInput("")
      setAcceptanceEmailVerified(false)
      setCredModalApplicant(null)
      setCredModalOffer(null)
      await fetchJobAssignments()
    } finally {
      setSendingCredentials(false)
    }
  }

  async function updateField(
    recordId: string,
    patch: Partial<Pick<Applicant, "resumeEvaluation" | "interviewProgress" | "hiringStatus">>
  ) {
    const isRejection =
      patch.resumeEvaluation === "Rejected" || patch.hiringStatus === "Not hired"
    const targetApplicant = applicants.find((a) => a.recordId === recordId)

    if (isRejection) {
      const ok = window.confirm(
        `Reject "${targetApplicant?.candidateName || "this candidate"}"?\n\nNo rejection email will be sent (per Zivic Nexus 4-Round selection policy). All applicant data and scores will be permanently deleted from Company Portal & Assessment Portal (Turso), and Flowmingo sync will not re-import them.`
      )
      if (!ok) return
    }

    setUpdatingId(recordId)
    try {
      const res = await fetch("/api/admin/applicants", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          recordId,
          email: targetApplicant?.email,
          ...patch,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (res.ok) {
        if (data.purged) {
          setApplicants((prev) => prev.filter((a) => a.recordId !== recordId))
          toast.success(
            "Candidate rejected & all data permanently deleted (Record, Resume & Photo)."
          )
        } else {
          setApplicants((prev) =>
            prev.map((a) => (a.recordId === recordId ? { ...a, ...patch } : a))
          )
        }
      } else {
        toast.error(data.error || "Could not update candidate.")
      }
    } finally {
      setUpdatingId(null)
    }
  }

  async function handleDeleteApplicant(applicant: Applicant) {
    const label = applicant.candidateName || applicant.email || "this candidate"
    const ok = window.confirm(
      `Permanently delete "${label}"?\n\nNo rejection email will be sent. All applicant data and scores will be removed from Company Portal & Assessment Portal (Turso), and Flowmingo sync will not re-import them.`
    )
    if (!ok) return

    setUpdatingId(applicant.recordId)
    try {
      const qs = new URLSearchParams({
        recordId: applicant.recordId,
        sendEmail: "0",
      })
      if (applicant.email) qs.set("email", applicant.email)
      const res = await fetch(`/api/admin/applicants?${qs.toString()}`, {
        method: "DELETE",
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast.error(data.error || "Could not delete applicant.")
        return
      }
      setApplicants((prev) => prev.filter((a) => a.recordId !== applicant.recordId))
      toast.success(`Deleted "${label}" permanently.`)
      await fetchJobAssignments()
    } catch {
      toast.error("Network error while deleting applicant.")
    } finally {
      setUpdatingId(null)
    }
  }

  function startEditRole(role: OpenRole) {
    setEditingRoleId(role.recordId)
    setNewTitle(role.title)
    setNewTrack(role.track)
    setNewDept(role.department || "Operations")
    setNewLocation(role.location || "Lucknow / Hybrid")
    setNewDuration(role.duration || (role.track === "Full-Time" ? "Full-Time" : "3 – 6 Months"))
    setNewCompensation(role.compensation || "")
    setNewMonthlySalary(role.monthly_salary ? String(role.monthly_salary) : "")
    setNewDailyHours(String(role.daily_target_hours ?? 9))
    setNewWorkingDays(String(role.working_days_per_month ?? 26))
    setNewNoticeDays(String(role.notice_period_days ?? (role.track === "Full-Time" ? 30 : 15)))
    setNewWorkTimings(role.work_timings || "Mon–Sat, 9:00 AM – 6:00 PM IST (incl. 45m + 30m breaks; Flex Hours post-probation >90% eff.)")
    setNewHighlights(role.highlights || "")
    setNewTerms(role.terms_conditions || "")
    setNewCasualLeaves(String(role.casual_leaves ?? 6))
    setNewHolidayLeaves(String(role.holiday_leaves ?? 10))
    setNewMedicalLeaves(String(role.medical_leaves ?? 6))
    setNewLeaveClauses(role.leave_clauses || "")
    setNewDefaultJoiningDate(role.default_joining_date || "")
    setNewDefaultLastWorkingDate(role.default_last_working_date || "")
    setNewOnboardingDate(role.onboarding_date || "")
    setNewOnboardingTime(role.onboarding_time || "")
    setNewOnboardingMeetLink(role.onboarding_meet_link || "")
    setNewItAssetTitle((role as any).it_asset_title || "")
    setNewItAssetDescription((role as any).it_asset_description || "")
    setNewItAssetCostInr((role as any).it_asset_cost_inr ? String((role as any).it_asset_cost_inr) : "")
    setNewItAssetLocation((role as any).it_asset_collection_location || "")
    setNewItAssetDate((role as any).it_asset_collection_date || "")
    setNewItAssetTime((role as any).it_asset_collection_time || "")
    setNewBasicPct(String((role as any).basic_pct ?? 50))
    setNewHraPct(String((role as any).hra_pct ?? 25))
    setNewExamDate((role as any).exam_interview_date || "")
    setNewExamMethod((role as any).exam_interview_method || "")
    setNewExamSyllabus((role as any).exam_syllabus || "")
    setNewR2ExamDate(role.r2_exam_date || "")
    setNewR2ExamTime(role.r2_exam_time || "")
    setNewR3InterviewDate(role.r3_interview_date || "")
    setNewR3InterviewTime(role.r3_interview_time || "")
    setNewR4HrDate(role.r4_hr_date || "")
    setNewR4HrTime(role.r4_hr_time || "")
    setNewR2MeetLink((role as any).r2_meet_link || "")
    setNewR3MeetLink((role as any).r3_meet_link || "")
    setNewR4MeetLink((role as any).r4_meet_link || "")
    setNewRequirements((role as any).requirements || "")
    setNewPrerequisites((role as any).prerequisites || "")
    setNewProbationDays(String((role as any).probation_period_days ?? (role.track === "Full-Time" ? 90 : 0)))
    setNewProbationNoticeDays(String((role as any).probation_notice_days ?? 15))
    setNewJoiningLocation((role as any).joining_location || role.location || "Lucknow / Hybrid")
    setNewMonthlyRegularizations(String((role as any).monthly_regularizations ?? 2))
    setNewWorkplaceType(role.workplace_type || "Hybrid")
    setNewEmploymentType(role.employment_type || (role.track === "Full-Time" ? "Full-time" : "Internship"))
    setNewLocationCity(role.location_city || "Lucknow")
    setNewLocationState(role.location_state || "Uttar Pradesh")
    setNewLocationCountry(role.location_country || "India")
    setNewSalaryMin(role.salary_min != null ? String(role.salary_min) : "")
    setNewSalaryMax(role.salary_max != null ? String(role.salary_max) : "")
    setNewSalaryCurrency(role.salary_currency || "INR")
    setNewFlowmingoApplyUrl(role.flowmingo_apply_url || "")
    setNewSyncToFlowmingo(Boolean(role.flowmingo_project_id))
    window.scrollTo({ top: 0, behavior: "smooth" })
  }

  function resetRoleForm() {
    setEditingRoleId(null)
    setNewTitle("")
    setNewTrack("Internship")
    setNewDept("")
    setNewLocation("Lucknow / Hybrid")
    setNewDuration("3 – 6 Months")
    setNewCompensation("")
    setNewMonthlySalary("")
    setNewDailyHours("9")
    setNewWorkingDays("26")
    setNewNoticeDays("15")
    setNewWorkTimings("Mon–Sat, 9:00 AM – 6:00 PM IST (incl. 45m + 30m breaks; Flex Hours post-probation >90% eff.)")
    setNewHighlights("")
    setNewTerms("")
    setNewCasualLeaves("6")
    setNewHolidayLeaves("10")
    setNewMedicalLeaves("6")
    setNewLeaveClauses("")
    setNewDefaultJoiningDate("")
    setNewDefaultLastWorkingDate("")
    setNewOnboardingDate("")
    setNewOnboardingTime("")
    setNewOnboardingMeetLink("")
    setNewBasicPct("50")
    setNewHraPct("25")
    setNewExamDate("")
    setNewExamMethod("")
    setNewExamSyllabus("")
    setNewR2ExamDate("")
    setNewR2ExamTime("")
    setNewR3InterviewDate("")
    setNewR3InterviewTime("")
    setNewR4HrDate("")
    setNewR4HrTime("")
    setNewR2MeetLink("")
    setNewR3MeetLink("")
    setNewR4MeetLink("")
    setNewItAssetTime("")
    setNewRequirements("")
    setNewPrerequisites("")
    setNewProbationDays("0")
    setNewProbationNoticeDays("15")
    setNewJoiningLocation("Lucknow / Hybrid")
    setNewMonthlyRegularizations("2")
    setNewWorkplaceType("Hybrid")
    setNewEmploymentType("Internship")
    setNewLocationCity("Lucknow")
    setNewLocationState("Uttar Pradesh")
    setNewLocationCountry("India")
    setNewSalaryMin("")
    setNewSalaryMax("")
    setNewSalaryCurrency("INR")
    setNewFlowmingoApplyUrl("")
    setNewSyncToFlowmingo(true)
    setNewFlowmingoAssessments([
      "cv_evaluation",
      "skill_test",
      "technical_test",
      "ai_interview",
    ])
  }

  async function handleAddRole(e: React.FormEvent) {
    e.preventDefault()
    if (!newTitle.trim()) return
    setSavingRole(true)
    setRolesError(null)
    try {
      const casualNum = newCasualLeaves === "" ? 0 : Number(newCasualLeaves)
      const holidayNum = newHolidayLeaves === "" ? 0 : Number(newHolidayLeaves)
      const medicalNum = newMedicalLeaves === "" ? 0 : Number(newMedicalLeaves)
      const totalLeavesNum = casualNum + holidayNum + medicalNum

      const payload = {
        ...(editingRoleId ? { recordId: editingRoleId } : {}),
        title: newTitle.trim(),
        track: newTrack,
        department: newDept,
        location: newLocation.trim() || "Lucknow",
        duration: newDuration.trim() || (newTrack === "Full-Time" ? "Full-Time" : "3 – 6 Months"),
        compensation: newCompensation.trim(),
        monthly_salary: newMonthlySalary === "" ? 0 : Number(newMonthlySalary),
        daily_target_hours: newDailyHours === "" ? 9 : Number(newDailyHours),
        working_days_per_month: newWorkingDays === "" ? 26 : Number(newWorkingDays),
        notice_period_days: newNoticeDays === "" ? (newTrack === "Full-Time" ? 30 : 15) : Number(newNoticeDays),
        work_timings: newWorkTimings.trim() || "Mon–Sat, 9:00 AM – 6:00 PM IST (incl. 45m + 30m breaks; Flex Hours post-probation >90% eff.)",
        highlights: newHighlights.trim(),
        terms_conditions: newTerms.trim(),
        casual_leaves: casualNum,
        holiday_leaves: holidayNum,
        medical_leaves: medicalNum,
        leaves_total: totalLeavesNum,
        leave_clauses: newLeaveClauses.trim(),
        default_joining_date: newDefaultJoiningDate.trim(),
        default_last_working_date: newDefaultLastWorkingDate.trim(),
        onboarding_date: newOnboardingDate.trim(),
        onboarding_time: newOnboardingTime.trim(),
        onboarding_meet_link: newOnboardingMeetLink.trim(),
        it_asset_title: newItAssetTitle.trim(),
        it_asset_description: newItAssetDescription.trim(),
        it_asset_cost_inr: newItAssetCostInr === "" ? 0 : Number(newItAssetCostInr) || 0,
        it_asset_collection_location: newItAssetLocation.trim(),
        it_asset_collection_date: newItAssetDate.trim(),
        it_asset_collection_time: newItAssetTime.trim(),
        basic_pct: Math.max(50, Math.min(100, Number(newBasicPct) || 50)),
        hra_pct: Math.max(0, Math.min(50, Number(newHraPct) || 25)),
        special_allowance_pct: Math.max(0, 100 - Math.max(50, Number(newBasicPct) || 50) - Math.max(0, Number(newHraPct) || 25)),
        exam_interview_date: newExamDate.trim(),
        exam_interview_method: newExamMethod.trim(),
        exam_syllabus: newExamSyllabus.trim(),
        r2_exam_date: newR2ExamDate.trim(),
        r2_exam_time: newR2ExamTime.trim(),
        r3_interview_date: newR3InterviewDate.trim(),
        r3_interview_time: newR3InterviewTime.trim(),
        r4_hr_date: newR4HrDate.trim(),
        r4_hr_time: newR4HrTime.trim(),
        r2_meet_link: newR2MeetLink.trim(),
        r3_meet_link: newR3MeetLink.trim(),
        r4_meet_link: newR4MeetLink.trim(),
        requirements: newRequirements.trim(),
        prerequisites: newPrerequisites.trim(),
        probation_period_days: newProbationDays === "" ? (newTrack === "Full-Time" ? 90 : 0) : Number(newProbationDays),
        probation_notice_days: newProbationNoticeDays === "" ? 15 : Number(newProbationNoticeDays),
        joining_location: newJoiningLocation.trim() || newLocation.trim() || "Lucknow / Hybrid",
        monthly_regularizations: newMonthlyRegularizations === "" ? 2 : Number(newMonthlyRegularizations),
        workplace_type: newWorkplaceType,
        employment_type: newEmploymentType,
        location_city: newLocationCity.trim(),
        location_state: newLocationState.trim(),
        location_country: newLocationCountry.trim() || "India",
        salary_min: newSalaryMin === "" ? null : Number(newSalaryMin),
        salary_max: newSalaryMax === "" ? null : Number(newSalaryMax),
        salary_currency: newSalaryCurrency.trim() || "INR",
        flowmingo_apply_url: newFlowmingoApplyUrl.trim(),
        sync_to_flowmingo: newSyncToFlowmingo,
        flowmingo_assessments: newFlowmingoAssessments,
      }
      const res = await fetch("/api/admin/roles", {
        method: editingRoleId ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      })
      const data = await res.json()
      if (!res.ok) {
        setRolesError(data.error || (editingRoleId ? "Could not update role." : "Could not create role."))
      } else {
        if (data.flowmingo?.published) {
          toast.success("Role saved and published live on Flowmingo ATS!")
        } else if (data.flowmingo?.synced) {
          toast.success("Role saved and synced to Flowmingo ATS.")
        } else if (data.flowmingo?.error && newSyncToFlowmingo) {
          toast.warning(`Role saved, but Flowmingo sync failed: ${data.flowmingo.error}`)
        } else {
          toast.success(editingRoleId ? "Role updated!" : "Role created!")
        }
        resetRoleForm()
        await Promise.all([fetchOpenRoles(), fetchJobAssignments()])
      }
    } finally {
      setSavingRole(false)
    }
  }

  async function handlePublishToFlowmingo(role: OpenRole) {
    setUpdatingId(role.recordId)
    try {
      const res = await fetch("/api/admin/roles", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          recordId: role.recordId,
          sync_to_flowmingo: true,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast.error(data.error || "Could not sync role to Flowmingo.")
        return
      }
      if (data.flowmingo?.error) {
        toast.error(`Flowmingo error: ${data.flowmingo.error}`)
      } else {
        toast.success(`"${role.title}" synced & published on Flowmingo!`)
      }
      await fetchOpenRoles()
    } finally {
      setUpdatingId(null)
    }
  }

  async function handleToggleRoleStatus(role: OpenRole) {
    const nextStatus = role.status === "Recruiting" ? "Not recruiting" : "Recruiting"
    setUpdatingId(role.recordId)
    try {
      const res = await fetch("/api/admin/roles", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ recordId: role.recordId, status: nextStatus }),
      })
      if (res.ok) {
        setOpenRoles((prev) =>
          prev.map((r) => (r.recordId === role.recordId ? { ...r, status: nextStatus } : r))
        )
      }
    } finally {
      setUpdatingId(null)
    }
  }

  async function handleImportFlowmingoRole(role: OpenRole) {
    if (!role.flowmingo_project_id) return
    setUpdatingId(role.recordId)
    try {
      const res = await fetch("/api/admin/roles", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: role.title,
          track: role.track,
          department: role.department && role.department !== "Flowmingo ATS" ? role.department : "Operations",
          location: "Lucknow / Hybrid",
          import_flowmingo_project_id: role.flowmingo_project_id,
          import_flowmingo_job_post_id: role.flowmingo_job_post_id || "",
          sync_to_flowmingo: false,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast.error(data.error || "Could not import role from Flowmingo.")
        return
      }
      toast.success(`"${role.title}" imported to Company Portal (/careers)! Click Edit to add salary & T&C.`)
      await Promise.all([fetchOpenRoles(), fetchJobAssignments()])
    } finally {
      setUpdatingId(null)
    }
  }

  async function handleDeleteRole(role: OpenRole) {
    const confirmMsg = role.isFlowmingoOnly
      ? `Delete "${role.title}" from Flowmingo?\n\nThis will unpublish its job post, archive the project in Flowmingo, and remove it from the Assessment Portal (Turso).`
      : `Delete "${role.title}"?\n\nThis will remove it from Company Portal (/careers) and Assessment Portal (Turso), and unpublish + archive it in Flowmingo.`
    if (!window.confirm(confirmMsg)) return

    setUpdatingId(role.recordId)
    try {
      const qs = new URLSearchParams({ recordId: role.recordId })
      if (role.flowmingo_project_id) qs.set("flowmingoProjectId", role.flowmingo_project_id)
      if (role.flowmingo_job_post_id) qs.set("flowmingoJobPostId", role.flowmingo_job_post_id)

      const res = await fetch(`/api/admin/roles?${qs.toString()}`, {
        method: "DELETE",
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast.error(data.error || `Could not delete "${role.title}".`)
        return
      }

      setOpenRoles((prev) => prev.filter((r) => r.recordId !== role.recordId))
      if (data.flowmingo?.ok) {
        toast.success(`Deleted "${role.title}" and archived/unpublished in Flowmingo.`)
      } else if (data.flowmingo?.error) {
        toast.warning(`Deleted locally, but Flowmingo returned: ${data.flowmingo.error}`)
      } else {
        toast.success(`Deleted "${role.title}".`)
      }
      await Promise.all([fetchOpenRoles(), fetchJobAssignments()])
    } finally {
      setUpdatingId(null)
    }
  }

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return applicants.filter((a) => {
      if (filterEval !== "ALL" && a.resumeEvaluation !== filterEval) return false
      if (!q) return true
      return (
        a.candidateName.toLowerCase().includes(q) ||
        a.email.toLowerCase().includes(q) ||
        a.phone.toLowerCase().includes(q)
      )
    })
  }, [applicants, query, filterEval])

  const stats = useMemo(
    () => ({
      total: applicants.length,
      pending: applicants.filter((a) => a.resumeEvaluation === "To be evaluated").length,
      passed: applicants.filter((a) => a.resumeEvaluation === "Passed").length,
      hired: applicants.filter((a) => a.hiringStatus === "Hired").length,
    }),
    [applicants]
  )

  return (
    <div className="space-y-6 p-4 sm:p-6 max-w-7xl mx-auto">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="inline-flex items-center gap-2 rounded-full border border-orange-500/30 bg-orange-500/10 px-3 py-1 text-xs font-semibold text-orange-500 mb-2">
            <Briefcase className="h-3.5 w-3.5" />
            Founder &amp; HR Only
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight">
            Hiring &amp; Applicants
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Pre-hire applicants &amp; assessment scores stay in{" "}
            <span className="font-semibold text-foreground">Turso</span>; only selected hires enter Core HR databases (D1 / Supabase / MongoDB).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              fetchApplicants()
              if (isStrictAdmin) fetchOpenRoles()
            }}
            disabled={loading || rolesLoading}
            className="inline-flex items-center gap-2 rounded-xl border border-border bg-card px-3.5 py-2 text-xs font-semibold hover:bg-accent transition-colors cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading || rolesLoading ? "animate-spin" : ""}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={handleSyncFlowmingo}
            disabled={syncingFlowmingo}
            className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-red-600 to-orange-500 px-3.5 py-2 text-xs font-bold text-white shadow-sm hover:opacity-95 transition-opacity disabled:opacity-60 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncingFlowmingo ? "animate-spin" : ""}`} />
            {syncingFlowmingo ? "Syncing..." : "Sync Flowmingo → Turso"}
          </button>
          <button
            type="button"
            onClick={handleOpenExamCoordinator}
            disabled={openingCoordinator}
            className="inline-flex items-center gap-2 rounded-xl border border-orange-500/40 bg-orange-500/10 px-3.5 py-2 text-xs font-bold text-orange-500 hover:bg-orange-500/20 transition-colors cursor-pointer"
          >
            <span>Exam Coordinator</span>
            <ExternalLink className="h-3.5 w-3.5" />
          </button>
          <a
            href={baseUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-2 rounded-xl border border-border bg-card px-3.5 py-2 text-xs font-semibold hover:bg-accent transition-colors"
          >
            <span>{dataStore === "turso" ? "Flowmingo ATS" : "Open in Lark Base"}</span>
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        </div>
      </div>

      {/* Mode Switcher Tabs (Open Roles strictly visible to Founder / Admin) */}
      <div className="flex items-center gap-2 border-b border-border pb-3">
        <button
          type="button"
          onClick={() => setActiveTab("applicants")}
          className={`rounded-xl px-4 py-2 text-xs font-bold transition-all cursor-pointer ${
            activeTab === "applicants"
              ? "bg-gradient-to-r from-red-600 to-orange-500 text-white shadow-sm"
              : "bg-card border border-border text-muted-foreground hover:text-foreground"
          }`}
        >
          Applicants ({applicants.length})
        </button>

        {isStrictAdmin && (
          <button
            type="button"
            onClick={() => setActiveTab("roles")}
            className={`rounded-xl px-4 py-2 text-xs font-bold transition-all cursor-pointer ${
              activeTab === "roles"
                ? "bg-gradient-to-r from-red-600 to-orange-500 text-white shadow-sm"
                : "bg-card border border-border text-muted-foreground hover:text-foreground"
            }`}
          >
            Manage Open Roles ({openRoles.filter((r) => r.status === "Recruiting").length} Active)
          </button>
        )}
      </div>

      {activeTab === "applicants" ? (
        <>
          {/* KPI Cards */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-2xl border border-border bg-card p-4">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Total Applicants</span>
                <Users className="h-4 w-4 text-orange-500" />
              </div>
              <p className="mt-2 text-2xl font-extrabold">{stats.total}</p>
            </div>
            <div className="rounded-2xl border border-border bg-card p-4">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Pending Review</span>
                <Clock className="h-4 w-4 text-amber-500" />
              </div>
              <p className="mt-2 text-2xl font-extrabold">{stats.pending}</p>
            </div>
            <div className="rounded-2xl border border-border bg-card p-4">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Shortlisted</span>
                <CheckCircle2 className="h-4 w-4 text-emerald-500" />
              </div>
              <p className="mt-2 text-2xl font-extrabold">{stats.passed}</p>
            </div>
            <div className="rounded-2xl border border-border bg-card p-4">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Hired</span>
                <ShieldCheck className="h-4 w-4 text-blue-500" />
              </div>
              <p className="mt-2 text-2xl font-extrabold">{stats.hired}</p>
            </div>
          </div>

          {/* Search + Filter */}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative flex-1 max-w-md">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search by name, email, or phone..."
                className="w-full h-10 rounded-xl border border-border bg-card pl-10 pr-4 text-sm focus:border-orange-500 focus:outline-none"
              />
            </div>
            <div className="flex items-center gap-2">
              {["ALL", ...EVAL_OPTIONS].map((opt) => (
                <button
                  key={opt}
                  type="button"
                  onClick={() => setFilterEval(opt)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold border transition-colors cursor-pointer ${
                    filterEval === opt
                      ? "border-orange-500 bg-orange-500/15 text-orange-500"
                      : "border-border bg-card text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {opt === "ALL" ? "All" : opt}
                </button>
              ))}
            </div>
          </div>

          {error && (
            <div className="flex items-center gap-2.5 rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-500">
              <AlertCircle className="h-5 w-5 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* Applicants Table */}
          <div className="overflow-hidden rounded-2xl border border-border bg-card">
            {loading ? (
              <div className="p-12 text-center text-sm text-muted-foreground">
                Loading live applications from Turso recruiting store...
              </div>
            ) : filtered.length === 0 ? (
              <div className="p-12 text-center text-sm text-muted-foreground">
                No applications in Turso yet. Click{" "}
                <button
                  type="button"
                  onClick={handleSyncFlowmingo}
                  className="font-semibold text-orange-500 underline cursor-pointer"
                >
                  Sync Flowmingo → Turso
                </button>{" "}
                or share{" "}
                <a
                  href="https://assessment.zivicnexus.com"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-semibold text-orange-500 underline"
                >
                  assessment.zivicnexus.com
                </a>
                !
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-border bg-muted/40 text-xs uppercase text-muted-foreground">
                    <tr>
                      <th className="px-4 py-3 font-semibold">Candidate</th>
                      <th className="px-4 py-3 font-semibold">Contact</th>
                      <th className="px-4 py-3 font-semibold">CV &amp; Fit</th>
                      <th className="px-4 py-3 font-semibold">Assessment (R1 / R2)</th>
                      <th className="px-4 py-3 font-semibold">Evaluation</th>
                      <th className="px-4 py-3 font-semibold">Interview</th>
                      <th className="px-4 py-3 font-semibold">Hiring</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {filtered.map((a) => (
                      <tr key={a.recordId} className="hover:bg-muted/20 transition-colors">
                        <td className="px-4 py-3.5 align-top">
                          <div className="flex items-start gap-3">
                            {a.passportPhotoUrl ? (
                              <a
                                href={a.passportPhotoUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                title="View passport photo"
                                className="shrink-0"
                              >
                                <img
                                  src={a.passportPhotoUrl}
                                  alt={a.candidateName || "Applicant"}
                                  className="h-11 w-11 rounded-xl object-cover border border-border hover:ring-2 hover:ring-orange-500 transition-all"
                                />
                              </a>
                            ) : (
                              <div className="h-11 w-11 rounded-xl bg-muted flex items-center justify-center text-xs font-bold text-muted-foreground shrink-0">
                                {(a.candidateName || "?").slice(0, 2).toUpperCase()}
                              </div>
                            )}
                            <div>
                              <div className="font-semibold text-foreground">{a.candidateName || "Unnamed"}</div>
                              <div className="mt-1 flex flex-wrap items-center gap-1.5">
                            {a.verified && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-500">
                                <ShieldCheck className="h-3 w-3" />
                                OTP Verified
                              </span>
                            )}
                              {a.channel && (
                                <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
                                  {a.channel}
                                </span>
                              )}
                              </div>
                            </div>
                          </div>
                        </td>

                        <td className="px-4 py-3.5 align-top space-y-1 text-xs">
                          {a.email && (
                            <a
                              href={`mailto:${a.email}`}
                              className="flex items-center gap-1.5 text-foreground hover:text-orange-500"
                            >
                              <Mail className="h-3.5 w-3.5 text-orange-500 shrink-0" />
                              <span>{a.email}</span>
                            </a>
                          )}
                          {a.phone && (
                            <a
                              href={`https://wa.me/${a.phone.replace(/[^\d]/g, "")}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="flex items-center gap-1.5 text-muted-foreground hover:text-emerald-500"
                            >
                              <Phone className="h-3.5 w-3.5 text-emerald-500 shrink-0" />
                              <span>{a.phone}</span>
                            </a>
                          )}
                        </td>

                        <td className="px-4 py-3.5 align-top space-y-1.5">
                          {a.cvScore !== null && a.cvScore !== undefined && (
                            <div className="inline-flex items-center rounded-md bg-orange-500/15 border border-orange-500/30 px-2 py-0.5 text-[11px] font-bold text-orange-500">
                              CV Fit: {a.cvScore}
                            </div>
                          )}
                          {a.cvLink ? (
                            <a
                              href={a.cvLink}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1.5 rounded-lg border border-orange-500/30 bg-orange-500/10 px-2.5 py-1 text-xs font-semibold text-orange-500 hover:bg-orange-500/20 w-fit"
                            >
                              <FileText className="h-3.5 w-3.5" />
                              <span>View CV PDF</span>
                            </a>
                          ) : a.resumes.length > 0 ? (
                            <div className="flex flex-col gap-1.5">
                              {a.resumes.map((r) => (
                                <a
                                  key={r.file_token}
                                  href={`/api/admin/applicants/resume?file_token=${encodeURIComponent(r.file_token)}&name=${encodeURIComponent(r.name)}`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1.5 rounded-lg border border-orange-500/30 bg-orange-500/10 px-2.5 py-1 text-xs font-semibold text-orange-500 hover:bg-orange-500/20 w-fit"
                                >
                                  <FileText className="h-3.5 w-3.5" />
                                  <span className="max-w-[140px] truncate">{r.name}</span>
                                </a>
                              ))}
                            </div>
                          ) : (
                            <span className="text-xs text-muted-foreground">No CV link</span>
                          )}
                        </td>

                        <td className="px-4 py-3.5 align-top space-y-1.5 text-xs">
                          {a.accessCode ? (
                            <>
                              <div className="flex items-center gap-1.5">
                                <span className="text-[10px] text-muted-foreground">Code:</span>
                                <button
                                  type="button"
                                  onClick={() => {
                                    void navigator.clipboard?.writeText(a.accessCode || "")
                                    toast.success(`Copied access code ${a.accessCode}`)
                                  }}
                                  className="inline-flex items-center gap-1 rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] font-bold hover:bg-accent cursor-pointer"
                                  title="Copy assessment access code"
                                >
                                  {a.accessCode}
                                  <Copy className="h-2.5 w-2.5 opacity-60" />
                                </button>
                              </div>
                              <div className="text-[11px] text-muted-foreground">
                                R1 (60m):{" "}
                                <span className="font-semibold text-foreground">
                                  {a.r1Score !== null && a.r1Score !== undefined
                                    ? a.r1Score
                                    : (a.r1Status || "pending").replace(/_/g, " ")}
                                </span>
                              </div>
                              <div className="text-[11px] text-muted-foreground">
                                R2 (60m):{" "}
                                <span className="font-semibold text-foreground">
                                  {(a.r2Score ?? a.flowmingoScore) !== null &&
                                  (a.r2Score ?? a.flowmingoScore) !== undefined
                                    ? (a.r2Score ?? a.flowmingoScore)
                                    : (a.r2Status || a.flowmingoStatus || "pending").replace(/_/g, " ")}
                                </span>
                              </div>
                              <div className="text-[11px] text-muted-foreground">
                                R3 AI (20m):{" "}
                                <span className="font-semibold text-foreground">
                                  {a.r3Score !== null && a.r3Score !== undefined
                                    ? a.r3Score
                                    : (a.r3Status || "pending").replace(/_/g, " ")}
                                </span>
                              </div>
                              {a.finalScore !== null && a.finalScore !== undefined && (
                                <div className="inline-flex items-center rounded-md bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 text-[11px] font-bold text-emerald-500">
                                  Final: {a.finalScore}
                                </div>
                              )}
                              <button
                                type="button"
                                disabled={sendingExamId === a.recordId}
                                onClick={() => handleSendExamInvite(a)}
                                className="inline-flex items-center gap-1 rounded-lg border border-orange-500/30 bg-orange-500/10 px-2 py-1 text-[11px] font-semibold text-orange-500 hover:bg-orange-500/20 disabled:opacity-50 cursor-pointer"
                              >
                                <Send className="h-3 w-3" />
                                {sendingExamId === a.recordId
                                  ? "Sending..."
                                  : a.examInviteSentAt
                                    ? "Resend Portal Link"
                                    : "Send Portal Link"}
                              </button>
                            </>
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </td>

                        <td className="px-4 py-3.5 align-top">
                          <select
                            disabled={updatingId === a.recordId}
                            value={a.resumeEvaluation}
                            onChange={(e) =>
                              updateField(a.recordId, { resumeEvaluation: e.target.value })
                            }
                            className="rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs font-medium"
                          >
                            {EVAL_OPTIONS.map((o) => (
                              <option key={o} value={o}>
                                {o}
                              </option>
                            ))}
                          </select>
                        </td>

                        <td className="px-4 py-3.5 align-top">
                          <select
                            disabled={updatingId === a.recordId}
                            value={a.interviewProgress}
                            onChange={(e) =>
                              updateField(a.recordId, { interviewProgress: e.target.value })
                            }
                            className="rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs font-medium max-w-[170px]"
                          >
                            {INTERVIEW_OPTIONS.map((o) => (
                              <option key={o || "none"} value={o}>
                                {o || "— Not scheduled —"}
                              </option>
                            ))}
                          </select>
                        </td>

                        <td className="px-4 py-3.5 align-top space-y-2">
                          {(() => {
                            const emailLower = a.email ? a.email.trim().toLowerCase() : ""
                            const offerLog = emailLower ? offersByEmail[emailLower] : undefined
                            const assigned =
                              (emailLower ? assignmentsByEmail[emailLower] : undefined) ||
                              (offerLog?.official_email
                                ? assignmentsByEmail[offerLog.official_email.toLowerCase()]
                                : undefined)
                            const isRejected =
                              a.resumeEvaluation === "Rejected" || a.hiringStatus === "Not hired"
                            const hasDecision =
                              Boolean(offerLog) || a.hiringStatus === "Hired" || isRejected

                            return (
                              <div className="space-y-1.5">
                                {!hasDecision ? (
                                  /* Show Accept / Reject ONLY while candidate decision is pending */
                                  <div className="flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      disabled={updatingId === a.recordId || !a.email}
                                      onClick={() => openAssignModal(a, true)}
                                      className="flex-1 inline-flex items-center justify-center gap-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 px-2.5 py-1.5 text-xs font-bold text-white cursor-pointer disabled:opacity-50"
                                    >
                                      <CheckCircle2 className="h-3.5 w-3.5" />
                                      Accept
                                    </button>
                                    <button
                                      type="button"
                                      disabled={updatingId === a.recordId}
                                      onClick={() =>
                                        updateField(a.recordId, { resumeEvaluation: "Rejected" })
                                      }
                                      title="Send rejection email & permanently purge"
                                      className="flex-1 inline-flex items-center justify-center gap-1 rounded-lg border border-red-500/40 bg-red-500/10 hover:bg-red-500/20 px-2.5 py-1.5 text-xs font-bold text-red-400 cursor-pointer disabled:opacity-50"
                                    >
                                      <X className="h-3.5 w-3.5" />
                                      Reject
                                    </button>
                                  </div>
                                ) : (
                                  /* Clear post-decision status & next action */
                                  <div className="space-y-1.5">
                                    {offerLog ? (
                                      <div className="flex flex-wrap items-center gap-1.5">
                                        <span
                                          className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-bold ${
                                            offerLog.status === "accepted"
                                              ? "bg-emerald-500/20 text-emerald-400"
                                              : offerLog.status === "declined"
                                              ? "bg-red-500/20 text-red-400"
                                              : "bg-blue-500/20 text-blue-400"
                                          }`}
                                        >
                                          {offerLog.status === "accepted"
                                            ? "Offer Accepted ✓"
                                            : offerLog.status === "declined"
                                            ? "Offer Declined"
                                            : "Offer Sent — Awaiting Signature"}
                                        </span>
                                        {offerLog.token && (
                                          <a
                                            href={`/api/offers/${encodeURIComponent(offerLog.token)}/pdf`}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="inline-flex items-center gap-1 rounded-md border border-blue-500/30 bg-blue-500/10 hover:bg-blue-500/20 px-2 py-0.5 text-[10px] font-bold text-blue-400"
                                            title={offerLog.offer_ref || "Open official Offer Letter PDF"}
                                          >
                                            <FileText className="h-3 w-3" />
                                            {offerLog.status === "accepted" ? "Signed PDF" : "Offer PDF"}
                                          </a>
                                        )}
                                        {(offerLog.status === "sent" || offerLog.status === "declined") &&
                                          a.email && (
                                            <button
                                              type="button"
                                              onClick={() => openAssignModal(a, true)}
                                              className="inline-flex items-center gap-1 rounded-md border border-amber-500/35 bg-amber-500/10 hover:bg-amber-500/20 px-2 py-0.5 text-[10px] font-bold text-amber-400 cursor-pointer"
                                            >
                                              <RefreshCw className="h-3 w-3" />
                                              Resend Offer
                                            </button>
                                          )}
                                      </div>
                                    ) : isRejected ? (
                                      <span className="inline-flex items-center gap-1 rounded-md bg-red-500/20 px-2 py-0.5 text-[10px] font-bold text-red-400">
                                        Rejected
                                      </span>
                                    ) : (
                                      <div className="flex flex-wrap items-center gap-1.5">
                                        <span className="inline-flex items-center gap-1 rounded-md bg-emerald-500/20 px-2 py-0.5 text-[10px] font-bold text-emerald-400">
                                          Hired ✓
                                        </span>
                                        {a.email && (
                                          <button
                                            type="button"
                                            onClick={() => openAssignModal(a, true)}
                                            className="inline-flex items-center gap-1 rounded-md border border-emerald-500/35 bg-emerald-500/10 hover:bg-emerald-500/20 px-2 py-0.5 text-[10px] font-bold text-emerald-400 cursor-pointer"
                                          >
                                            <Send className="h-3 w-3" />
                                            Send Offer
                                          </button>
                                        )}
                                      </div>
                                    )}

                                    {/* Official @team.zivicnexus.com Credentials Step after Offer Accepted */}
                                    {offerLog?.status === "accepted" && offerLog.id && (
                                      offerLog.credentials_sent_at ? (
                                        <div className="flex flex-wrap items-center gap-1.5">
                                          <span
                                            className="inline-flex items-center gap-1 rounded-md bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 text-[10px] font-bold text-emerald-400"
                                            title={`Credentials sent by ${offerLog.credentials_sent_by || "Admin"}`}
                                          >
                                            <KeyRound className="h-3 w-3 shrink-0" />
                                            Official ID sent ✓ ({offerLog.official_email})
                                          </span>
                                          {offerLog.employee_id && (
                                            <span
                                              className="inline-flex items-center gap-1 rounded-md bg-indigo-500/15 border border-indigo-500/30 px-2 py-0.5 text-[10px] font-mono font-bold text-indigo-300"
                                              title="Unique Zivic Nexus Employee ID"
                                            >
                                              Emp ID: {offerLog.employee_id}
                                            </span>
                                          )}
                                          {canManageOfficial && (
                                            <button
                                              type="button"
                                              onClick={() => openCredentialsModal(a, offerLog)}
                                              className="inline-flex items-center gap-1 rounded-md border border-border bg-muted/40 hover:bg-muted px-2 py-0.5 text-[10px] font-semibold text-muted-foreground cursor-pointer"
                                            >
                                              Resend Credentials
                                            </button>
                                          )}
                                        </div>
                                      ) : (
                                        canManageOfficial && (
                                          <button
                                            type="button"
                                            onClick={() => openCredentialsModal(a, offerLog)}
                                            className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-gradient-to-r from-indigo-600 to-violet-600 hover:opacity-95 px-2.5 py-1.5 text-[11px] font-bold text-white cursor-pointer shadow-sm"
                                          >
                                            <KeyRound className="h-3.5 w-3.5" />
                                            Create Official ID &amp; Send Credentials
                                          </button>
                                        )
                                      )
                                    )}
                                  </div>
                                )}

                                {assigned && (
                                  <div
                                    className="inline-flex items-center gap-1 rounded-md bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-500 max-w-[180px] truncate"
                                    title={`${assigned.role_title} · ₹${Number(assigned.monthly_salary || 0).toLocaleString("en-IN")}/mo`}
                                  >
                                    <BadgeCheck className="h-3 w-3 shrink-0" />
                                    <span className="truncate">{assigned.role_title}</span>
                                  </div>
                                )}
                                {a.email && !isRejected && (
                                  <button
                                    type="button"
                                    onClick={() => openAssignModal(a, false)}
                                    className="inline-flex items-center gap-1 rounded-lg border border-orange-500/30 bg-orange-500/10 px-2 py-1 text-[11px] font-semibold text-orange-500 hover:bg-orange-500/20 cursor-pointer"
                                  >
                                    <IndianRupee className="h-3 w-3" />
                                    {assigned ? "Edit Job & Pay" : "Assign Job & Pay"}
                                  </button>
                                )}
                                {canPurge && (
                                  <button
                                    type="button"
                                    disabled={updatingId === a.recordId}
                                    onClick={() => handleDeleteApplicant(a)}
                                    title="Permanently delete without sending a rejection email"
                                    className="inline-flex items-center gap-1 rounded-lg border border-red-500/30 bg-red-500/5 hover:bg-red-500/15 px-2 py-1 text-[11px] font-semibold text-red-400 cursor-pointer disabled:opacity-50"
                                  >
                                    <Trash2 className="h-3 w-3" />
                                    Delete
                                  </button>
                                )}
                              </div>
                            )
                          })()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      ) : (
        /* ── Founder / Admin-Only Open Roles Manager ─────────── */
        <div className="space-y-6">
          {rolesError && (
            <div className="flex items-center gap-2.5 rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-500">
              <AlertCircle className="h-5 w-5 shrink-0" />
              <span>{rolesError}</span>
            </div>
          )}

          {/* Add New Role Form */}
          <form
            onSubmit={handleAddRole}
            className="rounded-2xl border border-border bg-card p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold flex items-center gap-2">
                {editingRoleId ? (
                  <Pencil className="h-4 w-4 text-orange-500" />
                ) : (
                  <Plus className="h-4 w-4 text-orange-500" />
                )}
                {editingRoleId
                  ? "Edit Open Role (Updates live on assessment.zivicnexus.com)"
                  : "Create Open Role (Publishes live to assessment.zivicnexus.com)"}
              </h2>
              {editingRoleId ? (
                <button
                  type="button"
                  onClick={resetRoleForm}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-muted-foreground hover:text-foreground cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" /> Cancel Edit
                </button>
              ) : (
                <span className="text-[11px] font-semibold text-orange-500">Founder / Admin Only</span>
              )}
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <input
                type="text"
                required
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="Role Title (e.g. Web Developer Intern)"
                className="h-10 rounded-xl border border-border bg-background px-3.5 text-sm sm:col-span-2 focus:border-orange-500 focus:outline-none"
              />
              <select
                value={newTrack}
                onChange={(e) => {
                  const t = e.target.value as "Internship" | "Full-Time"
                  setNewTrack(t)
                  setNewDuration(t === "Full-Time" ? "Full-Time" : "3 – 6 Months")
                  setNewEmploymentType(t === "Full-Time" ? "Full-time" : "Internship")
                }}
                className="h-10 rounded-xl border border-border bg-background px-3 text-sm"
              >
                <option value="Internship">Internship Track</option>
                <option value="Full-Time">Full-Time Role</option>
              </select>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <input
                type="text"
                value={newLocation}
                onChange={(e) => setNewLocation(e.target.value)}
                placeholder="Location (e.g. Lucknow / Remote)"
                className="h-10 rounded-xl border border-border bg-background px-3.5 text-sm focus:border-orange-500 focus:outline-none"
              />
              <input
                type="text"
                value={newDuration}
                onChange={(e) => setNewDuration(e.target.value)}
                placeholder="Duration (e.g. 3 – 6 Months / Full-Time)"
                className="h-10 rounded-xl border border-border bg-background px-3.5 text-sm focus:border-orange-500 focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <input
                type="text"
                value={newCompensation}
                onChange={(e) => setNewCompensation(e.target.value)}
                placeholder="Stipend / Salary Display Label (e.g. ₹15,000 / month + PPO)"
                className="h-10 rounded-xl border border-border bg-background px-3.5 text-sm focus:border-orange-500 focus:outline-none"
              />
              <input
                type="text"
                value={newWorkTimings}
                onChange={(e) => setNewWorkTimings(e.target.value)}
                placeholder="Work Timings (e.g. Mon–Sat, 10:00 AM – 6:30 PM IST)"
                className="h-10 rounded-xl border border-border bg-background px-3.5 text-sm focus:border-orange-500 focus:outline-none"
              />
            </div>

            {/* Structured Flowmingo ATS Job Post Columns */}
            <div className="rounded-xl border border-violet-500/25 bg-violet-500/5 p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-bold uppercase tracking-wider text-violet-400">
                  Flowmingo ATS Job Post Columns (Locks Exact Values — No AI Guessing)
                </p>
                <label className="inline-flex items-center gap-2 text-xs font-medium text-foreground cursor-pointer">
                  <input
                    type="checkbox"
                    checked={newSyncToFlowmingo}
                    onChange={(e) => setNewSyncToFlowmingo(e.target.checked)}
                    className="rounded border-border"
                  />
                  {editingRoleId ? "Update Flowmingo Job Post on Save" : "Auto-Publish to Flowmingo"}
                </label>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
                <label className="flex flex-col text-[11px] font-semibold text-muted-foreground gap-1">
                  Workplace Type
                  <select
                    value={newWorkplaceType}
                    onChange={(e) =>
                      setNewWorkplaceType(e.target.value as "Remote" | "Hybrid" | "On-site")
                    }
                    className="h-9 rounded-lg border border-border bg-background px-3 text-sm text-foreground focus:border-violet-500 focus:outline-none"
                  >
                    <option value="Hybrid">Hybrid</option>
                    <option value="Remote">Remote</option>
                    <option value="On-site">On-site</option>
                  </select>
                </label>
                <label className="flex flex-col text-[11px] font-semibold text-muted-foreground gap-1">
                  Employment Type
                  <select
                    value={newEmploymentType}
                    onChange={(e) =>
                      setNewEmploymentType(
                        e.target.value as "Internship" | "Full-time" | "Part-time" | "Contract"
                      )
                    }
                    className="h-9 rounded-lg border border-border bg-background px-3 text-sm text-foreground focus:border-violet-500 focus:outline-none"
                  >
                    <option value="Internship">Internship</option>
                    <option value="Full-time">Full-time</option>
                    <option value="Part-time">Part-time</option>
                    <option value="Contract">Contract</option>
                  </select>
                </label>
                <label className="flex flex-col text-[11px] font-semibold text-muted-foreground gap-1">
                  City
                  <input
                    type="text"
                    value={newLocationCity}
                    onChange={(e) => setNewLocationCity(e.target.value)}
                    placeholder="e.g. Lucknow"
                    className="h-9 rounded-lg border border-border bg-background px-3 text-sm text-foreground focus:border-violet-500 focus:outline-none"
                  />
                </label>
                <label className="flex flex-col text-[11px] font-semibold text-muted-foreground gap-1">
                  State
                  <input
                    type="text"
                    value={newLocationState}
                    onChange={(e) => setNewLocationState(e.target.value)}
                    placeholder="e.g. Uttar Pradesh"
                    className="h-9 rounded-lg border border-border bg-background px-3 text-sm text-foreground focus:border-violet-500 focus:outline-none"
                  />
                </label>
                <label className="flex flex-col text-[11px] font-semibold text-muted-foreground gap-1">
                  Country
                  <input
                    type="text"
                    value={newLocationCountry}
                    onChange={(e) => setNewLocationCountry(e.target.value)}
                    placeholder="e.g. India"
                    className="h-9 rounded-lg border border-border bg-background px-3 text-sm text-foreground focus:border-violet-500 focus:outline-none"
                  />
                </label>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <label className="flex flex-col text-[11px] font-semibold text-muted-foreground gap-1">
                  Salary Min (Monthly)
                  <input
                    type="number"
                    min={0}
                    step="500"
                    value={newSalaryMin}
                    onChange={(e) => setNewSalaryMin(e.target.value)}
                    placeholder="Blank/0 = Unpaid or Negotiable"
                    className="h-9 rounded-lg border border-border bg-background px-3 text-sm text-foreground focus:border-violet-500 focus:outline-none"
                  />
                </label>
                <label className="flex flex-col text-[11px] font-semibold text-muted-foreground gap-1">
                  Salary Max (Monthly)
                  <input
                    type="number"
                    min={0}
                    step="500"
                    value={newSalaryMax}
                    onChange={(e) => setNewSalaryMax(e.target.value)}
                    placeholder="Blank = Same as Min"
                    className="h-9 rounded-lg border border-border bg-background px-3 text-sm text-foreground focus:border-violet-500 focus:outline-none"
                  />
                </label>
                <label className="flex flex-col text-[11px] font-semibold text-muted-foreground gap-1">
                  Currency
                  <input
                    type="text"
                    value={newSalaryCurrency}
                    onChange={(e) => setNewSalaryCurrency(e.target.value.toUpperCase())}
                    placeholder="INR"
                    maxLength={3}
                    className="h-9 rounded-lg border border-border bg-background px-3 text-sm uppercase text-foreground focus:border-violet-500 focus:outline-none"
                  />
                </label>
                <label className="flex flex-col text-[11px] font-semibold text-muted-foreground gap-1">
                  Flowmingo Public Apply URL (Optional)
                  <input
                    type="url"
                    value={newFlowmingoApplyUrl}
                    onChange={(e) => setNewFlowmingoApplyUrl(e.target.value)}
                    placeholder="https://flowmingo.ai/..."
                    className="h-9 rounded-lg border border-border bg-background px-3 text-sm text-foreground focus:border-violet-500 focus:outline-none"
                  />
                </label>
              </div>
              <div className="pt-2 border-t border-violet-500/20 space-y-2">
                <p className="text-[11px] font-semibold text-violet-400">
                  Flowmingo Assessment Pipeline (100% Hosted on Flowmingo — 0 Load on Zivic Servers)
                </p>
                <div className="flex flex-wrap gap-2">
                  {[
                    { id: "cv_evaluation", label: "R1: CV Evaluation (Auto)", locked: true },
                    { id: "skill_test", label: "R2: Skill / MCQ Test (20m)", locked: false },
                    { id: "technical_test", label: "R2: Technical / Coding Test (20m)", locked: false },
                    { id: "showcase", label: "R2 Alt: Showcase", locked: false },
                    { id: "role_play", label: "R2 Alt: Role-Play", locked: false },
                    { id: "ai_interview", label: "R3: AI Interview (20m)", locked: false },
                  ].map((item) => {
                    const checked = item.locked || newFlowmingoAssessments.includes(item.id)
                    return (
                      <label
                        key={item.id}
                        className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium cursor-pointer ${
                          checked
                            ? "border-violet-500/50 bg-violet-500/15 text-foreground"
                            : "border-border bg-background text-muted-foreground"
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={item.locked}
                          onChange={(e) => {
                            if (item.locked) return
                            setNewFlowmingoAssessments((prev) =>
                              e.target.checked
                                ? Array.from(new Set([...prev, item.id]))
                                : prev.filter((x) => x !== item.id)
                            )
                          }}
                          className="accent-violet-500"
                        />
                        {item.label}
                      </label>
                    )
                  })}
                </div>
              </div>
              <p className="text-[10px] text-muted-foreground">
                Creates all checked assessments in Flowmingo automatically (free plan: up to 20 mins per round). Open Flowmingo once per role to customize questions &amp; answers before inviting candidates from <strong>assessment.zivicnexus.com/admin</strong>.
              </p>
            </div>

            {/* Structured Payroll & Daily Pay Grade */}
            <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/5 p-3.5 space-y-2.5">
              <p className="text-xs font-bold uppercase tracking-wider text-emerald-500 flex items-center gap-1.5">
                <IndianRupee className="h-3.5 w-3.5" />
                Payroll &amp; Daily Pay Grade (Auto-Applied When Hired)
              </p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <label className="flex flex-col text-[11px] font-semibold text-muted-foreground gap-1">
                  Monthly Salary / Stipend (₹)
                  <input
                    type="number"
                    min={0}
                    step="100"
                    value={newMonthlySalary}
                    onChange={(e) => setNewMonthlySalary(e.target.value)}
                    placeholder="e.g. 18000"
                    className="h-9 rounded-lg border border-border bg-background px-3 text-sm text-foreground focus:border-orange-500 focus:outline-none"
                  />
                </label>
                <label className="flex flex-col text-[11px] font-semibold text-muted-foreground gap-1">
                  Daily Target Hours (Full Day Pay)
                  <input
                    type="number"
                    min={1}
                    max={24}
                    step="0.5"
                    value={newDailyHours}
                    onChange={(e) => setNewDailyHours(e.target.value)}
                    placeholder="9"
                    className="h-9 rounded-lg border border-border bg-background px-3 text-sm text-foreground focus:border-orange-500 focus:outline-none"
                  />
                </label>
                <label className="flex flex-col text-[11px] font-semibold text-muted-foreground gap-1">
                  Working Days / Month
                  <input
                    type="number"
                    min={1}
                    max={31}
                    step="1"
                    value={newWorkingDays}
                    onChange={(e) => setNewWorkingDays(e.target.value)}
                    placeholder="26"
                    className="h-9 rounded-lg border border-border bg-background px-3 text-sm text-foreground focus:border-orange-500 focus:outline-none"
                  />
                </label>
                <label className="flex flex-col text-[11px] font-semibold text-muted-foreground gap-1">
                  Mandatory Notice Period (Days)
                  <input
                    type="number"
                    min={0}
                    max={180}
                    step="1"
                    value={newNoticeDays}
                    onChange={(e) => setNewNoticeDays(e.target.value)}
                    placeholder="e.g. 15 or 30"
                    className="h-9 rounded-lg border border-border bg-background px-3 text-sm text-foreground focus:border-orange-500 focus:outline-none"
                  />
                </label>
              </div>
              {Number(newMonthlySalary) > 0 && Number(newWorkingDays) > 0 && Number(newDailyHours) > 0 && (() => {
                const sal = Number(newMonthlySalary)
                const bPct = Math.max(50, Math.min(100, Number(newBasicPct) || 50))
                const hPct = Math.max(0, Math.min(100 - bPct, Number(newHraPct) || 25))
                const stat = computeStatutoryCompensation({
                  grossMonthlyInr: sal,
                  contractedGrossMonthlyInr: sal,
                  activeCompanyHeadcount: 0,
                  tenureYears: 0,
                  basicPct: bPct,
                  hraPct: hPct,
                  workState: "UP",
                  taxRegime: "new",
                })
                return (
                  <div className="space-y-1.5 pt-1 border-t border-emerald-500/20">
                    <p className="text-[11px] text-emerald-500/90">
                      Daily Pay Grade: <strong>₹{Math.round(sal / Number(newWorkingDays)).toLocaleString("en-IN")}/day</strong> for {newDailyHours}h · Prorated rate: <strong>₹{Math.round(sal / Number(newWorkingDays) / Number(newDailyHours)).toLocaleString("en-IN")}/hr</strong>
                    </p>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                      <div className="rounded-lg bg-background/80 border border-border px-2.5 py-1.5">
                        <span className="text-muted-foreground block">Basic ({bPct}%)</span>
                        <strong>₹{stat.basicPlusDaInr.toLocaleString("en-IN")}</strong>
                      </div>
                      <div className="rounded-lg bg-background/80 border border-border px-2.5 py-1.5">
                        <span className="text-muted-foreground block">HRA ({hPct}%) / Special</span>
                        <strong>₹{stat.hraInr.toLocaleString("en-IN")} / ₹{stat.specialAllowanceInr.toLocaleString("en-IN")}</strong>
                      </div>
                      <div className="rounded-lg bg-background/80 border border-border px-2.5 py-1.5">
                        <span className="text-muted-foreground block">EPF / ESIC / PT / TDS</span>
                        <strong>₹{stat.epfEmployeeInr} / ₹{stat.esicEmployeeInr} / ₹{stat.professionalTaxInr} / ₹{stat.tdsMonthlyInr}</strong>
                      </div>
                      <div className="rounded-lg bg-emerald-500/10 border border-emerald-500/30 px-2.5 py-1.5">
                        <span className="text-emerald-600 dark:text-emerald-400 block">Est. Net Take-Home</span>
                        <strong className="text-emerald-600 dark:text-emerald-400">₹{stat.netTakeHomeEstimateInr.toLocaleString("en-IN")}/mo</strong>
                      </div>
                    </div>
                    <p className="text-[10px] text-muted-foreground">
                      In Words: <strong>{stat.netTakeHomeWords}</strong> (EPF = ₹0 while active org headcount &lt; 20; ESIC checked on contracted gross ≤ ₹21,000)
                    </p>
                  </div>
                )
              })()}
            </div>

            {/* Probation, Joining Location & Monthly Regularization Quota */}
            <div className="rounded-xl border border-indigo-500/25 bg-indigo-500/5 p-3.5 space-y-2.5">
              <p className="text-xs font-bold uppercase tracking-wider text-indigo-400">
                Probation, Joining Location &amp; Attendance Regularization Policy
              </p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <label className="flex flex-col text-[11px] font-semibold text-muted-foreground gap-1">
                  Probation Period (Days)
                  <input
                    type="number"
                    min={0}
                    max={365}
                    value={newProbationDays}
                    onChange={(e) => setNewProbationDays(e.target.value)}
                    placeholder="90 (Full-Time) / 0 (Intern)"
                    className="h-9 rounded-lg border border-border bg-background px-3 text-sm text-foreground focus:border-orange-500 focus:outline-none"
                  />
                </label>
                <label className="flex flex-col text-[11px] font-semibold text-muted-foreground gap-1">
                  Probation Notice (Days)
                  <input
                    type="number"
                    min={0}
                    max={90}
                    value={newProbationNoticeDays}
                    onChange={(e) => setNewProbationNoticeDays(e.target.value)}
                    placeholder="15"
                    className="h-9 rounded-lg border border-border bg-background px-3 text-sm text-foreground focus:border-orange-500 focus:outline-none"
                  />
                </label>
                <label className="flex flex-col text-[11px] font-semibold text-muted-foreground gap-1">
                  Joining Location (Offer Letter)
                  <input
                    type="text"
                    value={newJoiningLocation}
                    onChange={(e) => setNewJoiningLocation(e.target.value)}
                    placeholder="Lucknow / Hybrid"
                    className="h-9 rounded-lg border border-border bg-background px-3 text-sm text-foreground focus:border-orange-500 focus:outline-none"
                  />
                </label>
                <label className="flex flex-col text-[11px] font-semibold text-muted-foreground gap-1">
                  Monthly Regularizations (n)
                  <input
                    type="number"
                    min={0}
                    max={10}
                    value={newMonthlyRegularizations}
                    onChange={(e) => setNewMonthlyRegularizations(e.target.value)}
                    placeholder="2"
                    className="h-9 rounded-lg border border-border bg-background px-3 text-sm text-foreground focus:border-orange-500 focus:outline-none"
                  />
                </label>
              </div>
            </div>

            {/* Examination / Interview Schedule, Requirements & Prerequisites */}
            <div className="rounded-xl border border-sky-500/25 bg-sky-500/5 p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-bold uppercase tracking-wider text-sky-400">
                  Examination / Interview Schedule, Requirements &amp; Prerequisites
                </p>
                <span className="rounded-full border border-sky-500/30 bg-sky-500/10 px-2.5 py-0.5 text-[10px] font-semibold text-sky-300">
                  Mandatory 4-Round Notice Auto-Attached to Every Job Post
                </span>
              </div>
              <p className="text-[11px] text-muted-foreground leading-relaxed">
                <strong>Round 1 (CV Screening)</strong> is reviewed automatically upon submission. Set optional Dates &amp; Timings for <strong>Round 2</strong>, <strong>Round 3</strong>, and <strong>Round 4</strong> below — these publish automatically to <span className="text-foreground font-medium">assessment.zivicnexus.com</span> and Flowmingo.
              </p>

              {/* Per-Round Schedule Rows: R2, R3, R4 */}
              <div className="grid grid-cols-1 gap-2.5 lg:grid-cols-3">
                <div className="rounded-lg border border-sky-500/20 bg-background/60 p-2.5 space-y-2">
                  <p className="text-[11px] font-bold text-sky-400">
                    Round 2 — Technical / Coding / MCQ
                  </p>
                  <label className="flex flex-col text-[10px] font-semibold text-muted-foreground gap-1">
                    R2 Date
                    <input
                      type="date"
                      value={newR2ExamDate}
                      onChange={(e) => setNewR2ExamDate(e.target.value)}
                      className="h-9 rounded-lg border border-border bg-background px-2.5 text-sm text-foreground focus:border-sky-500 focus:outline-none"
                    />
                  </label>
                  <label className="flex flex-col text-[10px] font-semibold text-muted-foreground gap-1">
                    R2 Timings
                    <input
                      type="text"
                      value={newR2ExamTime}
                      onChange={(e) => setNewR2ExamTime(e.target.value)}
                      placeholder="e.g. 11:00 AM – 11:20 AM IST"
                      className="h-9 rounded-lg border border-border bg-background px-2.5 text-sm text-foreground focus:border-sky-500 focus:outline-none"
                    />
                  </label>
                  <label className="flex flex-col text-[10px] font-semibold text-muted-foreground gap-1">
                    R2 Google Meet Link (Optional)
                    <input
                      type="url"
                      value={newR2MeetLink}
                      onChange={(e) => setNewR2MeetLink(e.target.value)}
                      placeholder="https://meet.google.com/..."
                      className="h-9 rounded-lg border border-border bg-background px-2.5 text-xs text-foreground focus:border-sky-500 focus:outline-none"
                    />
                  </label>
                </div>

                <div className="rounded-lg border border-sky-500/20 bg-background/60 p-2.5 space-y-2">
                  <p className="text-[11px] font-bold text-sky-400">
                    Round 3 — AI Interview
                  </p>
                  <label className="flex flex-col text-[10px] font-semibold text-muted-foreground gap-1">
                    R3 Date
                    <input
                      type="date"
                      value={newR3InterviewDate}
                      onChange={(e) => setNewR3InterviewDate(e.target.value)}
                      className="h-9 rounded-lg border border-border bg-background px-2.5 text-sm text-foreground focus:border-sky-500 focus:outline-none"
                    />
                  </label>
                  <label className="flex flex-col text-[10px] font-semibold text-muted-foreground gap-1">
                    R3 Timings
                    <input
                      type="text"
                      value={newR3InterviewTime}
                      onChange={(e) => setNewR3InterviewTime(e.target.value)}
                      placeholder="e.g. 2:00 PM – 2:20 PM IST"
                      className="h-9 rounded-lg border border-border bg-background px-2.5 text-sm text-foreground focus:border-sky-500 focus:outline-none"
                    />
                  </label>
                  <label className="flex flex-col text-[10px] font-semibold text-muted-foreground gap-1">
                    R3 Google Meet Link (Optional)
                    <input
                      type="url"
                      value={newR3MeetLink}
                      onChange={(e) => setNewR3MeetLink(e.target.value)}
                      placeholder="https://meet.google.com/..."
                      className="h-9 rounded-lg border border-border bg-background px-2.5 text-xs text-foreground focus:border-sky-500 focus:outline-none"
                    />
                  </label>
                </div>

                <div className="rounded-lg border border-sky-500/20 bg-background/60 p-2.5 space-y-2">
                  <p className="text-[11px] font-bold text-sky-400">
                    Round 4 — HR Interview (Zivic Nexus)
                  </p>
                  <label className="flex flex-col text-[10px] font-semibold text-muted-foreground gap-1">
                    R4 Date
                    <input
                      type="date"
                      value={newR4HrDate}
                      onChange={(e) => setNewR4HrDate(e.target.value)}
                      className="h-9 rounded-lg border border-border bg-background px-2.5 text-sm text-foreground focus:border-sky-500 focus:outline-none"
                    />
                  </label>
                  <label className="flex flex-col text-[10px] font-semibold text-muted-foreground gap-1">
                    R4 Timings
                    <input
                      type="text"
                      value={newR4HrTime}
                      onChange={(e) => setNewR4HrTime(e.target.value)}
                      placeholder="e.g. 4:00 PM – 5:30 PM IST"
                      className="h-9 rounded-lg border border-border bg-background px-2.5 text-sm text-foreground focus:border-sky-500 focus:outline-none"
                    />
                  </label>
                  <label className="flex flex-col text-[10px] font-semibold text-muted-foreground gap-1">
                    R4 Google Meet Link (Optional)
                    <input
                      type="url"
                      value={newR4MeetLink}
                      onChange={(e) => setNewR4MeetLink(e.target.value)}
                      placeholder="https://meet.google.com/..."
                      className="h-9 rounded-lg border border-border bg-background px-2.5 text-xs text-foreground focus:border-sky-500 focus:outline-none"
                    />
                  </label>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="flex flex-col text-[11px] font-semibold text-muted-foreground gap-1">
                  Overall Exam / Interview Date (Optional Summary)
                  <input
                    type="date"
                    value={newExamDate}
                    onChange={(e) => setNewExamDate(e.target.value)}
                    className="h-9 rounded-lg border border-border bg-background px-3 text-sm text-foreground focus:border-orange-500 focus:outline-none"
                  />
                </label>
                <label className="flex flex-col text-[11px] font-semibold text-muted-foreground gap-1">
                  Method of Examination / Interview (Round 2 Type)
                  <input
                    type="text"
                    value={newExamMethod}
                    onChange={(e) => setNewExamMethod(e.target.value)}
                    placeholder="e.g. Online Coding Test / MCQ Assessment + AI & HR Interview"
                    className="h-9 rounded-lg border border-border bg-background px-3 text-sm text-foreground focus:border-orange-500 focus:outline-none"
                  />
                </label>
                <label className="flex flex-col text-[11px] font-semibold text-muted-foreground gap-1 sm:col-span-2">
                  Syllabus (Comma-Separated Subjects / Topics — shown on assessment.zivicnexus.com)
                  <textarea
                    rows={2}
                    value={newExamSyllabus}
                    onChange={(e) => setNewExamSyllabus(e.target.value)}
                    placeholder="subject1, subject2, subject3 (e.g. Next.js App Router, React Hooks, TypeScript, Node.js & REST APIs, PostgreSQL, MongoDB)"
                    className="rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground focus:border-sky-500 focus:outline-none"
                  />
                </label>
                <label className="flex flex-col text-[11px] font-semibold text-muted-foreground gap-1">
                  Role Requirements
                  <textarea
                    rows={2}
                    value={newRequirements}
                    onChange={(e) => setNewRequirements(e.target.value)}
                    placeholder="e.g. Strong TypeScript/Next.js fundamentals, Git workflow..."
                    className="rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground focus:border-orange-500 focus:outline-none"
                  />
                </label>
                <label className="flex flex-col text-[11px] font-semibold text-muted-foreground gap-1">
                  Prerequisites
                  <textarea
                    rows={2}
                    value={newPrerequisites}
                    onChange={(e) => setNewPrerequisites(e.target.value)}
                    placeholder="e.g. Personal laptop with stable internet, GitHub portfolio..."
                    className="rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground focus:border-orange-500 focus:outline-none"
                  />
                </label>
              </div>
            </div>

            {/* Joining & Onboarding Session Schedule (Included in Offer & Acceptance Emails) */}
            <div className="rounded-xl border border-orange-500/25 bg-orange-500/5 p-3.5 space-y-2.5">
              <p className="text-xs font-bold uppercase tracking-wider text-orange-400 flex items-center gap-1.5">
                <Calendar className="h-3.5 w-3.5" />
                Joining &amp; Onboarding Session Schedule (Included in Offer &amp; Acceptance Emails)
              </p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
                <label className="flex flex-col text-[11px] font-semibold text-muted-foreground gap-1">
                  Default Joining Date
                  <input
                    type="date"
                    value={newDefaultJoiningDate}
                    onChange={(e) => setNewDefaultJoiningDate(e.target.value)}
                    className="h-9 rounded-lg border border-border bg-background px-3 text-sm text-foreground focus:border-orange-500 focus:outline-none"
                  />
                </label>
                <label className="flex flex-col text-[11px] font-semibold text-muted-foreground gap-1">
                  Last Date of Work (Internships)
                  <input
                    type="date"
                    value={newDefaultLastWorkingDate}
                    onChange={(e) => setNewDefaultLastWorkingDate(e.target.value)}
                    min={newDefaultJoiningDate || undefined}
                    className="h-9 rounded-lg border border-border bg-background px-3 text-sm text-foreground focus:border-orange-500 focus:outline-none"
                  />
                </label>
                <label className="flex flex-col text-[11px] font-semibold text-muted-foreground gap-1">
                  Onboarding Date
                  <input
                    type="date"
                    value={newOnboardingDate}
                    onChange={(e) => setNewOnboardingDate(e.target.value)}
                    className="h-9 rounded-lg border border-border bg-background px-3 text-sm text-foreground focus:border-orange-500 focus:outline-none"
                  />
                </label>
                <label className="flex flex-col text-[11px] font-semibold text-muted-foreground gap-1">
                  Onboarding Meeting Timings
                  <input
                    type="text"
                    value={newOnboardingTime}
                    onChange={(e) => setNewOnboardingTime(e.target.value)}
                    placeholder="e.g. 11:00 AM – 12:00 PM IST"
                    className="h-9 rounded-lg border border-border bg-background px-3 text-sm text-foreground focus:border-orange-500 focus:outline-none"
                  />
                </label>
                <label className="flex flex-col text-[11px] font-semibold text-muted-foreground gap-1">
                  Onboarding Meet Link
                  <input
                    type="url"
                    value={newOnboardingMeetLink}
                    onChange={(e) => setNewOnboardingMeetLink(e.target.value)}
                    placeholder="https://meet.google.com/... or Lark link"
                    className="h-9 rounded-lg border border-border bg-background px-3 text-sm text-foreground focus:border-orange-500 focus:outline-none"
                  />
                </label>
              </div>
            </div>

            {/* IT Asset Provisioning (Saved in Cloudflare D1 only; leave blank if 0 assets required) */}
            <div className="rounded-xl border border-cyan-500/30 bg-cyan-500/5 p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[11px] font-bold uppercase tracking-wider text-cyan-400">
                  IT Asset Provisioning (Cloudflare D1 — Leave Blank if 0 Assets Required)
                </p>
                <span className="text-[10px] text-muted-foreground">
                  If filled, Head of Information Technology gets emailed automatically upon selection
                </span>
              </div>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
                <label className="flex flex-col text-[11px] font-semibold text-muted-foreground gap-1">
                  IT Asset Title
                  <input
                    type="text"
                    value={newItAssetTitle}
                    onChange={(e) => setNewItAssetTitle(e.target.value)}
                    placeholder="e.g. Dell Latitude Laptop + ID Card"
                    className="h-9 rounded-lg border border-border bg-background px-3 text-sm text-foreground focus:border-cyan-500 focus:outline-none"
                  />
                </label>
                <label className="flex flex-col text-[11px] font-semibold text-muted-foreground gap-1">
                  Asset Cost / Value (₹)
                  <input
                    type="number"
                    min={0}
                    value={newItAssetCostInr}
                    onChange={(e) => setNewItAssetCostInr(e.target.value)}
                    placeholder="e.g. 55000"
                    className="h-9 rounded-lg border border-border bg-background px-3 text-sm text-foreground focus:border-cyan-500 focus:outline-none"
                  />
                </label>
                <label className="flex flex-col text-[11px] font-semibold text-muted-foreground gap-1">
                  Collection Location
                  <input
                    type="text"
                    value={newItAssetLocation}
                    onChange={(e) => setNewItAssetLocation(e.target.value)}
                    placeholder="e.g. Lucknow HQ — IT Desk"
                    className="h-9 rounded-lg border border-border bg-background px-3 text-sm text-foreground focus:border-cyan-500 focus:outline-none"
                  />
                </label>
                <label className="flex flex-col text-[11px] font-semibold text-muted-foreground gap-1">
                  Asset Collection Date
                  <input
                    type="date"
                    value={newItAssetDate}
                    onChange={(e) => setNewItAssetDate(e.target.value)}
                    className="h-9 rounded-lg border border-border bg-background px-3 text-sm text-foreground focus:border-cyan-500 focus:outline-none"
                  />
                </label>
                <label className="flex flex-col text-[11px] font-semibold text-muted-foreground gap-1">
                  Asset Collection Time
                  <input
                    type="text"
                    value={newItAssetTime}
                    onChange={(e) => setNewItAssetTime(e.target.value)}
                    placeholder="e.g. 11:00 AM – 1:00 PM IST"
                    className="h-9 rounded-lg border border-border bg-background px-3 text-sm text-foreground focus:border-cyan-500 focus:outline-none"
                  />
                </label>
              </div>
              <input
                type="text"
                value={newItAssetDescription}
                onChange={(e) => setNewItAssetDescription(e.target.value)}
                placeholder="IT asset description, specs, accessories & collection instructions (leave blank if no IT asset)"
                className="w-full h-9 rounded-lg border border-border bg-background px-3 text-xs text-foreground focus:border-cyan-500 focus:outline-none"
              />
            </div>

            <input
              type="text"
              value={newHighlights}
              onChange={(e) => setNewHighlights(e.target.value)}
              placeholder="Short description / key skills (e.g. Next.js, TypeScript, Supabase)"
              className="w-full h-10 rounded-xl border border-border bg-background px-3.5 text-sm focus:border-orange-500 focus:outline-none"
            />

            {/* Leave Policy Allowances (Casual + Holiday + Medical = Total) */}
            <div className="rounded-xl border border-border/80 bg-background/50 p-3.5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                  Total Leave Allowance (Casual + Holiday + Medical)
                </p>
                <span className="rounded-full bg-blue-500/15 px-2.5 py-0.5 text-xs font-bold text-blue-400">
                  Total:{" "}
                  {(Number(newCasualLeaves) || 0) +
                    (Number(newHolidayLeaves) || 0) +
                    (Number(newMedicalLeaves) || 0)}{" "}
                  Leaves
                </span>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <label className="flex flex-col text-[11px] font-semibold text-muted-foreground gap-1">
                  Casual Leaves
                  <input
                    type="number"
                    min={0}
                    step="0.5"
                    value={newCasualLeaves}
                    onChange={(e) => setNewCasualLeaves(e.target.value)}
                    placeholder="e.g. 6"
                    className="h-9 rounded-lg border border-border bg-background px-3 text-sm text-foreground focus:border-orange-500 focus:outline-none"
                  />
                </label>
                <label className="flex flex-col text-[11px] font-semibold text-muted-foreground gap-1">
                  Holiday Leaves
                  <input
                    type="number"
                    min={0}
                    step="0.5"
                    value={newHolidayLeaves}
                    onChange={(e) => setNewHolidayLeaves(e.target.value)}
                    placeholder="e.g. 10"
                    className="h-9 rounded-lg border border-border bg-background px-3 text-sm text-foreground focus:border-orange-500 focus:outline-none"
                  />
                </label>
                <label className="flex flex-col text-[11px] font-semibold text-muted-foreground gap-1">
                  Medical Leaves
                  <input
                    type="number"
                    min={0}
                    step="0.5"
                    value={newMedicalLeaves}
                    onChange={(e) => setNewMedicalLeaves(e.target.value)}
                    placeholder="e.g. 6"
                    className="h-9 rounded-lg border border-border bg-background px-3 text-sm text-foreground focus:border-orange-500 focus:outline-none"
                  />
                </label>
              </div>
              <textarea
                rows={2}
                value={newLeaveClauses}
                onChange={(e) => setNewLeaveClauses(e.target.value)}
                placeholder="Clauses of Leaves (e.g. Inform Direct Manager 24 hrs prior; unused leaves do not carry forward; unapproved absences count as LOP)..."
                className="w-full rounded-xl border border-border bg-background p-3 text-sm focus:border-orange-500 focus:outline-none resize-y"
              />
            </div>

            <textarea
              rows={3}
              value={newTerms}
              onChange={(e) => setNewTerms(e.target.value)}
              placeholder="Terms & Conditions for this role (e.g. Probation, 500m GPS & Face ID attendance rule, NDA, notice period, certificate criteria)..."
              className="w-full rounded-xl border border-border bg-background p-3 text-sm focus:border-orange-500 focus:outline-none resize-y"
            />

            <div className="flex justify-end gap-2">
              {editingRoleId && (
                <button
                  type="button"
                  onClick={resetRoleForm}
                  className="h-10 rounded-xl border border-border bg-background hover:bg-accent px-4 text-xs font-semibold cursor-pointer"
                >
                  Cancel
                </button>
              )}
              <button
                type="submit"
                disabled={savingRole}
                className="h-10 rounded-xl bg-gradient-to-r from-red-600 to-orange-500 hover:opacity-95 px-6 text-xs font-bold text-white inline-flex items-center justify-center gap-1.5 shrink-0 disabled:opacity-60 cursor-pointer"
              >
                {editingRoleId ? <Pencil className="h-3.5 w-3.5" /> : <Plus className="h-4 w-4" />}
                {savingRole
                  ? editingRoleId
                    ? "Saving..."
                    : "Adding..."
                  : editingRoleId
                  ? "Save Changes"
                  : "Create Role"}
              </button>
            </div>
          </form>

          {/* Existing Roles List */}
          <div className="overflow-hidden rounded-2xl border border-border bg-card">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3 bg-muted/20">
              <div className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                Open Roles &amp; Flowmingo Projects ({openRoles.length})
              </div>
              <button
                type="button"
                disabled={rolesLoading}
                onClick={() => void fetchOpenRoles()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-background px-3 py-1.5 text-xs font-semibold hover:bg-accent disabled:opacity-60 cursor-pointer"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${rolesLoading ? "animate-spin" : ""}`} />
                Refresh from Flowmingo
              </button>
            </div>
            {rolesLoading ? (
              <div className="p-10 text-center text-sm text-muted-foreground">Loading open roles &amp; Flowmingo projects...</div>
            ) : openRoles.length === 0 ? (
              <div className="p-10 text-center text-sm text-muted-foreground">
                No roles configured yet. Add your first Internship or Full-Time role above!
              </div>
            ) : (
              <div className="divide-y divide-border">
                {openRoles.map((r) => (
                  <div
                    key={r.recordId}
                    className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between hover:bg-muted/20"
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-bold text-foreground">{r.title}</span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                            r.track === "Internship"
                              ? "bg-orange-500/15 text-orange-500"
                              : "bg-red-500/15 text-red-500"
                          }`}
                        >
                          {r.track}
                        </span>
                        {r.isFlowmingoOnly ? (
                          <span className="rounded-full bg-violet-500/15 px-2 py-0.5 text-[10px] font-bold text-violet-400">
                            Flowmingo Only
                          </span>
                        ) : (
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                              r.status === "Recruiting"
                                ? "bg-emerald-500/15 text-emerald-500"
                                : "bg-muted text-muted-foreground"
                            }`}
                          >
                            {r.status === "Recruiting" ? "Live on Careers" : "Paused"}
                          </span>
                        )}
                        {r.flowmingo_candidates_count != null && (
                          <span className="rounded-full bg-blue-500/15 px-2 py-0.5 text-[10px] font-bold text-blue-400">
                            {r.flowmingo_candidates_count} candidate{r.flowmingo_candidates_count === 1 ? "" : "s"}
                          </span>
                        )}
                        {r.flowmingo_sync_status === "published" ? (
                          <span className="rounded-full bg-violet-500/15 px-2 py-0.5 text-[10px] font-bold text-violet-400">
                            Flowmingo Live
                          </span>
                        ) : r.flowmingo_sync_status === "unpublished" ? (
                          <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-400">
                            Flowmingo Paused
                          </span>
                        ) : r.flowmingo_sync_status === "error" ? (
                          <span
                            title={r.flowmingo_sync_error || "Flowmingo sync error"}
                            className="rounded-full bg-red-500/15 px-2 py-0.5 text-[10px] font-bold text-red-400"
                          >
                            Flowmingo Error
                          </span>
                        ) : null}
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {r.department && r.department !== "General" ? `${r.department} · ` : ""}
                        {r.workplace_type ? `${r.workplace_type} · ` : ""}
                        {r.location_city || r.location}
                        {r.location_country ? `, ${r.location_country}` : ""} &middot; {r.duration}
                        {r.compensation ? ` · ${r.compensation}` : ""}
                        {r.work_timings ? ` · ${r.work_timings}` : ""}
                        {r.highlights ? ` — ${r.highlights}` : ""}
                      </p>
                      {(r.monthly_salary ?? 0) > 0 && (
                        <p className="text-[11px] text-emerald-500/90">
                          <strong>Payroll:</strong> ₹{Number(r.monthly_salary).toLocaleString("en-IN")}/mo ·{" "}
                          {r.daily_target_hours ?? 9}h/day full pay grade ·{" "}
                          {r.working_days_per_month ?? 26} working days/mo (₹
                          {Math.round(
                            Number(r.monthly_salary) / (Number(r.working_days_per_month) || 26)
                          ).toLocaleString("en-IN")}
                          /day)
                        </p>
                      )}
                      {(r.casual_leaves != null || r.holiday_leaves != null || r.medical_leaves != null || r.leaves_total != null) && (
                        <p className="text-[11px] text-blue-400/90">
                          <strong>Leaves:</strong>{" "}
                          {r.casual_leaves ?? 0} Casual · {r.holiday_leaves ?? 0} Holiday ·{" "}
                          {r.medical_leaves ?? 0} Medical (
                          {r.leaves_total ??
                            (r.casual_leaves ?? 0) + (r.holiday_leaves ?? 0) + (r.medical_leaves ?? 0)}{" "}
                          Total)
                          {r.leave_clauses ? ` — ${r.leave_clauses}` : ""}
                        </p>
                      )}
                      {r.terms_conditions && (
                        <p className="text-[11px] text-amber-400/90 line-clamp-1">
                          <strong>T&amp;C:</strong> {r.terms_conditions}
                        </p>
                      )}
                      {(r.r2_exam_date || r.r2_exam_time || r.r3_interview_date || r.r3_interview_time || r.r4_hr_date || r.r4_hr_time) && (
                        <p className="text-[11px] text-sky-400/90 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span className="font-semibold">Exam / Rounds:</span>
                          {(r.r2_exam_date || r.r2_exam_time) && (
                            <span>R2: {[r.r2_exam_date, r.r2_exam_time].filter(Boolean).join(" · ")}</span>
                          )}
                          {(r.r3_interview_date || r.r3_interview_time) && (
                            <span>| R3 AI: {[r.r3_interview_date, r.r3_interview_time].filter(Boolean).join(" · ")}</span>
                          )}
                          {(r.r4_hr_date || r.r4_hr_time) && (
                            <span>| R4 HR: {[r.r4_hr_date, r.r4_hr_time].filter(Boolean).join(" · ")}</span>
                          )}
                        </p>
                      )}
                      {(r.default_joining_date || r.default_last_working_date || r.onboarding_date || r.onboarding_time || r.onboarding_meet_link) && (
                        <p className="text-[11px] text-orange-400/90 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span className="inline-flex items-center gap-1 font-semibold">
                            <Video className="h-3 w-3" />
                            Schedule:
                          </span>
                          {r.default_joining_date && <span>Joining {r.default_joining_date}</span>}
                          {r.default_last_working_date && <span>· Last Date {r.default_last_working_date}</span>}
                          {r.onboarding_date && <span>· Onboarding {r.onboarding_date}</span>}
                          {r.onboarding_time && <span>({r.onboarding_time})</span>}
                          {r.onboarding_meet_link && (
                            <span className="truncate max-w-[260px]">· {r.onboarding_meet_link}</span>
                          )}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {r.flowmingo_project_id ? (
                        <a
                          href={`https://team.flowmingo.ai/company/hiring-project/${r.flowmingo_project_id}/job-post`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 rounded-lg border border-violet-500/30 bg-violet-500/10 px-3 py-1.5 text-xs font-semibold text-violet-400 hover:bg-violet-500/20"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                          Flowmingo
                        </a>
                      ) : !r.isFlowmingoOnly ? (
                        <button
                          type="button"
                          disabled={updatingId === r.recordId}
                          onClick={() => handlePublishToFlowmingo(r)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-violet-500/30 bg-violet-500/10 px-3 py-1.5 text-xs font-semibold text-violet-400 hover:bg-violet-500/20 cursor-pointer"
                        >
                          <Send className="h-3.5 w-3.5" />
                          Publish to Flowmingo
                        </button>
                      ) : null}
                      {r.isFlowmingoOnly ? (
                        <button
                          type="button"
                          disabled={updatingId === r.recordId}
                          onClick={() => handleImportFlowmingoRole(r)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-xs font-semibold text-emerald-400 hover:bg-emerald-500/20 cursor-pointer"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          Import to /careers
                        </button>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => startEditRole(r)}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-background px-3 py-1.5 text-xs font-semibold hover:bg-accent cursor-pointer"
                          >
                            <Pencil className="h-3.5 w-3.5 text-blue-400" />
                            Edit
                          </button>
                          <button
                            type="button"
                            disabled={updatingId === r.recordId}
                            onClick={() => handleToggleRoleStatus(r)}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-background px-3 py-1.5 text-xs font-semibold hover:bg-accent cursor-pointer"
                          >
                            {r.status === "Recruiting" ? (
                              <>
                                <PauseCircle className="h-3.5 w-3.5 text-amber-500" />
                                Pause
                              </>
                            ) : (
                              <>
                                <PlayCircle className="h-3.5 w-3.5 text-emerald-500" />
                                Activate
                              </>
                            )}
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        disabled={updatingId === r.recordId}
                        onClick={() => handleDeleteRole(r)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-1.5 text-xs font-semibold text-red-500 hover:bg-red-500/20 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Delete
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Assign Job Role, Salary & Leave Terms Modal */}
      {assignModalApplicant && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="w-full max-w-lg max-h-[92vh] overflow-y-auto rounded-2xl border border-border bg-card shadow-xl">
            <div className="flex items-center justify-between border-b border-border px-5 py-4">
              <div>
                <h2 className="text-base font-bold flex items-center gap-2">
                  <IndianRupee className="h-4 w-4 text-orange-500" />
                  {sendOfferOnSave ? "Accept Candidate & Send Offer Letter" : "Apply Job Terms & Pay Grade"}
                </h2>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {assignModalApplicant.candidateName} ({assignModalApplicant.email})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAssignModalApplicant(null)}
                className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveJobAssignment} className="p-5 space-y-4">
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-muted-foreground">
                  Select Hired Job Role
                </label>
                <select
                  required
                  value={selectedRoleId}
                  onChange={(e) => handleSelectModalRole(e.target.value)}
                  className="h-10 w-full rounded-xl border border-border bg-background px-3 text-sm"
                >
                  <option value="" disabled>
                    Choose a job role...
                  </option>
                  {assignableRoles.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.title} ({r.track} · {r.department})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <label className="flex flex-col text-[11px] font-semibold text-muted-foreground gap-1 sm:col-span-2">
                  Monthly Salary (₹)
                  <input
                    type="number"
                    min={0}
                    step="100"
                    required
                    value={overrideSalary}
                    onChange={(e) => setOverrideSalary(e.target.value)}
                    placeholder="e.g. 18000"
                    className="h-9 rounded-lg border border-border bg-background px-3 text-sm text-foreground"
                  />
                </label>
                <label className="flex flex-col text-[11px] font-semibold text-muted-foreground gap-1">
                  Target Hrs/Day
                  <input
                    type="number"
                    min={1}
                    max={24}
                    step="0.5"
                    required
                    value={overrideHours}
                    onChange={(e) => setOverrideHours(e.target.value)}
                    className="h-9 rounded-lg border border-border bg-background px-3 text-sm text-foreground"
                  />
                </label>
                <label className="flex flex-col text-[11px] font-semibold text-muted-foreground gap-1">
                  Work Days/Mo
                  <input
                    type="number"
                    min={1}
                    max={31}
                    step="1"
                    required
                    value={overrideWorkDays}
                    onChange={(e) => setOverrideWorkDays(e.target.value)}
                    className="h-9 rounded-lg border border-border bg-background px-3 text-sm text-foreground"
                  />
                </label>
              </div>

              <div className={sendOfferOnSave ? "grid grid-cols-1 gap-3 sm:grid-cols-2" : ""}>
                <label className="flex flex-col text-[11px] font-semibold text-muted-foreground gap-1">
                  Joining Date
                  <input
                    type="date"
                    value={overrideJoinedDate}
                    onChange={(e) => {
                      const nextJoined = e.target.value
                      setOverrideJoinedDate(nextJoined)
                      const chosenRole = assignableRoles.find((r) => r.id === selectedRoleId)
                      const months = parseDurationMonths(chosenRole?.duration, chosenRole?.track)
                      if (months && /^\d{4}-\d{2}-\d{2}$/.test(nextJoined)) {
                        setOverrideLastWorkingDate(addMonthsToIsoDate(nextJoined, months))
                      }
                    }}
                    className="h-9 rounded-lg border border-border bg-background px-3 text-sm text-foreground"
                  />
                </label>
                {sendOfferOnSave && (
                  <label className="flex flex-col text-[11px] font-semibold text-muted-foreground gap-1">
                    Offer Validity (Calendar Days)
                    <input
                      type="number"
                      min={1}
                      max={60}
                      step={1}
                      required
                      value={offerValidDays}
                      onChange={(e) => setOfferValidDays(e.target.value)}
                      className="h-9 rounded-lg border border-border bg-background px-3 text-sm text-foreground"
                    />
                  </label>
                )}
              </div>

              {sendOfferOnSave && (
                <div className="rounded-xl border border-orange-500/25 bg-orange-500/5 p-3 space-y-2.5">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-orange-400 flex items-center gap-1.5">
                    <Video className="h-3.5 w-3.5" />
                    Tenure &amp; Onboarding Session Schedule (Sent in Offer &amp; Acceptance Emails)
                  </p>
                  <label className="flex flex-col text-[11px] font-semibold text-muted-foreground gap-1">
                    Last Date of Work (Auto-shifts with Joining Date · Editable)
                    <input
                      type="date"
                      value={overrideLastWorkingDate}
                      min={overrideJoinedDate || undefined}
                      onChange={(e) => setOverrideLastWorkingDate(e.target.value)}
                      className="h-9 rounded-lg border border-border bg-background px-3 text-sm text-foreground"
                    />
                  </label>
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <label className="flex flex-col text-[11px] font-semibold text-muted-foreground gap-1">
                      Onboarding Date
                      <input
                        type="date"
                        value={overrideOnboardingDate}
                        onChange={(e) => setOverrideOnboardingDate(e.target.value)}
                        className="h-9 rounded-lg border border-border bg-background px-3 text-sm text-foreground"
                      />
                    </label>
                    <label className="flex flex-col text-[11px] font-semibold text-muted-foreground gap-1">
                      Onboarding Meeting Timings
                      <input
                        type="text"
                        value={overrideOnboardingTime}
                        onChange={(e) => setOverrideOnboardingTime(e.target.value)}
                        placeholder="e.g. 11:00 AM – 12:00 PM IST"
                        className="h-9 rounded-lg border border-border bg-background px-3 text-sm text-foreground"
                      />
                    </label>
                  </div>
                  <label className="flex flex-col text-[11px] font-semibold text-muted-foreground gap-1">
                    Onboarding Meet Link
                    <input
                      type="url"
                      value={overrideOnboardingMeetLink}
                      onChange={(e) => setOverrideOnboardingMeetLink(e.target.value)}
                      placeholder="https://meet.google.com/... or Lark link"
                      className="h-9 rounded-lg border border-border bg-background px-3 text-sm text-foreground"
                    />
                  </label>
                </div>
              )}

              {(() => {
                const chosen = assignableRoles.find((r) => r.id === selectedRoleId)
                if (!chosen) return null
                const sal = Number(overrideSalary) || 0
                const days = Number(overrideWorkDays) || 26
                const hrs = Number(overrideHours) || 9
                const daily = days > 0 ? Math.round(sal / days) : 0
                const hourly = days > 0 && hrs > 0 ? Math.round(sal / days / hrs) : 0
                const casual = Number(chosen.casual_leaves || 0)
                const holiday = Number(chosen.holiday_leaves || 0)
                const medical = Number(chosen.medical_leaves || 0)
                const totalLeaves = casual + holiday + medical
                const notice = chosen.notice_period_days ?? (chosen.track === "Full-Time" ? 30 : 15)
                const validDaysNum = Math.max(1, Math.min(60, Number(offerValidDays) || 10))
                const expDate = new Date(Date.now() + validDaysNum * 86400000).toLocaleDateString(
                  "en-IN",
                  { day: "numeric", month: "short", year: "numeric" }
                )
                return (
                  <div className="rounded-xl border border-border bg-muted/30 p-3.5 text-xs space-y-1.5">
                    <p className="font-semibold text-foreground">
                      Dynamic Details Auto-Filled into the 9-Page Offer PDF &amp; Portal:
                    </p>
                    <p className="text-emerald-500 font-medium">
                      Pay Grade: {sal > 0 ? `₹${sal.toLocaleString("en-IN")}/mo → ₹${daily.toLocaleString("en-IN")}/day (${hrs}h full day) · ₹${hourly.toLocaleString("en-IN")}/hr` : "Unpaid (₹0 Stipend · AICTE Zero-Fee Undertaking)"}
                    </p>
                    <p className="text-muted-foreground">
                      Duration: <strong className="text-foreground">{chosen.duration || "Standard"}</strong> · Timings: <strong className="text-foreground">{chosen.work_timings || `${hrs}h/day`}</strong> · Notice: <strong className="text-foreground">{notice} Days</strong>
                    </p>
                    <p className="text-blue-400">
                      Leaves ({totalLeaves} Total): {casual} Casual · {holiday} Holiday · {medical} Medical
                    </p>
                    {sendOfferOnSave && (
                      <>
                        <p className="text-amber-400 font-medium">
                          Expires in {validDaysNum} days ({expDate}) · Mandatory email reply required to contact@zivicnexus.com
                        </p>
                        {(overrideJoinedDate || overrideLastWorkingDate || overrideOnboardingDate || overrideOnboardingTime || overrideOnboardingMeetLink) && (
                          <p className="text-orange-400 font-medium break-all">
                            Schedule: Joining {overrideJoinedDate || "TBD"}
                            {overrideLastWorkingDate ? ` · Last Date ${overrideLastWorkingDate}` : ""}
                            {overrideOnboardingDate ? ` · Onboarding ${overrideOnboardingDate}` : ""}
                            {overrideOnboardingTime ? ` (${overrideOnboardingTime})` : ""}
                            {overrideOnboardingMeetLink ? ` · Meet: ${overrideOnboardingMeetLink}` : ""}
                          </p>
                        )}
                      </>
                    )}
                    {chosen.leave_clauses && (
                      <p className="text-muted-foreground line-clamp-2">
                        Clauses: {chosen.leave_clauses}
                      </p>
                    )}
                  </div>
                )
              })()}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setSendOfferOnSave(false)
                    setAssignModalApplicant(null)
                  }}
                  className="h-9 rounded-xl border border-border px-4 text-xs font-semibold hover:bg-accent cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingAssignment || !selectedRoleId}
                  className={
                    sendOfferOnSave
                      ? "h-9 rounded-xl bg-emerald-600 px-5 text-xs font-bold text-white hover:bg-emerald-500 disabled:opacity-50 cursor-pointer"
                      : "h-9 rounded-xl bg-gradient-to-r from-red-600 to-orange-500 px-5 text-xs font-bold text-white hover:opacity-95 disabled:opacity-50 cursor-pointer"
                  }
                >
                  {savingAssignment
                    ? sendOfferOnSave
                      ? "Sending Offer & Logging to D1..."
                      : "Applying..."
                    : sendOfferOnSave
                      ? "Accept & Send Offer Email"
                      : "Apply Job Terms to Employee"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── Official @team.zivicnexus.com ID & Credentials Modal ── */}
      {credModalApplicant && credModalOffer && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="w-full max-w-lg max-h-[92vh] overflow-y-auto rounded-2xl border border-border bg-card shadow-xl">
            <div className="flex items-center justify-between border-b border-border px-5 py-4">
              <div>
                <h2 className="text-base font-bold flex items-center gap-2">
                  <KeyRound className="h-4 w-4 text-indigo-400" />
                  Create Official ID &amp; Send Credentials
                </h2>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Personal Email: {credModalApplicant.email}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setTempPasswordInput("")
                  setCredModalApplicant(null)
                  setCredModalOffer(null)
                }}
                className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSendOfficialCredentials} className="p-5 space-y-4">
              {/* Step-by-step instructions for creating the mailbox in Lark Admin Console */}
              <div className="rounded-xl border border-indigo-500/30 bg-indigo-500/10 p-3.5 text-xs space-y-1.5">
                <p className="font-bold text-indigo-300">
                  Step 1 — Create this mailbox in Lark Admin Console first:
                </p>
                <ol className="list-decimal pl-4 space-y-1 text-muted-foreground leading-relaxed">
                  <li>
                    Open{" "}
                    <a
                      href="https://admin.larksuite.com/"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-indigo-400 underline font-semibold inline-flex items-center gap-1"
                    >
                      Lark Admin Console
                      <ExternalLink className="h-3 w-3" />
                    </a>{" "}
                    → <strong>Organization → Member and Department (Contacts) → Add Member</strong>.
                  </li>
                  <li>
                    Use the official email below and copy the generated temporary password into Lark.
                  </li>
                  <li>
                    Return here and click <strong>Send Credentials Email</strong> to email them their login details and Lark instructions.
                  </li>
                </ol>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-muted-foreground">
                  Candidate Date of Birth (Generates Unique Employee ID) {credModalOffer.employee_id ? "(Optional)" : "*"}
                </label>
                <input
                  type="date"
                  required={!credModalOffer.employee_id}
                  max="2020-12-31"
                  min="1930-01-01"
                  value={candidateDobInput}
                  onChange={(e) => setCandidateDobInput(e.target.value)}
                  className="h-10 w-full rounded-xl border border-border bg-background px-3 text-sm focus:border-indigo-500 focus:outline-none"
                />
                {(() => {
                  if (credModalOffer.employee_id) {
                    return (
                      <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300 flex items-center justify-between">
                        <span>Assigned Employee ID (Locked):</span>
                        <code className="font-mono font-bold text-sm text-white">{credModalOffer.employee_id}</code>
                      </div>
                    )
                  }
                  const preview = candidateDobInput ? computeCandidateEmployeeId({ dob: candidateDobInput }) : null
                  if (!preview) return null
                  return (
                    <div className="rounded-lg border border-indigo-500/30 bg-indigo-500/10 px-3 py-2 text-[11px] text-indigo-200 space-y-0.5">
                      <div className="flex items-center justify-between">
                        <span>Employee ID Format Preview:</span>
                        <code className="font-mono font-bold text-xs text-white">{preview.employeeId}</code>
                      </div>
                      <p className="text-[10px] text-indigo-300/80">
                        DOB {preview.ddmmyyyy} (D2={preview.d2}) · D1={preview.d1} · F1={preview.f1} · N={preview.n} → {preview.twoDigits} + ASCII {preview.asciiCode} ({preview.letter}). Uniqueness verified on send.
                      </p>
                    </div>
                  )
                })()}
              </div>

              <label className="flex items-start gap-2.5 rounded-xl border border-amber-500/35 bg-amber-500/10 p-3 text-xs cursor-pointer">
                <input
                  type="checkbox"
                  required
                  checked={acceptanceEmailVerified}
                  onChange={(e) => setAcceptanceEmailVerified(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded accent-indigo-500"
                />
                <span className="text-amber-200 leading-relaxed">
                  <strong>Confirmed:</strong> Candidate digitally accepted the offer AND forwarded their mandatory &ldquo;I accept...&rdquo; confirmation email to <strong>contact@zivicnexus.com</strong>.
                </span>
              </label>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-muted-foreground">
                  Official Email ID (@{OFFICIAL_EMAIL_DOMAIN})
                </label>
                <div className="flex gap-2">
                  <input
                    type="email"
                    required
                    value={officialEmailInput}
                    onChange={(e) => setOfficialEmailInput(e.target.value)}
                    placeholder={`firstname.lastname@${OFFICIAL_EMAIL_DOMAIN}`}
                    className="h-10 flex-1 rounded-xl border border-border bg-background px-3 text-sm font-mono focus:border-indigo-500 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(officialEmailInput.trim().toLowerCase())
                      toast.success("Official email copied")
                    }}
                    className="h-10 rounded-xl border border-border bg-background hover:bg-accent px-3 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Copy className="h-3.5 w-3.5" />
                    Copy
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-muted-foreground">
                    Temporary Password Set in Lark
                  </label>
                  <button
                    type="button"
                    onClick={() => setTempPasswordInput(generateTempPassword(14))}
                    className="text-[11px] font-bold text-indigo-400 hover:text-indigo-300 cursor-pointer"
                  >
                    Generate Strong Password
                  </button>
                </div>
                <div className="flex gap-2">
                  <div className="relative flex-1">
                    <input
                      type={showCredPassword ? "text" : "password"}
                      required
                      minLength={8}
                      value={tempPasswordInput}
                      onChange={(e) => setTempPasswordInput(e.target.value)}
                      placeholder="Set or generate 14+ char temporary password"
                      className="h-10 w-full rounded-xl border border-border bg-background pl-3 pr-9 text-sm font-mono focus:border-indigo-500 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowCredPassword((v) => !v)}
                      className="absolute right-2.5 top-2.5 text-muted-foreground hover:text-foreground cursor-pointer"
                      aria-label={showCredPassword ? "Hide password" : "Show password"}
                    >
                      {showCredPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      if (!tempPasswordInput) return
                      navigator.clipboard?.writeText(tempPasswordInput)
                      toast.success("Temporary password copied")
                    }}
                    className="h-10 rounded-xl border border-border bg-background hover:bg-accent px-3 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Copy className="h-3.5 w-3.5" />
                    Copy
                  </button>
                </div>
                <p className="text-[11px] text-muted-foreground">
                  Security guarantee: the password is sent directly in the email and is <strong>never saved or logged</strong> in any database or audit log.
                </p>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setTempPasswordInput("")
                    setCredModalApplicant(null)
                    setCredModalOffer(null)
                  }}
                  className="h-9 rounded-xl border border-border px-4 text-xs font-semibold hover:bg-accent cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={sendingCredentials}
                  className="h-9 rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 px-5 text-xs font-bold text-white hover:opacity-95 disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Send className="h-3.5 w-3.5" />
                  {sendingCredentials ? "Sending Credentials..." : "Send Credentials Email"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}
