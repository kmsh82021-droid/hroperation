"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import {
  AlertTriangle,
  ArrowRightLeft,
  Calendar,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Download,
  FileText,
  Flag,
  IndianRupee,
  Loader2,
  Mail,
  RefreshCw,
  ShieldAlert,
  UserCheck,
  UserCog,
  UserX,
  XCircle,
} from "lucide-react"

type MisconductStatus =
  | "open"
  | "manager_flagged_absconding"
  | "resolved_returned"
  | "resolved_leave"
  | "resolved_resigned"
  | "resolved_redeployed"
  | "absconded_terminated"

interface MisconductRecord {
  id: string
  case_code: string
  user_id: string
  employee_name: string
  employee_email: string
  department_id: string | null
  department_name: string | null
  manager_id: string | null
  manager_name: string | null
  assigned_hr_name?: string | null
  assigned_hr_email?: string | null
  flagged_by_manager_name?: string | null
  flagged_at?: string | null
  misconduct_type?: string
  misconduct_logged: true
  consecutive_absent_days: number
  absent_dates: string[]
  incident_summary?: string | null
  evidence_url?: string | null
  employee_reply_summary?: string | null
  inquiry_findings?: string | null
  status: MisconductStatus
  employee_scn_sent_at: string | null
  manager_alert_count: number
  resolution_note: string | null
  resolved_by_name: string | null
  resolved_at: string | null
}

interface OffboardingCase {
  id: string
  offboarding_code: string
  user_id: string
  employee_name: string
  employee_email: string
  role_title?: string | null
  track?: "fulltime" | "internship"
  department_name: string | null
  manager_id: string | null
  manager_name: string | null
  assigned_hr_name: string | null
  separation_type: string
  last_working_day: string
  asset_return_deadline: string
  kt_deadline: string
  fnf_legal_deadline: string
  assigned_assets_note: string
  kt_status: "pending" | "approved"
  kt_approved_by_name: string | null
  kt_approved_at: string | null
  kt_notes: string | null
  checklist: {
    assets_returned: boolean
    id_card_returned: boolean
    email_revoked: boolean
    lark_revoked: boolean
    github_revoked: boolean
  }
  fnf: {
    monthly_salary_inr: number
    working_days_per_month: number
    daily_rate_inr: number
    worked_days_current_month: number
    earned_wages_inr: number
    unavailed_earned_leave_days: number
    leave_encashment_inr: number
    notice_pay_in_lieu_inr?: number
    retrenchment_compensation_inr?: number
    gratuity_inr?: number
    notice_shortfall_deduction_inr: number
    unreturned_assets_count?: number
    unreturned_asset_value_inr?: number
    unreturned_asset_deduction_inr?: number
    other_deductions_inr: number
    net_payable_inr: number
    recovery_balance_inr?: number
    fnf_status: "calculated" | "paid"
    fnf_paid_at: string | null
    fnf_payout_ref: string | null
  }
  status: "in_progress" | "completed"
}

interface ApiResponse {
  viewer: {
    userId: string
    displayName: string
    isHrAuthority: boolean
    isManager: boolean
  }
  records: MisconductRecord[]
  offboardingCases: OffboardingCase[]
  departments: Array<{ id: string; name: string }>
  managers: Array<{ id: string; name: string; badge: string; departmentId: string | null }>
  hrPartners: Array<{ id: string; name: string; email: string; isFounder: boolean }>
  staffHrAssignments: Array<{
    userId: string
    name: string
    email: string
    departmentName: string | null
    assignedHrId: string | null
    assignedHrName: string
    isFallbackFounder: boolean
  }>
}

const STATUS_BADGE: Record<MisconductStatus, { label: string; cls: string }> = {
  open: { label: "Open — Manager to Flag", cls: "bg-amber-500/15 text-amber-300 border-amber-500/30" },
  manager_flagged_absconding: {
    label: "Escalated to HR — Decision Pending",
    cls: "bg-violet-500/20 text-violet-200 border-violet-500/40",
  },
  absconded_terminated: {
    label: "Terminated & Offboarding",
    cls: "bg-rose-500/20 text-rose-200 border-rose-500/40",
  },
  resolved_redeployed: {
    label: "Redeployed by HR (Misconduct Logged)",
    cls: "bg-teal-500/15 text-teal-300 border-teal-500/30",
  },
  resolved_returned: {
    label: "Returned (Misconduct Logged)",
    cls: "bg-sky-500/15 text-sky-300 border-sky-500/30",
  },
  resolved_leave: {
    label: "Applied Leave (Misconduct Logged)",
    cls: "bg-indigo-500/15 text-indigo-300 border-indigo-500/30",
  },
  resolved_resigned: {
    label: "Resigned (Misconduct Logged)",
    cls: "bg-slate-500/15 text-slate-300 border-slate-500/30",
  },
}

function defaultFutureDate(days: number) {
  const d = new Date(Date.now() + days * 86400_000)
  return d.toISOString().slice(0, 10)
}

