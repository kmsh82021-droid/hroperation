"use client"

import { useCallback, useEffect, useState } from "react"
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Clock,
  FileWarning,
  ShieldAlert,
  XCircle,
} from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { useAuth } from "@/lib/providers"

interface RegularizationItem {
  id: string
  user_id: string
  employee_name: string
  employee_email: string
  manager_id: string | null
  target_date: string
  month_key: string
  type: "full_day" | "half_day"
  reason: string
  status: "pending" | "approved" | "rejected" | "flagged_misuse"
  reviewer_name?: string | null
  reviewer_note?: string | null
  misconduct_case_id?: string | null
  created_at: string
}

function statusPill(status: RegularizationItem["status"]) {
  switch (status) {
    case "approved":
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-xs font-semibold text-emerald-500">
          <CheckCircle2 className="h-3 w-3" /> Approved
        </span>
      )
    case "rejected":
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-zinc-500/15 px-2.5 py-0.5 text-xs font-semibold text-zinc-400">
          <XCircle className="h-3 w-3" /> Rejected
        </span>
      )
    case "flagged_misuse":
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-red-500/15 px-2.5 py-0.5 text-xs font-semibold text-red-500">
          <ShieldAlert className="h-3 w-3" /> Flagged Misuse (Misconduct)
        </span>
      )
    default:
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-0.5 text-xs font-semibold text-amber-500">
          <Clock className="h-3 w-3" /> Pending Manager
        </span>
      )
  }
}

