"use client"

import { useEffect, useState } from "react"
import { LogOut, Calendar, CheckCircle2, Clock, ShieldAlert, Undo2, UserX } from "lucide-react"
import { getIstDateString } from "@/lib/payroll"
import { toast } from "sonner"

interface ResignationRecord {
  id: string
  user_id: string
  employee_name: string
  employee_email: string
  role_title: string
  notice_period_days: number
  resignation_date: string
  calculated_last_working_day: string
  approved_last_working_day: string | null
  reason: string
  status: "pending" | "approved" | "withdrawn" | "completed"
  reviewed_by_name: string | null
  created_at: string
}

function addDays(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split("-").map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d + Math.max(0, days)))
  return dt.toISOString().slice(0, 10)
}

function daysUntil(targetIso: string): number {
  const todayIso = getIstDateString()
  const a = Date.parse(`${todayIso}T00:00:00Z`)
  const b = Date.parse(`${targetIso}T00:00:00Z`)
  return Math.max(0, Math.round((b - a) / 86_400_000))
}

export function ResignationPanel({
  noticePeriodDays,
  roleTitle,
}: {
  noticePeriodDays: number
  roleTitle?: string
}) {
  const [loading, setLoading] = useState(true)
  const [missingTable, setMissingTable] = useState(false)
  const [myResignations, setMyResignations] = useState<ResignationRecord[]>([])
  const [teamResignations, setTeamResignations] = useState<ResignationRecord[]>([])
  const [canReview, setCanReview] = useState(false)
  const [isAdmin, setIsAdmin] = useState(false)

  const [showForm, setShowForm] = useState(false)
  const [reason, setReason] = useState("")
  const [submitting, setSubmitting] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [lwdOverrides, setLwdOverrides] = useState<Record<string, string>>({})
  const [noticeModes, setNoticeModes] = useState<
    Record<
      string,
      "standard_notice" | "mutual_waiver" | "employer_early_release" | "employee_shortfall"
    >
  >({})

  async function load() {
    setLoading(true)
    try {
      const res = await fetch("/api/resignations", { cache: "no-store" })
      if (!res.ok) return
      const data = await res.json()
      setMissingTable(Boolean(data.missingTable))
      setMyResignations(data.myResignations || [])
      setTeamResignations(data.teamResignations || [])
      setCanReview(Boolean(data.canReview))
      setIsAdmin(Boolean(data.isAdmin))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load()
  }, [])

  const todayIst = getIstDateString()
  const previewLwd = addDays(todayIst, noticePeriodDays)
  const activeMine = myResignations.find((r) => r.status === "pending" || r.status === "approved")

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!reason.trim()) return
    setSubmitting(true)
    try {
      const res = await fetch("/api/resignations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: reason.trim() }),
      })
      const data = await res.json()
      if (!res.ok) {
        toast.error(data.error || "Could not submit resignation.")
        return
      }
      toast.success(
        `Resignation submitted. Your mandatory ${noticePeriodDays}-day notice period ends on ${previewLwd}.`
      )
      setShowForm(false)
      setReason("")
      await load()
    } finally {
      setSubmitting(false)
    }
  }

  async function handleAction(
    id: string,
    action: "approve" | "withdraw" | "complete_offboarding",
    lwd?: string
  ) {
    if (action === "complete_offboarding") {
      const ok = window.confirm(
        "Complete offboarding? This will mark the employee's job assignment as ended and deactivate their portal access."
      )
      if (!ok) return
    }
    setBusyId(id)
    try {
      const res = await fetch("/api/resignations", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id,
          action,
          ...(lwd ? { approved_last_working_day: lwd } : {}),
          ...(noticeModes[id] ? { notice_mode: noticeModes[id] } : {}),
        }),
      })
      const data = await res.json()
      if (!res.ok) {
        toast.error(data.error || "Action failed.")
        return
      }
      toast.success(
        action === "approve"
          ? "Resignation approved & Last Working Day locked ✓"
          : action === "withdraw"
          ? "Resignation withdrawn."
          : "Offboarding completed & account archived."
      )
      await load()
    } finally {
      setBusyId(null)
    }
  }

  if (loading || missingTable) return null

  return (
    <div className="space-y-5">
      {/* Manager / Admin Team Resignations Queue */}
      {canReview && teamResignations.length > 0 && (
        <div className="rounded-2xl border border-red-500/35 bg-red-500/5 p-5 space-y-3">
          <h2 className="text-sm font-extrabold uppercase tracking-wider text-red-400 flex items-center gap-2">
            <ShieldAlert className="h-4 w-4" />
            Team Resignations &amp; Mandatory Notice Period ({teamResignations.length})
          </h2>

          <div className="space-y-3">
            {teamResignations.map((r) => {
              const effectiveLwd = r.approved_last_working_day || r.calculated_last_working_day
              const remaining = daysUntil(effectiveLwd)
              return (
                <div
                  key={r.id}
                  className="rounded-xl border border-border bg-card p-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="space-y-1 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-sm text-foreground">{r.employee_name}</span>
                      <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-400">
                        Mandatory Notice: {r.notice_period_days} Days
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                          r.status === "approved"
                            ? "bg-emerald-500/15 text-emerald-400"
                            : "bg-orange-500/15 text-orange-400"
                        }`}
                      >
                        {r.status === "approved"
                          ? `Approved · ${remaining}d left`
                          : "Pending Manager Approval"}
                      </span>
                    </div>
                    <p className="text-muted-foreground">
                      {r.role_title} · Resigned: <strong>{r.resignation_date}</strong> · Last Working Day:{" "}
                      <strong className="text-foreground">{effectiveLwd}</strong>
                    </p>
                    <p className="text-muted-foreground">Reason: {r.reason}</p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {(r.status === "pending" || (r.status === "approved" && isAdmin)) && (
                      <select
                        value={noticeModes[r.id] || "standard_notice"}
                        onChange={(e) =>
                          setNoticeModes((prev) => ({
                            ...prev,
                            [r.id]: e.target.value as any,
                          }))
                        }
                        title="UP Shops Act §19–20 Notice Adjustment Mode"
                        className="h-8 rounded-lg border border-border bg-background px-2 text-xs"
                      >
                        <option value="standard_notice">Full Notice Served (0 Adj)</option>
                        <option value="mutual_waiver">Mutual Early Waiver (0 Adj)</option>
                        <option value="employer_early_release">Employer Early Release (+Notice Pay)</option>
                        <option value="employee_shortfall">Employee Shortfall (−≤15d Cap)</option>
                      </select>
                    )}
                    {r.status === "pending" && (
                      <>
                        <input
                          type="date"
                          value={lwdOverrides[r.id] ?? r.calculated_last_working_day}
                          onChange={(e) =>
                            setLwdOverrides((prev) => ({ ...prev, [r.id]: e.target.value }))
                          }
                          title="Approved Last Working Day"
                          className="h-8 rounded-lg border border-border bg-background px-2 text-xs"
                        />
                        <button
                          type="button"
                          disabled={busyId === r.id}
                          onClick={() =>
                            handleAction(r.id, "approve", lwdOverrides[r.id] || r.calculated_last_working_day)
                          }
                          className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 px-3 py-1.5 text-xs font-bold text-white cursor-pointer"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Approve &amp; Lock LWD
                        </button>
                      </>
                    )}
                    {r.status === "approved" && isAdmin && (
                      <button
                        type="button"
                        disabled={busyId === r.id}
                        onClick={() => handleAction(r.id, "complete_offboarding")}
                        className="inline-flex items-center gap-1 rounded-lg border border-red-500/40 bg-red-500/10 hover:bg-red-500/20 px-3 py-1.5 text-xs font-bold text-red-400 cursor-pointer"
                      >
                        <UserX className="h-3.5 w-3.5" />
                        Start Offboarding &amp; F&amp;F
                      </button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* Employee Resignation & Automatic Notice Period Card */}
      <div className="rounded-2xl border border-border bg-card p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold flex items-center gap-2">
              <LogOut className="h-4 w-4 text-orange-500" />
              Resignation &amp; Mandatory Notice Period
            </h3>
            <p className="text-xs text-muted-foreground mt-0.5">
              Your assigned role ({roleTitle || "Current Role"}) carries a mandatory{" "}
              <strong className="text-foreground">{noticePeriodDays}-day notice period</strong>.
            </p>
          </div>

          {!activeMine && (
            <button
              type="button"
              onClick={() => setShowForm((s) => !s)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-red-500/35 bg-red-500/10 hover:bg-red-500/20 px-3.5 py-2 text-xs font-bold text-red-400 cursor-pointer shrink-0"
            >
              <LogOut className="h-3.5 w-3.5" />
              {showForm ? "Cancel" : "Submit Resignation"}
            </button>
          )}
        </div>

        {activeMine ? (
          <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-1 text-xs">
              <p className="font-bold text-amber-300 flex items-center gap-1.5">
                <Clock className="h-4 w-4" />
                {activeMine.status === "approved"
                  ? `Notice Period Active — ${daysUntil(
                      activeMine.approved_last_working_day || activeMine.calculated_last_working_day
                    )} days remaining`
                  : "Resignation Submitted — Pending Direct Manager Approval"}
              </p>
              <p className="text-amber-200/90">
                Mandatory Notice Period: <strong>{activeMine.notice_period_days} Days</strong> ·
                Submitted: <strong>{activeMine.resignation_date}</strong> · Last Working Day:{" "}
                <strong>
                  {activeMine.approved_last_working_day || activeMine.calculated_last_working_day}
                </strong>
              </p>
              <p className="text-amber-200/75">Reason: {activeMine.reason}</p>
            </div>
            <button
              type="button"
              disabled={busyId === activeMine.id}
              onClick={() => handleAction(activeMine.id, "withdraw")}
              className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-card px-3 py-1.5 text-xs font-semibold hover:bg-muted shrink-0 cursor-pointer"
            >
              <Undo2 className="h-3.5 w-3.5" />
              Withdraw
            </button>
          </div>
        ) : showForm ? (
          <form onSubmit={handleSubmit} className="space-y-3 pt-2 border-t border-border">
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-200 flex items-center gap-2.5">
              <Calendar className="h-4 w-4 text-amber-400 shrink-0" />
              <span>
                Based on your job&apos;s mandatory <strong>{noticePeriodDays}-day notice period</strong>,
                submitting today ({todayIst}) sets your automatic Last Working Day to{" "}
                <strong>{previewLwd}</strong>.
              </span>
            </div>
            <textarea
              rows={3}
              required
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="State your reason for resignation & handover notes..."
              className="w-full rounded-xl border border-border bg-background p-3 text-sm focus:border-orange-500 focus:outline-none"
            />
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={submitting}
                className="rounded-xl bg-red-600 hover:bg-red-700 px-5 py-2 text-xs font-bold text-white cursor-pointer disabled:opacity-60"
              >
                {submitting ? "Submitting..." : "Confirm & Submit Resignation"}
              </button>
            </div>
          </form>
        ) : null}
      </div>
    </div>
  )
}
