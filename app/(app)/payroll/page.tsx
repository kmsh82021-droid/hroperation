"use client"

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import {
  IndianRupee,
  Clock,
  CalendarDays,
  CheckCircle2,
  AlertCircle,
  Briefcase,
  Users,
  RefreshCw,
  ShieldCheck,
  FileText,
  ArrowLeft,
  Hourglass,
  XCircle,
} from "lucide-react"
import { getIstDateString, type DayPayBreakdown, type MonthlyPayrollSummary } from "@/lib/payroll"
import { ResignationPanel } from "./resignation-panel"
import { TaxRegimePanel } from "./tax-regime-panel"

interface JobAssignmentData {
  id: string
  role_title: string
  track: string
  department: string
  location: string
  duration: string
  compensation_label: string
  monthly_salary: number
  currency: string
  daily_target_hours: number
  working_days_per_month: number
  work_timings: string
  notice_period_days?: number | null
  leaves_per_week: number | null
  leaves_per_month: number | null
  leaves_per_year: number | null
  leaves_total: number | null
  leave_clauses: string
  terms_conditions: string
  joined_date: string
  assigned_by_name: string
}

interface PayrollResponse {
  month: string
  canViewTeam: boolean
  isFullAdmin: boolean
  needsMigration?: boolean
  error?: string
  employee?: {
    userId: string
    name: string
    email: string
    jobTitle: string | null
  }
  assignment: JobAssignmentData | null
  approvedPaidLeaveUsedThisYear?: number
  summary: MonthlyPayrollSummary | null
  days: DayPayBreakdown[]
}

interface TeamPayrollRow {
  userId: string
  name: string
  email: string
  roleTitle: string | null
  track: string | null
  department: string | null
  hasAssignment: boolean
  leavesPerMonth: number | null
  leavesPerYear: number | null
  leavesTotal: number | null
  summary: MonthlyPayrollSummary
}

function fmtINR(amount: number): string {
  return `₹${Math.round(amount).toLocaleString("en-IN")}`
}