export default function RegularizationPage() {
  const { user } = useAuth()
  const [loading, setLoading] = useState(true)
  const [requests, setRequests] = useState<RegularizationItem[]>([])
  const [quota, setQuota] = useState(2)
  const [usedThisMonth, setUsedThisMonth] = useState(0)
  const [remainingThisMonth, setRemainingThisMonth] = useState(2)
  const [canReviewAll, setCanReviewAll] = useState(false)
  const [canSelfRegularize, setCanSelfRegularize] = useState(false)
  const [isQuotaExempt, setIsQuotaExempt] = useState(false)

  // Employee submission form
  const [targetDate, setTargetDate] = useState(() => new Date().toISOString().slice(0, 10))
  const [type, setType] = useState<"full_day" | "half_day">("full_day")
  const [reason, setReason] = useState("")
  const [submitting, setSubmitting] = useState(false)

  // Manager review state
  const [busyId, setBusyId] = useState<string | null>(null)
  const [misuseId, setMisuseId] = useState<string | null>(null)
  const [misuseNote, setMisuseNote] = useState("")

  const loadData = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch("/api/regularizations", { cache: "no-store" })
      const data = await res.json().catch(() => ({}))
      if (res.ok) {
        setRequests(data.requests || [])
        setQuota(Number(data.quota ?? 2))
        setUsedThisMonth(Number(data.usedThisMonth ?? 0))
        setRemainingThisMonth(Number(data.remainingThisMonth ?? 0))
        setCanReviewAll(Boolean(data.canReviewAll))
        setCanSelfRegularize(Boolean(data.canSelfRegularize))
        setIsQuotaExempt(Boolean(data.isQuotaExempt))
      } else {
        toast.error(data.error || "Could not load regularization requests.")
      }
    } catch {
      toast.error("Network error while loading regularizations.")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadData()
  }, [loadData])

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!isQuotaExempt && remainingThisMonth <= 0) {
      toast.error(`Monthly regularization limit reached (${usedThisMonth}/${quota}).`)
      return
    }
    if (reason.trim().length < 10) {
      toast.error("Please enter a clear reason (at least 10 characters).")
      return
    }
    setSubmitting(true)
    try {
      const res = await fetch("/api/regularizations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          target_date: targetDate,
          type,
          reason: reason.trim(),
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast.error(data.error || "Failed to submit regularization request.")
        return
      }
      toast.success(
        data.autoApproved
          ? "Attendance self-regularized & credited immediately ✓"
          : "Attendance regularization request submitted to your Direct Manager."
      )
      setReason("")
      await loadData()
    } finally {
      setSubmitting(false)
    }
  }

  async function handleReview(
    id: string,
    action: "approve" | "reject" | "flag_misuse",
    note?: string
  ) {
    setBusyId(id)
    try {
      const res = await fetch("/api/regularizations", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, action, note }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast.error(data.error || "Action failed.")
        return
      }
      toast.success(
        action === "approve"
          ? "Regularization approved & attendance credited."
          : action === "flag_misuse"
            ? `Flagged as Misuse — Misconduct Ref ${data.misconductCaseId || ""} emailed.`
            : "Regularization request rejected."
      )
      setMisuseId(null)
      setMisuseNote("")
      await loadData()
    } finally {
      setBusyId(null)
    }
  }

  const myRequests = requests.filter((r) => r.user_id === user?.id)
  const teamRequests = requests.filter((r) => r.user_id !== user?.id)

  return (
    <div className="mx-auto max-w-4xl space-y-6 p-4 sm:p-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Attendance Regularization</h1>
          <p className="text-sm text-muted-foreground">
            Request regularization for a missed full day or half day (subject to Direct Manager approval).
          </p>
        </div>
        <div className="rounded-xl border border-border bg-card px-4 py-2 text-xs">
          {isQuotaExempt ? (
            <>
              <span className="text-muted-foreground">Leadership Mode: </span>
              <strong className="text-emerald-500">Self-Regularization Enabled (Unlimited)</strong>
            </>
          ) : (
            <>
              <span className="text-muted-foreground">Monthly Quota: </span>
              <strong className="text-foreground">
                {usedThisMonth} / {quota} used
              </strong>
              <span className="ml-2 text-emerald-500 font-semibold">
                ({remainingThisMonth} left)
              </span>
              {canSelfRegularize && (
                <span className="ml-2 text-sky-400 font-semibold">· Auto-Approved</span>
              )}
            </>
          )}
        </div>
      </div>

      {/* Compliance Warning Banner */}
      <div className="flex items-start gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3.5 text-xs text-amber-200">
        <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400 mt-0.5" />
        <p>
          <strong>Policy Notice:</strong> Regularizations are strictly for genuine missed punches
          (up to <strong>{quota} per month</strong>). Using regularizations in place of leave is
          recorded as <strong>formal misconduct</strong>, may be reported to National Employment
          Verification Registries, and is grounds for termination.
        </p>
      </div>

      {/* Apply Form */}
      <form
        onSubmit={handleSubmit}
        className="rounded-2xl border border-border bg-card p-5 space-y-4"
      >
        <h2 className="text-sm font-bold flex items-center gap-2">
          <Calendar className="h-4 w-4 text-orange-500" />
          Apply for Attendance Regularization
        </h2>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="reg-date">Missed Date</Label>
            <Input
              id="reg-date"
              type="date"
              required
              value={targetDate}
              max={new Date().toISOString().slice(0, 10)}
              onChange={(e) => setTargetDate(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="reg-type">Regularization Type</Label>
            <select
              id="reg-type"
              value={type}
              onChange={(e) => setType(e.target.value as "full_day" | "half_day")}
              className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
            >
              <option value="full_day">Full Day (9 hrs)</option>
              <option value="half_day">Half Day (4.5 hrs)</option>
            </select>
          </div>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="reg-reason">Reason (min 10 characters)</Label>
          <Textarea
            id="reg-reason"
            rows={2}
            required
            placeholder="Explain why you missed clocking in/out (e.g. client site visit, network outage)..."
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </div>
        <Button type="submit" disabled={submitting || (!isQuotaExempt && remainingThisMonth <= 0)}>
          {submitting
            ? "Submitting..."
            : !isQuotaExempt && remainingThisMonth <= 0
              ? `Monthly Limit Reached (${usedThisMonth}/${quota})`
              : canSelfRegularize
                ? "Regularize My Attendance (Auto-Approved)"
                : "Submit Regularization Request"}
        </Button>
      </form>

      {/* Requests Tabs */}
      <Tabs defaultValue={teamRequests.length > 0 || canReviewAll ? "team" : "mine"}>
        <TabsList>
          <TabsTrigger value="mine">My Requests ({myRequests.length})</TabsTrigger>
          {(teamRequests.length > 0 || canReviewAll) && (
            <TabsTrigger value="team">
              Team Approvals ({teamRequests.filter((r) => r.status === "pending").length} pending)
            </TabsTrigger>
          )}
        </TabsList>

        <TabsContent value="mine" className="space-y-3 mt-4">
          {loading ? (
            <p className="text-sm text-muted-foreground">Loading...</p>
          ) : myRequests.length === 0 ? (
            <p className="text-sm text-muted-foreground rounded-xl border border-border p-6 text-center">
              No regularization requests submitted yet.
            </p>
          ) : (
            myRequests.map((r) => (
              <div
                key={r.id}
                className="rounded-xl border border-border bg-card p-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-semibold text-sm">{r.target_date}</span>
                    <span className="text-xs rounded bg-muted px-2 py-0.5 uppercase">
                      {r.type === "half_day" ? "Half Day" : "Full Day"}
                    </span>
                    {statusPill(r.status)}
                  </div>
                  <p className="text-xs text-muted-foreground">{r.reason}</p>
                  {r.reviewer_note && (
                    <p className="text-xs text-amber-400">
                      Reviewer Note ({r.reviewer_name}): {r.reviewer_note}
                    </p>
                  )}
                </div>
                {canSelfRegularize && r.status === "pending" && (
                  <div className="flex items-center gap-2 shrink-0">
                    <Button
                      size="sm"
                      disabled={busyId === r.id}
                      onClick={() => handleReview(r.id, "approve")}
                      className="bg-emerald-600 hover:bg-emerald-700 text-white"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5 mr-1" />
                      Approve Now (Self-Regularize)
                    </Button>
                  </div>
                )}
              </div>
            ))
          )}
        </TabsContent>

        {(teamRequests.length > 0 || canReviewAll) && (
          <TabsContent value="team" className="space-y-3 mt-4">
            {teamRequests.length === 0 ? (
              <p className="text-sm text-muted-foreground rounded-xl border border-border p-6 text-center">
                No team regularization requests to review.
              </p>
            ) : (
              teamRequests.map((r) => (
                <div key={r.id} className="rounded-xl border border-border bg-card p-4 space-y-3">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-bold text-sm">{r.employee_name}</span>
                        <span className="text-xs text-muted-foreground">{r.target_date}</span>
                        <span className="text-xs rounded bg-muted px-2 py-0.5 uppercase">
                          {r.type === "half_day" ? "Half Day" : "Full Day"}
                        </span>
                        {statusPill(r.status)}
                      </div>
                      <p className="text-xs text-muted-foreground">{r.reason}</p>
                    </div>

                    {r.status === "pending" && (
                      <div className="flex items-center gap-2 flex-wrap">
                        <Button
                          size="sm"
                          disabled={busyId === r.id}
                          onClick={() => handleReview(r.id, "approve")}
                          className="bg-emerald-600 hover:bg-emerald-700 text-white"
                        >
                          Approve
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busyId === r.id}
                          onClick={() => handleReview(r.id, "reject")}
                        >
                          Reject
                        </Button>
                        <Button
                          size="sm"
                          variant="destructive"
                          disabled={busyId === r.id}
                          onClick={() => setMisuseId(misuseId === r.id ? null : r.id)}
                          className="gap-1"
                        >
                          <FileWarning className="h-3.5 w-3.5" />
                          Flag Misuse
                        </Button>
                      </div>
                    )}
                  </div>

                  {misuseId === r.id && (
                    <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 space-y-2">
                      <p className="text-xs font-semibold text-red-400">
                        Flag as Misuse (Records Formal Misconduct &amp; Emails Warning)
                      </p>
                      <Textarea
                        rows={2}
                        placeholder="Enter justification (min 10 chars) explaining why this is leave misuse..."
                        value={misuseNote}
                        onChange={(e) => setMisuseNote(e.target.value)}
                      />
                      <div className="flex gap-2">
                        <Button
                          size="sm"
                          variant="destructive"
                          disabled={busyId === r.id || misuseNote.trim().length < 10}
                          onClick={() => handleReview(r.id, "flag_misuse", misuseNote.trim())}
                        >
                          Confirm Misconduct Flag
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setMisuseId(null)}>
                          Cancel
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              ))
            )}
          </TabsContent>
        )}
      </Tabs>
    </div>
  )
}
