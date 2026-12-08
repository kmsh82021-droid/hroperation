"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Loader2,
  Mail,
  RefreshCw,
  ShieldAlert,
  UserX,
  XCircle,
} from "lucide-react"

type MisconductStatus =
  | "open"
  | "resolved_returned"
  | "resolved_leave"
  | "resolved_resigned"
  | "absconded_terminated"

interface MisconductRecord {
  id: string
  case_code: string
  user_id: string
  employee_name: string
  employee_email: string
  department_name: string | null
  manager_name: string | null
  manager_email: string | null
  misconduct_logged: true
  consecutive_absent_days: number
  absent_dates: string[]
  streak_start_date: string | null
  status: MisconductStatus
  employee_scn_sent_at: string | null
  manager_alert_count: number
  last_manager_alert_date: string | null
  resolution_note: string | null
  resolved_by_name: string | null
  resolved_at: string | null
  created_at: string
  updated_at: string
}

const STATUS_BADGE: Record<MisconductStatus, { label: string; cls: string }> = {
  open: { label: "Open — Action Required", cls: "bg-red-500/15 text-red-300 border-red-500/30" },
  absconded_terminated: {
    label: "Absconded / Terminated (Misconduct)",
    cls: "bg-rose-500/20 text-rose-200 border-rose-500/40",
  },
  resolved_returned: {
    label: "Returned (Misconduct Logged)",
    cls: "bg-amber-500/15 text-amber-300 border-amber-500/30",
  },
  resolved_leave: {
    label: "Applied Leave (Misconduct Logged)",
    cls: "bg-sky-500/15 text-sky-300 border-sky-500/30",
  },
  resolved_resigned: {
    label: "Resigned (Misconduct Logged)",
    cls: "bg-slate-500/15 text-slate-300 border-slate-500/30",
  },
}