export default function AbscondingPage() {
  const [data, setData] = useState<ApiResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; msg: string } | null>(null)
  const [tab, setTab] = useState<"open" | "hr_queue" | "offboarding" | "hr_assign" | "history">("open")
  const [busyKey, setBusyKey] = useState<string | null>(null)

  // Per-case drafts
  const [managerNotes, setManagerNotes] = useState<Record<string, string>>({})
  const [assetDeadlines, setAssetDeadlines] = useState<Record<string, string>>({})
  const [ktDeadlines, setKtDeadlines] = useState<Record<string, string>>({})
  const [assetsNotes, setAssetsNotes] = useState<Record<string, string>>({})
  const [redeployDept, setRedeployDept] = useState<Record<string, string>>({})
  const [redeployMgr, setRedeployMgr] = useState<Record<string, string>>({})
  const [payoutRefs, setPayoutRefs] = useState<Record<string, string>>({})

  // HR Disciplinary SCN & Employer Separation forms
  const [scnUserId, setScnUserId] = useState("")
  const [scnType, setScnType] = useState("policy_breach")
  const [scnSummary, setScnSummary] = useState("")
  const [scnEvidence, setScnEvidence] = useState("")
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({})
  const [findingsDrafts, setFindingsDrafts] = useState<Record<string, string>>({})

  const [sepUserId, setSepUserId] = useState("")
  const [sepMode, setSepMode] = useState<
    "discharge_with_notice" | "discharge_pay_in_lieu" | "probation_exit" | "retrenchment"
  >("discharge_pay_in_lieu")
  const [sepLwd, setSepLwd] = useState("")

  const loadData = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch("/api/absconding", { cache: "no-store" })
      const json = await res.json()
      if (!res.ok) {
        setError(json.error || "Failed to load absconding & offboarding records.")
        setData(null)
      } else {
        setData(json as ApiResponse)
      }
    } catch (e: any) {
      setError(e?.message || "Network error.")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    loadData()
  }, [loadData])

  const openCases = useMemo(() => (data?.records ?? []).filter((r) => r.status === "open"), [data])
  const hrQueueCases = useMemo(
    () => (data?.records ?? []).filter((r) => r.status === "manager_flagged_absconding"),
    [data]
  )

  async function postAction(payload: Record<string, unknown>, key: string, successMsg: string) {
    setFeedback(null)
    setBusyKey(key)
    try {
      const res = await fetch("/api/absconding", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      })
      const json = await res.json()
      if (!res.ok) {
        setFeedback({ type: "err", msg: json.error || "Action failed." })
      } else {
        setFeedback({ type: "ok", msg: successMsg })
        await loadData()
      }
    } catch (e: any) {
      setFeedback({ type: "err", msg: e?.message || "Network error." })
    } finally {
      setBusyKey(null)
    }
  }

  async function handleAssignHr(targetUserId: string, hrUserId: string) {
    setFeedback(null)
    setBusyKey(`hr:${targetUserId}`)
    try {
      const res = await fetch("/api/hierarchy/hr-partner", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetUserId, hrUserId: hrUserId || null }),
      })
      const json = await res.json()
      if (!res.ok) {
        setFeedback({ type: "err", msg: json.error || "Failed to assign HR Partner." })
      } else {
        setFeedback({ type: "ok", msg: "Assigned HR Partner updated." })
        await loadData()
      }
    } catch (e: any) {
      setFeedback({ type: "err", msg: e?.message || "Network error." })
    } finally {
      setBusyKey(null)
    }
  }

  const isHr = Boolean(data?.viewer.isHrAuthority)

  return (
    <div className="space-y-6 pb-12">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2.5">
            <ShieldAlert className="h-6 w-6 text-red-400" />
            <h1 className="text-2xl font-bold text-slate-100">Absconding, Offboarding &amp; F&amp;F</h1>
          </div>
          <p className="mt-1 text-sm text-slate-400">
            Managers flag absconding to the employee&apos;s Assigned HR Partner. HR decides whether to terminate (starting Asset Return, Mandatory KT approval &amp; automated 2-day F&amp;F) or redeploy elsewhere.
          </p>
        </div>

        <button
          onClick={loadData}
          disabled={loading}
          className="self-start inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          Refresh
        </button>
      </div>

      {feedback && (
        <div
          className={`flex items-center justify-between rounded-xl border px-4 py-3 text-sm ${
            feedback.type === "ok"
              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
              : "border-red-500/30 bg-red-500/10 text-red-300"
          }`}
        >
          <span className="flex items-center gap-2">
            {feedback.type === "ok" ? <CheckCircle2 className="h-4 w-4" /> : <XCircle className="h-4 w-4" />}
            {feedback.msg}
          </span>
          <button onClick={() => setFeedback(null)} className="text-xs underline">
            Dismiss
          </button>
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-300">{error}</div>
      )}

      {/* Navigation Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-800 pb-3">
        <button
          onClick={() => setTab("open")}
          className={`rounded-lg px-3 py-1.5 text-xs font-medium ${
            tab === "open" ? "bg-amber-600 text-white" : "bg-slate-900 text-slate-400 hover:bg-slate-800"
          }`}
        >
          1. Manager Flag Queue ({openCases.length})
        </button>
        <button
          onClick={() => setTab("hr_queue")}
          className={`rounded-lg px-3 py-1.5 text-xs font-medium ${
            tab === "hr_queue" ? "bg-violet-600 text-white" : "bg-slate-900 text-slate-400 hover:bg-slate-800"
          }`}
        >
          2. HR Decisions ({hrQueueCases.length})
        </button>
        <button
          onClick={() => setTab("offboarding")}
          className={`rounded-lg px-3 py-1.5 text-xs font-medium ${
            tab === "offboarding" ? "bg-rose-600 text-white" : "bg-slate-900 text-slate-400 hover:bg-slate-800"
          }`}
        >
          3. Offboarding, KT &amp; F&amp;F ({data?.offboardingCases.length ?? 0})
        </button>
        {isHr && (
          <button
            onClick={() => setTab("hr_assign")}
            className={`rounded-lg px-3 py-1.5 text-xs font-medium ${
              tab === "hr_assign" ? "bg-emerald-600 text-white" : "bg-slate-900 text-slate-400 hover:bg-slate-800"
            }`}
          >
            Assigned HR Partners ({data?.staffHrAssignments.length ?? 0})
          </button>
        )}
        <button
          onClick={() => setTab("history")}
          className={`rounded-lg px-3 py-1.5 text-xs font-medium ${
            tab === "history" ? "bg-blue-600 text-white" : "bg-slate-900 text-slate-400 hover:bg-slate-800"
          }`}
        >
          All Misconduct History ({data?.records.length ?? 0})
        </button>
      </div>

      {loading && !data ? (
        <div className="flex items-center justify-center py-16 text-sm text-slate-400">
          <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading records...
        </div>
      ) : (
        <>
          {/* TAB 1: MANAGER FLAG QUEUE */}
          {tab === "open" && (
            <div className="space-y-4">
              {openCases.length === 0 ? (
                <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-10 text-center text-sm text-slate-400">
                  No open Day-8+ absconding alerts waiting for manager action.
                </div>
              ) : (
                openCases.map((rec) => (
                  <div key={rec.id} className="rounded-xl border border-amber-500/30 bg-slate-900/80 p-5 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs font-semibold text-amber-400">{rec.case_code}</span>
                          <span className="rounded-full border border-amber-500/30 bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-amber-300">
                            {rec.consecutive_absent_days} Absent Days
                          </span>
                        </div>
                        <h3 className="mt-1 text-base font-semibold text-slate-100">
                          {rec.employee_name}{" "}
                          <span className="text-xs font-normal text-slate-400">({rec.employee_email})</span>
                        </h3>
                        <p className="text-xs text-slate-400">
                          {rec.department_name ? `${rec.department_name} · ` : ""}Manager: {rec.manager_name || "Unassigned"}
                        </p>
                      </div>
                    </div>

                    <p className="rounded-lg border border-slate-800 bg-slate-950/70 p-2.5 text-xs text-slate-300">
                      <strong className="text-slate-200">Absent Dates:</strong> {rec.absent_dates.join(", ")}
                    </p>

                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                      <input
                        type="text"
                        placeholder="Optional note for HR (e.g. unreachable by phone/Lark since Monday)..."
                        value={managerNotes[rec.id] || ""}
                        onChange={(e) => setManagerNotes((prev) => ({ ...prev, [rec.id]: e.target.value }))}
                        className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-200 placeholder:text-slate-600"
                      />
                      <button
                        onClick={() =>
                          postAction(
                            {
                              caseId: rec.id,
                              action: "manager_flag_absconding",
                              notes: managerNotes[rec.id] || undefined,
                            },
                            `flag:${rec.id}`,
                            `Flagged ${rec.employee_name} as absconding and emailed their Assigned HR Partner for final decision.`
                          )
                        }
                        disabled={busyKey === `flag:${rec.id}`}
                        className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-amber-600 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-500 disabled:opacity-50"
                      >
                        {busyKey === `flag:${rec.id}` ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Flag className="h-3.5 w-3.5" />
                        )}
                        Flag as Absconding &amp; Escalate to HR
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {/* TAB 2: HR DECISION QUEUE */}
          {tab === "hr_queue" && (
            <div className="space-y-4">
              {isHr && (data?.staffHrAssignments ?? []).length > 0 && (
                <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                  {/* Card 1: Issue Disciplinary Show-Cause Notice (Natural Justice) */}
                  <div className="rounded-xl border border-amber-500/30 bg-slate-900/75 p-4 space-y-3">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-amber-300 flex items-center gap-1.5">
                      <FileText className="h-4 w-4" />
                      Issue Disciplinary Show-Cause Notice (48h Reply Window)
                    </h3>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <select
                        value={scnUserId}
                        onChange={(e) => setScnUserId(e.target.value)}
                        className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200"
                      >
                        <option value="">Select Employee...</option>
                        {(data?.staffHrAssignments ?? []).map((s) => (
                          <option key={s.userId} value={s.userId}>
                            {s.name} ({s.email})
                          </option>
                        ))}
                      </select>
                      <select
                        value={scnType}
                        onChange={(e) => setScnType(e.target.value)}
                        className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200"
                      >
                        <option value="theft_fraud">Theft / Financial Fraud</option>
                        <option value="code_data_leak">Source Code / Data Leak (NDA Breach)</option>
                        <option value="fake_attendance">Falsified Face ID / Credentials</option>
                        <option value="insubordination">Willful Insubordination</option>
                        <option value="policy_breach">Serious Policy / POSH Breach</option>
                      </select>
                    </div>
                    <input
                      type="text"
                      value={scnSummary}
                      onChange={(e) => setScnSummary(e.target.value)}
                      placeholder="Incident summary & specific policy/clause breached..."
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200"
                    />
                    <input
                      type="text"
                      value={scnEvidence}
                      onChange={(e) => setScnEvidence(e.target.value)}
                      placeholder="Optional evidence URL / audit log reference..."
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200"
                    />
                    <button
                      disabled={!scnUserId || !scnSummary.trim() || busyKey === "create-scn"}
                      onClick={() => {
                        postAction(
                          {
                            action: "hr_create_disciplinary_scn",
                            targetUserId: scnUserId,
                            misconductType: scnType,
                            incidentSummary: scnSummary,
                            evidenceUrl: scnEvidence,
                          },
                          "create-scn",
                          "Show-Cause Notice issued and emailed to employee (48h reply window)."
                        )
                        setScnSummary("")
                        setScnEvidence("")
                      }}
                      className="w-full rounded-lg bg-amber-600 px-3 py-2 text-xs font-semibold text-white hover:bg-amber-500 disabled:opacity-50"
                    >
                      Send Show-Cause Notice &amp; Open Inquiry Case
                    </button>
                  </div>

                  {/* Card 2: Normal Discharge / Probation Non-Confirmation / Retrenchment */}
                  <div className="rounded-xl border border-indigo-500/30 bg-slate-900/75 p-4 space-y-3">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-indigo-300 flex items-center gap-1.5">
                      <UserX className="h-4 w-4" />
                      Statutory Discharge / Probation Exit / Retrenchment
                    </h3>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <select
                        value={sepUserId}
                        onChange={(e) => setSepUserId(e.target.value)}
                        className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200"
                      >
                        <option value="">Select Employee...</option>
                        {(data?.staffHrAssignments ?? []).map((s) => (
                          <option key={s.userId} value={s.userId}>
                            {s.name} ({s.email})
                          </option>
                        ))}
                      </select>
                      <select
                        value={sepMode}
                        onChange={(e) => setSepMode(e.target.value as any)}
                        className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200"
                      >
                        <option value="discharge_pay_in_lieu">Immediate Discharge (+30d Notice Pay)</option>
                        <option value="discharge_with_notice">30-Day Working Notice Discharge</option>
                        <option value="probation_exit">Probation / Intern Exit (15d Notice/Pay)</option>
                        <option value="retrenchment">Retrenchment (+Notice Pay +15d/yr Comp)</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1">
                        Last Working Day (leave blank for statutory default)
                      </label>
                      <input
                        type="date"
                        value={sepLwd}
                        onChange={(e) => setSepLwd(e.target.value)}
                        className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200"
                      />
                    </div>
                    <button
                      disabled={!sepUserId || busyKey === "init-sep"}
                      onClick={() => {
                        if (
                          !window.confirm(
                            "Initiate statutory separation & unified offboarding (with UP Shops Act §19 notice pay / IR Code retrenchment calculation)?"
                          )
                        )
                          return
                        postAction(
                          {
                            action: "hr_initiate_separation",
                            targetUserId: sepUserId,
                            separationMode: sepMode,
                            ...(sepLwd ? { lastWorkingDay: sepLwd } : {}),
                          },
                          "init-sep",
                          "Separation & Offboarding Case initiated with statutory notice/retrenchment F&F."
                        )
                      }}
                      className="w-full rounded-lg bg-indigo-600 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
                    >
                      Initiate Statutory Separation &amp; Offboarding
                    </button>
                  </div>
                </div>
              )}

              {hrQueueCases.length === 0 ? (
                <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-10 text-center text-sm text-slate-400">
                  No manager-flagged absconding or disciplinary SCN cases awaiting HR decision.
                </div>
              ) : (
                hrQueueCases.map((rec) => {
                  const assetDate = assetDeadlines[rec.id] || defaultFutureDate(3)
                  const ktDate = ktDeadlines[rec.id] || defaultFutureDate(3)
                  const assetsText =
                    assetsNotes[rec.id] ?? "Company laptop, charger, ID card, and all project credentials/files"

                  return (
                    <div key={rec.id} className="rounded-xl border border-violet-500/30 bg-slate-900/80 p-5 space-y-4">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs font-semibold text-violet-300">{rec.case_code}</span>
                          <span className="rounded-full border border-violet-500/40 bg-violet-500/20 px-2.5 py-0.5 text-[11px] font-medium text-violet-200">
                            Flagged by {rec.flagged_by_manager_name || rec.manager_name || "Manager"}
                          </span>
                          <span className="rounded-full border border-amber-500/30 bg-amber-500/15 px-2 py-0.5 text-[11px] text-amber-300">
                            {rec.misconduct_type && rec.misconduct_type !== "absconding_7_plus_days"
                              ? `Disciplinary SCN: ${rec.misconduct_type.replace(/_/g, " ")}`
                              : `${rec.consecutive_absent_days} Absent Days`}
                          </span>
                        </div>
                        <h3 className="mt-1 text-base font-semibold text-slate-100">
                          {rec.employee_name}{" "}
                          <span className="text-xs font-normal text-slate-400">({rec.employee_email})</span>
                        </h3>
                        <p className="text-xs text-slate-400">
                          Assigned HR: <span className="text-emerald-300">{rec.assigned_hr_name || "Founder / HR"}</span>
                          {rec.resolution_note ? ` · ${rec.resolution_note}` : ""}
                        </p>
                        {rec.inquiry_findings && (
                          <p className="mt-1 text-xs text-emerald-300">
                            ✓ Inquiry Recorded: {rec.inquiry_findings}
                          </p>
                        )}
                      </div>

                      {isHr &&
                        rec.misconduct_type &&
                        rec.misconduct_type !== "absconding_7_plus_days" && (
                          <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3.5 space-y-2">
                            <p className="text-xs font-bold text-amber-300">
                              Natural Justice Step: Record Employee Reply &amp; Inquiry Findings (Required Before 0-Notice Termination)
                            </p>
                            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                              <input
                                type="text"
                                value={replyDrafts[rec.id] ?? rec.employee_reply_summary ?? ""}
                                onChange={(e) =>
                                  setReplyDrafts((p) => ({ ...p, [rec.id]: e.target.value }))
                                }
                                placeholder="Employee reply summary (or 'No reply in 48h')..."
                                className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200"
                              />
                              <input
                                type="text"
                                value={findingsDrafts[rec.id] ?? rec.inquiry_findings ?? ""}
                                onChange={(e) =>
                                  setFindingsDrafts((p) => ({ ...p, [rec.id]: e.target.value }))
                                }
                                placeholder="Recorded inquiry findings..."
                                className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200"
                              />
                            </div>
                            <button
                              disabled={busyKey === `inq:${rec.id}`}
                              onClick={() =>
                                postAction(
                                  {
                                    caseId: rec.id,
                                    action: "hr_record_inquiry",
                                    employeeReplySummary:
                                      replyDrafts[rec.id] ?? rec.employee_reply_summary ?? "",
                                    inquiryFindings:
                                      findingsDrafts[rec.id] ?? rec.inquiry_findings ?? "",
                                  },
                                  `inq:${rec.id}`,
                                  "Recorded employee reply & inquiry findings."
                                )
                              }
                              className="rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-500"
                            >
                              Save Inquiry Findings
                            </button>
                          </div>
                        )}

                      {!isHr ? (
                        <p className="rounded-lg border border-slate-800 bg-slate-950/60 p-3 text-xs text-slate-400">
                          Escalated to HR ({rec.assigned_hr_name || "HR"}). Only HR / Founder can confirm termination or redeploy this resource.
                        </p>
                      ) : (
                        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                          {/* Choice A: Fire & Start Offboarding */}
                          <div className="rounded-xl border border-rose-500/30 bg-rose-500/5 p-4 space-y-3">
                            <h4 className="text-xs font-bold uppercase tracking-wide text-rose-300 flex items-center gap-1.5">
                              <UserX className="h-4 w-4" />
                              Choice A: Confirm Termination &amp; Start Offboarding
                            </h4>
                            <div className="grid grid-cols-2 gap-2">
                              <div>
                                <label className="block text-[11px] text-slate-400 mb-1">Asset Return Final Date</label>
                                <input
                                  type="date"
                                  value={assetDate}
                                  onChange={(e) => setAssetDeadlines((p) => ({ ...p, [rec.id]: e.target.value }))}
                                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200"
                                />
                              </div>
                              <div>
                                <label className="block text-[11px] text-slate-400 mb-1">Mandatory KT Final Date</label>
                                <input
                                  type="date"
                                  value={ktDate}
                                  onChange={(e) => setKtDeadlines((p) => ({ ...p, [rec.id]: e.target.value }))}
                                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200"
                                />
                              </div>
                            </div>
                            <div>
                              <label className="block text-[11px] text-slate-400 mb-1">Assigned Assets to Return</label>
                              <input
                                type="text"
                                value={assetsText}
                                onChange={(e) => setAssetsNotes((p) => ({ ...p, [rec.id]: e.target.value }))}
                                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200"
                              />
                            </div>
                            <button
                              onClick={() => {
                                if (
                                  !window.confirm(
                                    `Confirm TERMINATION & OFFBOARDING for ${rec.employee_name}? Portal access will be revoked, asset/KT deadline email sent, and automated 2-day F&F created.`
                                  )
                                )
                                  return
                                postAction(
                                  {
                                    caseId: rec.id,
                                    action: "hr_fire_offboard",
                                    assetReturnDeadline: assetDate,
                                    ktDeadline: ktDate,
                                    assignedAssetsNote: assetsText,
                                  },
                                  `fire:${rec.id}`,
                                  `Terminated ${rec.employee_name}, started Offboarding with automated F&F, and emailed asset return + mandatory KT deadlines.`
                                )
                              }}
                              disabled={busyKey === `fire:${rec.id}`}
                              className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-rose-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-rose-500 disabled:opacity-50"
                            >
                              {busyKey === `fire:${rec.id}` && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                              Confirm Termination &amp; Start Offboarding
                            </button>
                          </div>

                          {/* Choice B: Redeploy Resource Elsewhere */}
                          <div className="rounded-xl border border-teal-500/30 bg-teal-500/5 p-4 space-y-3">
                            <h4 className="text-xs font-bold uppercase tracking-wide text-teal-300 flex items-center gap-1.5">
                              <ArrowRightLeft className="h-4 w-4" />
                              Choice B: Redeploy Resource Elsewhere
                            </h4>
                            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                              <div>
                                <label className="block text-[11px] text-slate-400 mb-1">New Department</label>
                                <select
                                  value={redeployDept[rec.id] || ""}
                                  onChange={(e) => setRedeployDept((p) => ({ ...p, [rec.id]: e.target.value }))}
                                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200"
                                >
                                  <option value="">Keep current ({rec.department_name || "None"})</option>
                                  {(data?.departments ?? []).map((d) => (
                                    <option key={d.id} value={d.id}>
                                      {d.name}
                                    </option>
                                  ))}
                                </select>
                              </div>
                              <div>
                                <label className="block text-[11px] text-slate-400 mb-1">New Reporting Manager</label>
                                <select
                                  value={redeployMgr[rec.id] || ""}
                                  onChange={(e) => setRedeployMgr((p) => ({ ...p, [rec.id]: e.target.value }))}
                                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200"
                                >
                                  <option value="">Keep current ({rec.manager_name || "None"})</option>
                                  {(data?.managers ?? []).map((m) => (
                                    <option key={m.id} value={m.id}>
                                      {m.name} ({m.badge})
                                    </option>
                                  ))}
                                </select>
                              </div>
                            </div>
                            <p className="text-[11px] text-slate-400">
                              Keeps account active and transfers reporting line while keeping the misconduct strike logged permanently.
                            </p>
                            <button
                              onClick={() =>
                                postAction(
                                  {
                                    caseId: rec.id,
                                    action: "hr_redeploy",
                                    newDepartmentId: redeployDept[rec.id] || null,
                                    newManagerId: redeployMgr[rec.id] || null,
                                  },
                                  `redeploy:${rec.id}`,
                                  `Redeployed ${rec.employee_name} and notified them (misconduct warning retained on file).`
                                )
                              }
                              disabled={busyKey === `redeploy:${rec.id}`}
                              className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-teal-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-teal-500 disabled:opacity-50"
                            >
                              {busyKey === `redeploy:${rec.id}` && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                              Redeploy Resource &amp; Retain Misconduct Record
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )
                })
              )}
            </div>
          )}

          {/* TAB 3: OFFBOARDING, MANDATORY KT & AUTOMATED F&F */}
          {tab === "offboarding" && (
            <div className="space-y-4">
              {(data?.offboardingCases ?? []).length === 0 ? (
                <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-10 text-center text-sm text-slate-400">
                  No active or completed offboarding cases yet.
                </div>
              ) : (
                (data?.offboardingCases ?? []).map((c) => {
                  const canApproveKt = isHr || c.manager_id === data?.viewer.userId
                  return (
                    <div key={c.id} className="rounded-xl border border-slate-800 bg-slate-900/80 p-5 space-y-4">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-xs font-semibold text-rose-400">{c.offboarding_code}</span>
                            <span
                              className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
                                c.status === "completed"
                                  ? "border-emerald-500/30 bg-emerald-500/15 text-emerald-300"
                                  : "border-amber-500/30 bg-amber-500/15 text-amber-300"
                              }`}
                            >
                              {c.status === "completed" ? "Offboarding Completed" : "In Progress"}
                            </span>
                            <span className="rounded-full border border-slate-700 bg-slate-800 px-2 py-0.5 text-[11px] text-slate-300">
                              F&amp;F Legal Deadline: {c.fnf_legal_deadline}
                            </span>
                          </div>
                          <h3 className="mt-1 text-base font-semibold text-slate-100">
                            {c.employee_name}{" "}
                            <span className="text-xs font-normal text-slate-400">({c.employee_email})</span>
                          </h3>
                          <p className="text-xs text-slate-400">
                            Manager: {c.manager_name || "Unassigned"} · Assigned HR: {c.assigned_hr_name || "HR"} · Asset Due:{" "}
                            <span className="text-slate-200">{c.asset_return_deadline}</span> · KT Due:{" "}
                            <span className="text-slate-200">{c.kt_deadline}</span>
                          </p>
                        </div>

                        {/* Downloadable Legal Exit PDFs */}
                        <div className="flex flex-wrap items-center gap-1.5">
                          <a
                            href={`/api/offboarding/pdf?offboardingId=${encodeURIComponent(c.id)}&type=fnf_statement`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-300 hover:bg-emerald-500/20"
                          >
                            <Download className="h-3 w-3" />
                            F&amp;F Statement PDF
                          </a>
                          {c.separation_type === "absconding_misconduct" ||
                          c.separation_type === "termination" ? (
                            <a
                              href={`/api/offboarding/pdf?offboardingId=${encodeURIComponent(c.id)}&type=termination_order`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-500/10 px-2.5 py-1.5 text-[11px] font-semibold text-rose-300 hover:bg-rose-500/20"
                            >
                              <Download className="h-3 w-3" />
                              Termination Order PDF
                            </a>
                          ) : null}
                          {c.separation_type !== "absconding_misconduct" &&
                            (c.track === "internship" ? (
                              <a
                                href={`/api/offboarding/pdf?offboardingId=${encodeURIComponent(c.id)}&type=internship_certificate`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 rounded-lg border border-blue-500/40 bg-blue-500/10 px-2.5 py-1.5 text-[11px] font-semibold text-blue-300 hover:bg-blue-500/20"
                              >
                                <Download className="h-3 w-3" />
                                Internship Certificate PDF
                              </a>
                            ) : (
                              <a
                                href={`/api/offboarding/pdf?offboardingId=${encodeURIComponent(c.id)}&type=relieving_experience`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 rounded-lg border border-indigo-500/40 bg-indigo-500/10 px-2.5 py-1.5 text-[11px] font-semibold text-indigo-300 hover:bg-indigo-500/20"
                              >
                                <Download className="h-3 w-3" />
                                Relieving &amp; Experience PDF
                              </a>
                            ))}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
                        {/* 1. Mandatory KT Approval */}
                        <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3.5 space-y-2">
                          <p className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
                            <ClipboardCheck className="h-4 w-4 text-blue-400" />
                            Mandatory KT Handover
                          </p>
                          {c.kt_status === "approved" ? (
                            <p className="text-xs text-emerald-300">
                              ✓ Approved by {c.kt_approved_by_name} on{" "}
                              {c.kt_approved_at ? new Date(c.kt_approved_at).toLocaleDateString("en-IN") : ""}
                            </p>
                          ) : (
                            <>
                              <p className="text-xs text-amber-300">Pending Manager KT Approval (Due {c.kt_deadline})</p>
                              {canApproveKt && (
                                <button
                                  onClick={() =>
                                    postAction(
                                      { offboardingCaseId: c.id, action: "approve_kt" },
                                      `kt:${c.id}`,
                                      `Approved mandatory KT handover for ${c.employee_name}.`
                                    )
                                  }
                                  disabled={busyKey === `kt:${c.id}`}
                                  className="w-full rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-500 disabled:opacity-50"
                                >
                                  Approve KT Completed
                                </button>
                              )}
                            </>
                          )}
                        </div>

                        {/* 2. Asset & IT Revocation Checklist */}
                        <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3.5 space-y-2">
                          <p className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
                            <Calendar className="h-4 w-4 text-violet-400" />
                            Asset Return &amp; IT Revocation
                          </p>
                          <p className="text-[11px] text-slate-400">{c.assigned_assets_note}</p>
                          <div className="grid grid-cols-2 gap-1.5 text-xs">
                            {(
                              [
                                ["assets_returned", "Assets Returned"],
                                ["id_card_returned", "ID Card Returned"],
                                ["email_revoked", "Email Revoked"],
                                ["lark_revoked", "Lark Revoked"],
                                ["github_revoked", "GitHub Revoked"],
                              ] as const
                            ).map(([field, label]) => (
                              <label key={field} className="inline-flex items-center gap-1.5 text-slate-300 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={Boolean(c.checklist[field])}
                                  disabled={!isHr || Boolean(busyKey)}
                                  onChange={(e) =>
                                    postAction(
                                      {
                                        offboardingCaseId: c.id,
                                        action: "update_offboarding",
                                        checklist: { [field]: e.target.checked },
                                      },
                                      `chk:${c.id}:${field}`,
                                      `Updated ${label}.`
                                    )
                                  }
                                  className="rounded border-slate-600"
                                />
                                {label}
                              </label>
                            ))}
                          </div>
                        </div>

                        {/* 3. Automated F&F Settlement */}
                        <div className="rounded-lg border border-emerald-500/25 bg-emerald-500/5 p-3.5 space-y-2">
                          <p className="text-xs font-semibold text-emerald-300 flex items-center gap-1.5">
                            <IndianRupee className="h-4 w-4" />
                            Automated F&amp;F Settlement
                          </p>
                          <div className="space-y-1 text-xs text-slate-300">
                            <div className="flex justify-between text-[11px] text-slate-400">
                              <span>Monthly Pay / Daily Rate:</span>
                              <span>₹{c.fnf.monthly_salary_inr.toLocaleString("en-IN")} (₹{c.fnf.daily_rate_inr}/d)</span>
                            </div>
                            <div className="flex justify-between">
                              <span>Earned Wages ({c.fnf.worked_days_current_month}d):</span>
                              <span>₹{c.fnf.earned_wages_inr.toLocaleString("en-IN")}</span>
                            </div>
                            <div className="flex justify-between">
                              <span>Leave Encashment ({c.fnf.unavailed_earned_leave_days}d):</span>
                              <span>₹{c.fnf.leave_encashment_inr.toLocaleString("en-IN")}</span>
                            </div>
                            {(c.fnf.notice_pay_in_lieu_inr ?? 0) > 0 && (
                              <div className="flex justify-between text-emerald-300">
                                <span>Notice Pay in Lieu (§19):</span>
                                <span>+₹{(c.fnf.notice_pay_in_lieu_inr ?? 0).toLocaleString("en-IN")}</span>
                              </div>
                            )}
                            {(c.fnf.retrenchment_compensation_inr ?? 0) > 0 && (
                              <div className="flex justify-between text-emerald-300">
                                <span>Retrenchment Comp (15d/yr):</span>
                                <span>+₹{(c.fnf.retrenchment_compensation_inr ?? 0).toLocaleString("en-IN")}</span>
                              </div>
                            )}
                            {(c.fnf.gratuity_inr ?? 0) > 0 && (
                              <div className="flex justify-between text-emerald-300">
                                <span>Statutory Gratuity:</span>
                                <span>+₹{(c.fnf.gratuity_inr ?? 0).toLocaleString("en-IN")}</span>
                              </div>
                            )}
                            {c.fnf.notice_shortfall_deduction_inr > 0 && (
                              <div className="flex justify-between text-rose-300">
                                <span>Notice Shortfall (≤15d cap):</span>
                                <span>−₹{c.fnf.notice_shortfall_deduction_inr.toLocaleString("en-IN")}</span>
                              </div>
                            )}
                            {(c.fnf.unreturned_asset_deduction_inr ?? 0) > 0 && (
                              <div className="flex justify-between text-rose-300 font-medium">
                                <span>Unreturned IT Asset ({c.fnf.unreturned_assets_count ?? 1}):</span>
                                <span>−₹{(c.fnf.unreturned_asset_deduction_inr ?? 0).toLocaleString("en-IN")}</span>
                              </div>
                            )}
                            <div className="flex justify-between border-t border-emerald-500/20 pt-1 font-bold text-emerald-200">
                              <span>Net Payable:</span>
                              <span>₹{c.fnf.net_payable_inr.toLocaleString("en-IN")}</span>
                            </div>
                            {(c.fnf.recovery_balance_inr ?? 0) > 0 && (
                              <div className="flex justify-between text-amber-300 font-semibold">
                                <span>Balance Recoverable from Employee:</span>
                                <span>₹{(c.fnf.recovery_balance_inr ?? 0).toLocaleString("en-IN")}</span>
                              </div>
                            )}
                          </div>

                          {c.fnf.fnf_status === "paid" ? (
                            <p className="text-[11px] text-emerald-300">
                              ✓ Paid {c.fnf.fnf_payout_ref ? `(Ref: ${c.fnf.fnf_payout_ref})` : ""}
                            </p>
                          ) : (
                            isHr && (
                              <div className="flex items-center gap-1.5 pt-1">
                                <input
                                  type="text"
                                  placeholder="UTR / Payout Ref"
                                  value={payoutRefs[c.id] || ""}
                                  onChange={(e) => setPayoutRefs((p) => ({ ...p, [c.id]: e.target.value }))}
                                  className="flex-1 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] text-slate-200"
                                />
                                <button
                                  onClick={() =>
                                    postAction(
                                      {
                                        offboardingCaseId: c.id,
                                        action: "update_offboarding",
                                        fnfStatus: "paid",
                                        fnfPayoutRef: payoutRefs[c.id] || "Manual Transfer",
                                      },
                                      `fnf:${c.id}`,
                                      `Marked F&F paid for ${c.employee_name}.`
                                    )
                                  }
                                  disabled={busyKey === `fnf:${c.id}`}
                                  className="rounded bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-500"
                                >
                                  Mark Paid
                                </button>
                              </div>
                            )
                          )}
                        </div>
                      </div>
                    </div>
                  )
                })
              )}
            </div>
          )}

          {/* TAB 4: ASSIGNED HR PARTNERS */}
          {tab === "hr_assign" && isHr && (
            <div className="rounded-xl border border-slate-800 bg-slate-900/75 p-5 space-y-4">
              <div>
                <h2 className="text-sm font-semibold text-slate-100 flex items-center gap-2">
                  <UserCog className="h-4 w-4 text-emerald-400" />
                  Mandatory Assigned HR Partner per Employee
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Every employee defaults to Founder until HR appoints a dedicated HR Partner. Absconding escalations route directly to the employee&apos;s Assigned HR Partner.
                </p>
              </div>

              <div className="divide-y divide-slate-800">
                {(data?.staffHrAssignments ?? []).map((s) => (
                  <div key={s.userId} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="text-xs">
                      <p className="font-semibold text-slate-100">
                        {s.name} <span className="font-normal text-slate-400">({s.email})</span>
                      </p>
                      <p className="text-slate-400">
                        {s.departmentName || "No Department"} · Current HR:{" "}
                        <span className="text-emerald-300">
                          {s.assignedHrName} {s.isFallbackFounder ? "(Default Founder)" : ""}
                        </span>
                      </p>
                    </div>

                    <select
                      value={s.assignedHrId || ""}
                      disabled={busyKey === `hr:${s.userId}`}
                      onChange={(e) => handleAssignHr(s.userId, e.target.value)}
                      className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-200"
                    >
                      {(data?.hrPartners ?? []).map((hr) => (
                        <option key={hr.id} value={hr.id}>
                          {hr.name} {hr.isFounder ? "(Founder / HR)" : "(HR)"}
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* TAB 5: ALL MISCONDUCT HISTORY */}
          {tab === "history" && (
            <div className="space-y-3">
              {(data?.records ?? []).length === 0 ? (
                <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-10 text-center text-sm text-slate-400">
                  No misconduct records logged yet.
                </div>
              ) : (
                (data?.records ?? []).map((rec) => {
                  const st = STATUS_BADGE[rec.status] || STATUS_BADGE.open
                  return (
                    <div key={rec.id} className="rounded-xl border border-slate-800 bg-slate-900/75 p-4 space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-semibold text-red-400">{rec.case_code}</span>
                        <span className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${st.cls}`}>
                          {st.label}
                        </span>
                        <span className="rounded-full border border-slate-700 bg-slate-800 px-2 py-0.5 text-[10px] font-semibold text-slate-300">
                          MISCONDUCT ON FILE
                        </span>
                      </div>
                      <p className="text-sm font-semibold text-slate-100">
                        {rec.employee_name} <span className="text-xs font-normal text-slate-400">({rec.employee_email})</span>
                      </p>
                      <p className="text-xs text-slate-400 flex flex-wrap gap-4">
                        <span className="inline-flex items-center gap-1">
                          <AlertTriangle className="h-3 w-3 text-amber-400" />
                          {rec.consecutive_absent_days} absent days
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <Mail className="h-3 w-3" />
                          SCN: {rec.employee_scn_sent_at ? new Date(rec.employee_scn_sent_at).toLocaleDateString("en-IN") : "Pending"}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <Clock className="h-3 w-3" />
                          Alerts: {rec.manager_alert_count}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <UserCheck className="h-3 w-3 text-emerald-400" />
                          HR: {rec.assigned_hr_name || "Founder"}
                        </span>
                      </p>
                      {rec.resolution_note && (
                        <p className="text-xs text-slate-300 border-t border-slate-800 pt-2">{rec.resolution_note}</p>
                      )}
                    </div>
                  )
                })
              )}
            </div>
          )}
        </>
      )}
    </div>
  )
}