function fmtINR2(amount: number): string {
  return `₹${amount.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

function fmtTime(iso: string | null): string {
  if (!iso) return "—"
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return "—"
  return d.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: true })
}

function dayStatusBadge(status: DayPayBreakdown["dayStatus"]) {
  switch (status) {
    case "full_day":
      return {
        label: "Full Day (100%)",
        cls: "bg-emerald-500/15 text-emerald-500 border-emerald-500/30",
      }
    case "public_holiday":
      return {
        label: "Festive Holiday (100%)",
        cls: "bg-emerald-500/15 text-emerald-500 border-emerald-500/30",
      }
    case "partial_day":
      return {
        label: "Prorated Hours",
        cls: "bg-amber-500/15 text-amber-500 border-amber-500/30",
      }
    case "approved_leave_full":
      return {
        label: "Approved Leave (100%)",
        cls: "bg-blue-500/15 text-blue-500 border-blue-500/30",
      }
    case "approved_leave_half":
      return {
        label: "Half-Day Approved Leave",
        cls: "bg-blue-500/15 text-blue-500 border-blue-500/30",
      }
    case "leave_pending":
      return {
        label: "Leave Pending (Unpaid)",
        cls: "bg-orange-500/15 text-orange-500 border-orange-500/30",
      }
    case "leave_rejected":
      return {
        label: "Leave Rejected (Unpaid)",
        cls: "bg-red-500/15 text-red-500 border-red-500/30",
      }
    case "unpaid_leave":
      return {
        label: "Unpaid Leave (LOP)",
        cls: "bg-red-500/15 text-red-400 border-red-500/30",
      }
    case "wfh_day":
      return {
        label: "WFH",
        cls: "bg-indigo-500/15 text-indigo-400 border-indigo-500/30",
      }
    case "in_progress":
      return {
        label: "Clocked In (Live)",
        cls: "bg-cyan-500/15 text-cyan-500 border-cyan-500/30",
      }
    case "missing_clock_out":
      return {
        label: "Missing Clock-Out",
        cls: "bg-red-500/15 text-red-500 border-red-500/30",
      }
    case "weekly_off":
      return {
        label: "Weekly Off",
        cls: "bg-muted text-muted-foreground border-border",
      }
    case "upcoming":
      return {
        label: "Upcoming",
        cls: "bg-muted/50 text-muted-foreground border-border",
      }
    default:
      return {
        label: "Absent (₹0)",
        cls: "bg-red-500/10 text-red-400 border-red-500/20",
      }
  }
}

export default function PayrollPage() {
  const defaultMonth = getIstDateString().slice(0, 7)

  const [month, setMonth] = useState(defaultMonth)
  const [activeTab, setActiveTab] = useState<"self" | "team">("self")
  const [inspectUserId, setInspectUserId] = useState<string | null>(null)
  const [showAllDays, setShowAllDays] = useState(false)

  const [data, setData] = useState<PayrollResponse | null>(null)
  const [teamRows, setTeamRows] = useState<TeamPayrollRow[]>([])
  const [loading, setLoading] = useState(true)
  const [teamLoading, setTeamLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function loadSelfPayroll(targetMonth: string, userId: string | null) {
    setLoading(true)
    setError(null)
    try {
      const qs = new URLSearchParams({ month: targetMonth })
      if (userId) qs.set("userId", userId)
      const res = await fetch(`/api/payroll?${qs.toString()}`, { cache: "no-store" })
      const json = (await res.json()) as PayrollResponse
      if (!res.ok) {
        setError(json.error || "Could not load payroll data.")
        setData(null)
      } else {
        setData(json)
        if (json.error) setError(json.error)
      }
    } catch {
      setError("Network error while loading payroll.")
    } finally {
      setLoading(false)
    }
  }

  async function loadTeamPayroll(targetMonth: string) {
    setTeamLoading(true)
    try {
      const res = await fetch(`/api/payroll?mode=team&month=${encodeURIComponent(targetMonth)}`, {
        cache: "no-store",
      })
      const json = await res.json()
      if (res.ok) {
        setTeamRows(json.team || [])
        if (json.error) setError(json.error)
      }
    } finally {
      setTeamLoading(false)
    }
  }

  useEffect(() => {
    loadSelfPayroll(month, inspectUserId)
  }, [month, inspectUserId])

  useEffect(() => {
    if (activeTab === "team" && data?.canViewTeam) {
      loadTeamPayroll(month)
    }
  }, [activeTab, month, data?.canViewTeam])

  const visibleDays = useMemo(() => {
    const all = data?.days ?? []
    if (showAllDays) return all
    return all.filter((d) => d.dayStatus !== "upcoming")
  }, [data?.days, showAllDays])

  const assignment = data?.assignment ?? null
  const summary = data?.summary ?? null

  const teamTotalPayable = useMemo(
    () => teamRows.reduce((acc, r) => acc + (r.summary?.totalEarnedPay || 0), 0),
    [teamRows]
  )

  return (
    <div className="space-y-6 p-4 sm:p-6 max-w-7xl mx-auto">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="inline-flex items-center gap-2 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-xs font-semibold text-emerald-500 mb-2">
            <IndianRupee className="h-3.5 w-3.5" />
            Job Terms, Leaves &amp; Attendance Pay Grade
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight">
            {inspectUserId && data?.employee
              ? `${data.employee.name} — Pay & Attendance`
              : "My Pay & Job Terms"}
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Your assigned job role, leave entitlements, daily 9-hour pay grade progress, and manager-approved leave pay.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {inspectUserId && (
            <button
              type="button"
              onClick={() => setInspectUserId(null)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-orange-500/30 bg-orange-500/10 px-3 py-2 text-xs font-semibold text-orange-500 hover:bg-orange-500/20 cursor-pointer"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to My Pay
            </button>
          )}
          <input
            type="month"
            value={month}
            onChange={(e) => setMonth(e.target.value || defaultMonth)}
            className="h-9 rounded-xl border border-border bg-card px-3 text-xs font-semibold"
          />
          <a
            href={`/api/payroll/payslip?month=${encodeURIComponent(month)}${
              inspectUserId ? `&userId=${encodeURIComponent(inspectUserId)}` : ""
            }`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 h-9 rounded-xl bg-emerald-600 hover:bg-emerald-500 px-3.5 text-xs font-bold text-white"
          >
            Payslip PDF
          </a>
          <button
            type="button"
            onClick={() => {
              loadSelfPayroll(month, inspectUserId)
              if (activeTab === "team" && data?.canViewTeam) loadTeamPayroll(month)
            }}
            disabled={loading || teamLoading}
            className="inline-flex items-center gap-1.5 h-9 rounded-xl border border-border bg-card px-3.5 text-xs font-semibold hover:bg-accent cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading || teamLoading ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Mode Tabs for Admin / Manager / Accounts */}
      {data?.canViewTeam && (
        <div className="flex items-center gap-2 border-b border-border pb-3">
          <button
            type="button"
            onClick={() => setActiveTab("self")}
            className={`rounded-xl px-4 py-2 text-xs font-bold transition-all cursor-pointer ${
              activeTab === "self"
                ? "bg-gradient-to-r from-red-600 to-orange-500 text-white shadow-sm"
                : "bg-card border border-border text-muted-foreground hover:text-foreground"
            }`}
          >
            {inspectUserId && data.employee ? `${data.employee.name}'s Breakdown` : "My Pay & Job Terms"}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("team")}
            className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold transition-all cursor-pointer ${
              activeTab === "team"
                ? "bg-gradient-to-r from-red-600 to-orange-500 text-white shadow-sm"
                : "bg-card border border-border text-muted-foreground hover:text-foreground"
            }`}
          >
            <Users className="h-3.5 w-3.5" />
            Team Payroll ({teamRows.length || "View"})
          </button>
        </div>
      )}

      {error && (
        <div className="flex items-start gap-2.5 rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-500">
          <AlertCircle className="h-5 w-5 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {activeTab === "team" && data?.canViewTeam ? (
        /* ── TEAM PAYROLL SUMMARY TABLE ─────────────────────────── */
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <div className="rounded-2xl border border-border bg-card p-4">
              <p className="text-xs text-muted-foreground">Team Members</p>
              <p className="mt-1 text-2xl font-extrabold">{teamRows.length}</p>
            </div>
            <div className="rounded-2xl border border-border bg-card p-4">
              <p className="text-xs text-muted-foreground">Assigned Job Roles</p>
              <p className="mt-1 text-2xl font-extrabold text-emerald-500">
                {teamRows.filter((r) => r.hasAssignment).length}
              </p>
            </div>
            <div className="rounded-2xl border border-border bg-card p-4 col-span-2 sm:col-span-1">
              <p className="text-xs text-muted-foreground">Total Payable ({month})</p>
              <p className="mt-1 text-2xl font-extrabold text-orange-500">
                {fmtINR(teamTotalPayable)}
              </p>
            </div>
          </div>

          <div className="overflow-hidden rounded-2xl border border-border bg-card">
            {teamLoading ? (
              <div className="p-10 text-center text-sm text-muted-foreground">
                Calculating team payroll for {month}...
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-border bg-muted/40 text-xs uppercase text-muted-foreground">
                    <tr>
                      <th className="px-4 py-3 font-semibold">Employee</th>
                      <th className="px-4 py-3 font-semibold">Assigned Job</th>
                      <th className="px-4 py-3 font-semibold">Monthly Salary</th>
                      <th className="px-4 py-3 font-semibold">Full / Partial</th>
                      <th className="px-4 py-3 font-semibold">Paid Leaves</th>
                      <th className="px-4 py-3 font-semibold">Hours Worked</th>
                      <th className="px-4 py-3 font-semibold">Earned Pay</th>
                      <th className="px-4 py-3 font-semibold">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {teamRows.map((row) => (
                      <tr key={row.userId} className="hover:bg-muted/20">
                        <td className="px-4 py-3">
                          <div className="font-semibold">{row.name}</div>
                          <div className="text-xs text-muted-foreground">{row.email}</div>
                        </td>
                        <td className="px-4 py-3">
                          {row.hasAssignment ? (
                            <div>
                              <div className="font-medium text-xs">{row.roleTitle}</div>
                              <div className="text-[11px] text-muted-foreground">
                                {row.department} · {row.track}
                              </div>
                            </div>
                          ) : (
                            <Link
                              href="/admin/org"
                              className="text-xs font-semibold text-orange-500 hover:underline"
                            >
                              Unassigned — Assign in Org
                            </Link>
                          )}
                        </td>
                        <td className="px-4 py-3 font-semibold">
                          {row.summary.monthlySalary > 0 ? fmtINR(row.summary.monthlySalary) : "—"}
                        </td>
                        <td className="px-4 py-3 text-xs">
                          <span className="font-semibold text-emerald-500">
                            {row.summary.fullDaysCompleted} full
                          </span>
                          {row.summary.partialDaysCount > 0 && (
                            <span className="text-amber-500 ml-1.5">
                              · {row.summary.partialDaysCount} partial
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-xs">
                          <span className="font-semibold text-blue-500">
                            {row.summary.approvedPaidLeaveDays}d
                          </span>
                          {row.summary.pendingLeaveDays > 0 && (
                            <span className="text-orange-500 ml-1.5">
                              ({row.summary.pendingLeaveDays} pending)
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-xs font-medium">
                          {row.summary.totalWorkedHours}h
                        </td>
                        <td className="px-4 py-3 font-bold text-emerald-500">
                          {fmtINR2(row.summary.totalEarnedPay)}
                        </td>
                        <td className="px-4 py-3">
                          <button
                            type="button"
                            onClick={() => {
                              setInspectUserId(row.userId)
                              setActiveTab("self")
                            }}
                            className="rounded-lg border border-border bg-background px-2.5 py-1 text-xs font-semibold hover:bg-accent cursor-pointer"
                          >
                            Inspect Days
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      ) : loading ? (
        <div className="rounded-2xl border border-border bg-card p-12 text-center text-sm text-muted-foreground">
          Loading job terms &amp; daily attendance pay breakdown...
        </div>
      ) : (
        /* ── SINGLE EMPLOYEE VIEW ────────────────────────────────── */
        <div className="space-y-6">
          {/* Job Role, Salary & Leave Entitlements Card */}
          {assignment ? (
            <div className="rounded-2xl border border-border bg-card p-5 space-y-4 shadow-sm">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Briefcase className="h-4 w-4 text-orange-500" />
                    <h2 className="text-lg font-bold">{assignment.role_title}</h2>
                    <span className="rounded-full bg-orange-500/15 px-2.5 py-0.5 text-[11px] font-bold text-orange-500">
                      {assignment.track}
                    </span>
                    <span className="rounded-full bg-muted px-2.5 py-0.5 text-[11px] font-semibold text-muted-foreground">
                      {assignment.department}
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {assignment.work_timings} · Joined {assignment.joined_date}
                    {assignment.notice_period_days != null && assignment.notice_period_days > 0
                      ? ` · Mandatory Notice: ${assignment.notice_period_days} Days`
                      : ""}
                    {assignment.location ? ` · ${assignment.location}` : ""}
                  </p>
                </div>

                <div className="flex flex-wrap gap-2 sm:text-right">
                  <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-500">
                      Monthly Salary
                    </p>
                    <p className="text-lg font-extrabold text-emerald-500">
                      {fmtINR(assignment.monthly_salary)}
                    </p>
                  </div>
                  <div className="rounded-xl border border-border bg-muted/30 px-3.5 py-2">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                      Daily Pay Grade ({assignment.daily_target_hours}h)
                    </p>
                    <p className="text-lg font-extrabold">
                      {summary ? fmtINR(summary.dailyRate) : "—"}
                      <span className="text-xs font-medium text-muted-foreground">/day</span>
                    </p>
                  </div>
                </div>
              </div>

              {/* Leave Entitlements Associated with Job */}
              <div className="rounded-xl border border-blue-500/20 bg-blue-500/5 p-4 space-y-2.5">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-bold uppercase tracking-wider text-blue-500 flex items-center gap-1.5">
                    <CalendarDays className="h-3.5 w-3.5" />
                    Leave Entitlements Associated With Your Job
                  </p>
                  <Link
                    href="/leave"
                    className="text-xs font-semibold text-blue-500 hover:underline"
                  >
                    Apply for Leave →
                  </Link>
                </div>
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5">
                  <div className="rounded-lg border border-border/60 bg-background/70 p-2.5">
                    <p className="text-[10px] text-muted-foreground uppercase font-semibold">Per Week</p>
                    <p className="text-base font-bold mt-0.5">
                      {assignment.leaves_per_week != null ? `${assignment.leaves_per_week} d` : "—"}
                    </p>
                  </div>
                  <div className="rounded-lg border border-border/60 bg-background/70 p-2.5">
                    <p className="text-[10px] text-muted-foreground uppercase font-semibold">Per Month</p>
                    <p className="text-base font-bold mt-0.5">
                      {assignment.leaves_per_month != null ? `${assignment.leaves_per_month} d` : "—"}
                    </p>
                  </div>
                  <div className="rounded-lg border border-border/60 bg-background/70 p-2.5">
                    <p className="text-[10px] text-muted-foreground uppercase font-semibold">Per Year</p>
                    <p className="text-base font-bold mt-0.5">
                      {assignment.leaves_per_year != null ? `${assignment.leaves_per_year} d` : "—"}
                    </p>
                  </div>
                  <div className="rounded-lg border border-border/60 bg-background/70 p-2.5">
                    <p className="text-[10px] text-muted-foreground uppercase font-semibold">Total Allowed</p>
                    <p className="text-base font-bold mt-0.5">
                      {assignment.leaves_total != null ? `${assignment.leaves_total} d` : "—"}
                    </p>
                  </div>
                  <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-2.5">
                    <p className="text-[10px] text-emerald-500 uppercase font-semibold">Approved Used (Yr)</p>
                    <p className="text-base font-bold text-emerald-500 mt-0.5">
                      {data?.approvedPaidLeaveUsedThisYear ?? 0} d
                    </p>
                  </div>
                </div>
                {assignment.leave_clauses && (
                  <p className="text-xs text-muted-foreground">
                    <strong className="text-foreground">Leave Clauses:</strong> {assignment.leave_clauses}
                  </p>
                )}
              </div>

              {assignment.terms_conditions && (
                <div className="rounded-xl border border-amber-500/20 bg-amber-500/5 px-3.5 py-2.5 text-xs text-muted-foreground flex items-start gap-2">
                  <FileText className="h-4 w-4 text-amber-500 shrink-0 mt-0.5" />
                  <div>
                    <strong className="text-foreground">Role Terms &amp; Conditions:</strong>{" "}
                    {assignment.terms_conditions}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-3">
                <AlertCircle className="h-5 w-5 text-amber-500 shrink-0 mt-0.5" />
                <div className="text-sm">
                  <p className="font-bold text-foreground">No Job Role &amp; Salary Assigned Yet</p>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Once HR / Admin assigns your hired job role, your monthly salary, daily 9-hour pay grade, and leave entitlements will appear here automatically.
                  </p>
                </div>
              </div>
              {data?.isFullAdmin && (
                <Link
                  href="/admin/org"
                  className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-red-600 to-orange-500 px-4 py-2 text-xs font-bold text-white shrink-0"
                >
                  Assign Job Role in Org →
                </Link>
              )}
            </div>
          )}

          {/* Monthly KPI Summary Cards */}
          {summary && (
            <>
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <div className="rounded-2xl border border-emerald-500/30 bg-card p-4">
                  <div className="flex items-center justify-between text-xs text-muted-foreground">
                    <span>Earned Pay ({month})</span>
                    <IndianRupee className="h-4 w-4 text-emerald-500" />
                  </div>
                  <p className="mt-2 text-2xl font-extrabold text-emerald-500">
                    {fmtINR2(summary.totalEarnedPay)}
                  </p>
                  <p className="text-[11px] text-muted-foreground mt-1">
                    {summary.monthlySalary > 0
                      ? `of ${fmtINR(summary.monthlySalary)} (${Math.round(
                          (summary.totalEarnedPay / summary.monthlySalary) * 100
                        )}%) · ${fmtINR(summary.hourlyRate)}/hr`
                      : "Assign salary to calculate"}
                  </p>
                </div>

                <div className="rounded-2xl border border-border bg-card p-4">
                  <div className="flex items-center justify-between text-xs text-muted-foreground">
                    <span>Full {summary.dailyTargetHours}h Days</span>
                    <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                  </div>
                  <p className="mt-2 text-2xl font-extrabold">{summary.fullDaysCompleted}</p>
                  <p className="text-[11px] text-muted-foreground mt-1">
                    100% daily pay grade completed
                  </p>
                </div>

                <div className="rounded-2xl border border-border bg-card p-4">
                  <div className="flex items-center justify-between text-xs text-muted-foreground">
                    <span>Partial Days (Prorated)</span>
                    <Clock className="h-4 w-4 text-amber-500" />
                  </div>
                  <p className="mt-2 text-2xl font-extrabold">{summary.partialDaysCount}</p>
                  <p className="text-[11px] text-muted-foreground mt-1">
                    {summary.totalWorkedHours}h total worked this month
                  </p>
                </div>

                <div className="rounded-2xl border border-border bg-card p-4">
                  <div className="flex items-center justify-between text-xs text-muted-foreground">
                    <span>Approved Paid Leaves</span>
                    <ShieldCheck className="h-4 w-4 text-blue-500" />
                  </div>
                  <p className="mt-2 text-2xl font-extrabold text-blue-500">
                    {summary.approvedPaidLeaveDays}d
                  </p>
                  <p className="text-[11px] text-muted-foreground mt-1">
                    {summary.pendingLeaveDays > 0 ? (
                      <span className="text-orange-500 font-semibold">
                        {summary.pendingLeaveDays}d pending approval (unpaid)
                      </span>
                    ) : summary.rejectedLeaveDays > 0 ? (
                      <span className="text-red-400">
                        {summary.rejectedLeaveDays}d rejected (unpaid)
                      </span>
                    ) : (
                      "Only manager-approved leaves are paid"
                    )}
                  </p>
                </div>
              </div>

              {/* Pay Calculation Rules Strip */}
              <div className="rounded-xl border border-border bg-muted/30 px-4 py-2.5 text-xs text-muted-foreground flex flex-wrap items-center justify-between gap-2">
                <span>
                  <strong className="text-foreground">Pay Grade Rules:</strong>{" "}
                  ≥{summary.dailyTargetHours}h clock-in to clock-out = 100% day pay ({fmtINR(summary.dailyRate)}) ·
                  &lt;{summary.dailyTargetHours}h with no leave = prorated ({fmtINR(summary.hourlyRate)}/hr) ·
                  Leaves processed only when approved by manager.
                </span>
                <label className="inline-flex items-center gap-1.5 text-xs font-medium cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={showAllDays}
                    onChange={(e) => setShowAllDays(e.target.checked)}
                    className="rounded border-border"
                  />
                  Show upcoming days
                </label>
              </div>
            </>
          )}

          {/* Day-by-Day Attendance & Pay Breakdown Table */}
          <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
            <div className="px-5 py-3.5 border-b border-border flex items-center justify-between">
              <h3 className="text-sm font-bold">Daily Attendance &amp; Pay Grade Log ({month})</h3>
              <span className="text-xs text-muted-foreground">
                {visibleDays.length} day{visibleDays.length === 1 ? "" : "s"} shown
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-border bg-muted/40 text-xs uppercase text-muted-foreground">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Date</th>
                    <th className="px-4 py-3 font-semibold">Clock In – Out</th>
                    <th className="px-4 py-3 font-semibold">Hours Worked</th>
                    <th className="px-4 py-3 font-semibold">Pay Grade Status</th>
                    <th className="px-4 py-3 font-semibold">Details</th>
                    <th className="px-4 py-3 font-semibold text-right">Day Pay</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {visibleDays.map((day) => {
                    const badge = dayStatusBadge(day.dayStatus)
                    const pct =
                      day.targetHours > 0
                        ? Math.min(100, Math.round((day.workedHours / day.targetHours) * 100))
                        : 0

                    return (
                      <tr key={day.date} className="hover:bg-muted/20">
                        <td className="px-4 py-3 whitespace-nowrap">
                          <div className="font-semibold text-xs">{day.date}</div>
                          <div className="text-[11px] text-muted-foreground">{day.weekdayLabel}</div>
                        </td>
                        <td className="px-4 py-3 text-xs whitespace-nowrap text-muted-foreground">
                          {day.clockIn ? `${fmtTime(day.clockIn)} – ${fmtTime(day.clockOut)}` : "—"}
                        </td>
                        <td className="px-4 py-3 min-w-[130px]">
                          <div className="flex items-center justify-between text-xs font-semibold">
                            <span>
                              {day.dayStatus === "in_progress"
                                ? `${day.elapsedHours ?? 0}h (live)`
                                : `${day.workedHours}h`}
                            </span>
                            <span className="text-[10px] text-muted-foreground">
                              / {day.targetHours}h
                            </span>
                          </div>
                          <div className="mt-1 h-1.5 w-full rounded-full bg-muted overflow-hidden">
                            <div
                              className={`h-full rounded-full transition-all ${
                                pct >= 100
                                  ? "bg-emerald-500"
                                  : pct > 0
                                  ? "bg-amber-500"
                                  : "bg-transparent"
                              }`}
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${badge.cls}`}
                          >
                            {day.dayStatus === "leave_pending" && <Hourglass className="h-3 w-3" />}
                            {day.dayStatus === "leave_rejected" && <XCircle className="h-3 w-3" />}
                            {badge.label}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-xs text-muted-foreground max-w-[260px]">
                          {day.note}
                        </td>
                        <td className="px-4 py-3 text-right font-bold whitespace-nowrap">
                          <span
                            className={
                              day.earnedPay > 0
                                ? "text-emerald-500"
                                : "text-muted-foreground"
                            }
                          >
                            {fmtINR2(day.earnedPay)}
                          </span>
                        </td>
                      </tr>
                    )
                  })}

                  {visibleDays.length === 0 && (
                    <tr>
                      <td colSpan={6} className="px-4 py-10 text-center text-xs text-muted-foreground">
                        No attendance days elapsed for {month} yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Tax Regime Selection (Income-tax Act §392) & Statutory Bank Details */}
      {!inspectUserId && <TaxRegimePanel month={month} />}

      {/* Resignation & Automatic Mandatory Notice Period */}
      {!inspectUserId && (
        <ResignationPanel
          noticePeriodDays={
            assignment?.notice_period_days != null
              ? Number(assignment.notice_period_days)
              : assignment?.track === "Full-Time"
              ? 30
              : 15
          }
          roleTitle={assignment?.role_title}
        />
      )}
    </div>
  )
}