export default function AbscondingPage() {
  const [records, setRecords] = useState<MisconductRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; msg: string } | null>(null)
  const [tab, setTab] = useState<"open" | "all">("open")
  const [busyId, setBusyId] = useState<string | null>(null)

  const loadRecords = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch("/api/absconding", { cache: "no-store" })
      const json = await res.json()
      if (!res.ok) {
        setError(json.error || "Failed to load absconding records.")
        setRecords([])
      } else {
        setRecords(json.records || [])
      }
    } catch (e: any) {
      setError(e?.message || "Network error loading absconding records.")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    loadRecords()
  }, [loadRecords])

  const filtered = useMemo(() => {
    if (tab === "open") return records.filter((r) => r.status === "open")
    return records
  }, [records, tab])

  async function handleMarkAbsconded(rec: MisconductRecord) {
    const confirmed = window.confirm(
      `Mark ${rec.employee_name} (${rec.case_code}) as ABSCONDED & TERMINATE for Misconduct?\n\n` +
        `This immediately deactivates their portal login, ends their job assignment, logs a permanent misconduct termination, and sends them a Termination Order email.`
    )
    if (!confirmed) return

    setFeedback(null)
    setBusyId(rec.id)
    try {
      const res = await fetch("/api/absconding", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ caseId: rec.id, action: "mark_absconded" }),
      })
      const json = await res.json()
      if (!res.ok) {
        setFeedback({ type: "err", msg: json.error || "Failed to mark employee absconded." })
      } else {
        setFeedback({
          type: "ok",
          msg: `${rec.employee_name} marked absconded & terminated (${rec.case_code}). Access revoked and termination email dispatched.`,
        })
        await loadRecords()
      }
    } catch (err: any) {
      setFeedback({ type: "err", msg: err?.message || "Network error." })
    } finally {
      setBusyId(null)
    }
  }

  const openCount = records.filter((r) => r.status === "open").length

  return (
    <div className="space-y-6 pb-12">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2.5">
            <ShieldAlert className="h-6 w-6 text-red-400" />
            <h1 className="text-2xl font-bold text-slate-100">Absconding &amp; Misconduct Monitor</h1>
          </div>
          <p className="mt-1 text-sm text-slate-400">
            Staff with 7+ missed scheduled days trigger a Misconduct Show-Cause email on Day 8 and daily manager alerts until resolved. All incidents remain permanently logged as misconduct.
          </p>
        </div>

        <button
          onClick={loadRecords}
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
            {feedback.type === "ok" ? (
              <CheckCircle2 className="h-4 w-4 shrink-0" />
            ) : (
              <XCircle className="h-4 w-4 shrink-0" />
            )}
            {feedback.msg}
          </span>
          <button onClick={() => setFeedback(null)} className="text-xs underline">
            Dismiss
          </button>
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-300">
          {error}
        </div>
      )}

      <div className="flex items-center gap-2 border-b border-slate-800 pb-3">
        <button
          onClick={() => setTab("open")}
          className={`rounded-lg px-3 py-1.5 text-xs font-medium ${
            tab === "open"
              ? "bg-red-600 text-white"
              : "bg-slate-900 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
          }`}
        >
          Open Action Required ({openCount})
        </button>
        <button
          onClick={() => setTab("all")}
          className={`rounded-lg px-3 py-1.5 text-xs font-medium ${
            tab === "all"
              ? "bg-blue-600 text-white"
              : "bg-slate-900 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
          }`}
        >
          All Misconduct History ({records.length})
        </button>
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-16 text-sm text-slate-400">
          <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading absconding &amp; misconduct records...
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-10 text-center">
          <CheckCircle2 className="mx-auto h-8 w-8 text-emerald-500/70" />
          <p className="mt-2 text-sm font-medium text-slate-300">
            {tab === "open" ? "No open absconding alerts" : "No misconduct records logged yet"}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Employees missing 7+ scheduled working days without leave or resignation appear here automatically on Day 8.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {filtered.map((rec) => {
            const st = STATUS_BADGE[rec.status] || STATUS_BADGE.open
            return (
              <div
                key={rec.id}
                className="rounded-xl border border-slate-800 bg-slate-900/75 p-5 space-y-3"
              >
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-semibold text-red-400">
                        {rec.case_code}
                      </span>
                      <span className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${st.cls}`}>
                        {st.label}
                      </span>
                      <span className="rounded-full border border-amber-500/30 bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-amber-300">
                        {rec.consecutive_absent_days} Absent Days
                      </span>
                      <span className="rounded-full border border-slate-700 bg-slate-800 px-2 py-0.5 text-[10px] font-semibold text-slate-300">
                        MISCONDUCT ON FILE
                      </span>
                    </div>

                    <h3 className="text-base font-semibold text-slate-100">
                      {rec.employee_name}{" "}
                      <span className="text-xs font-normal text-slate-400">({rec.employee_email})</span>
                    </h3>

                    <p className="text-xs text-slate-400">
                      {rec.department_name ? `Department: ${rec.department_name} · ` : ""}
                      Reporting Manager: <span className="text-slate-200">{rec.manager_name || "Unassigned"}</span>
                    </p>
                  </div>

                  {rec.status === "open" && (
                    <button
                      onClick={() => handleMarkAbsconded(rec)}
                      disabled={busyId === rec.id}
                      className="self-start inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-red-500 disabled:opacity-50"
                    >
                      {busyId === rec.id ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <UserX className="h-3.5 w-3.5" />
                      )}
                      Mark Absconded (Misconduct Termination)
                    </button>
                  )}
                </div>

                <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 text-xs text-slate-300 space-y-1.5">
                  <p className="flex items-center gap-1.5">
                    <AlertTriangle className="h-3.5 w-3.5 text-amber-400 shrink-0" />
                    <span>
                      <strong className="text-slate-200">Unapproved Absent Dates:</strong>{" "}
                      {rec.absent_dates.join(", ")}
                    </span>
                  </p>
                  <p className="flex flex-wrap items-center gap-4 text-slate-400">
                    <span className="inline-flex items-center gap-1">
                      <Mail className="h-3 w-3" />
                      Employee Misconduct SCN:{" "}
                      {rec.employee_scn_sent_at
                        ? `Sent ${new Date(rec.employee_scn_sent_at).toLocaleDateString("en-IN")}`
                        : "Pending"}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Clock className="h-3 w-3" />
                      Manager Daily Alerts Sent: {rec.manager_alert_count}
                    </span>
                  </p>
                  {rec.resolution_note && (
                    <p className="text-slate-200 pt-1 border-t border-slate-800/80">
                      <strong>Resolution:</strong> {rec.resolution_note}
                    </p>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
