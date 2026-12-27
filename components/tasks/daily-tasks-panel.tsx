"use client"

import { useCallback, useEffect, useState } from "react"
import { toast } from "sonner"
import { formatNextWorkDayLabel } from "@/lib/efficiency-engine"
import {
  CalendarCheck2,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  ListTodo,
  Loader2,
  Lock,
  Plus,
  RotateCcw,
  Trash2,
  Unlock,
  X,
  XCircle,
  AlertTriangle,
} from "lucide-react"

interface DailySubTask {
  id: string
  task_id: string
  user_id: string
  user_name?: string
  employee_name?: string
  employee_email?: string
  title: string
  target_date: string
  plan_approval_status: "pending" | "approved" | "rejected"
  rejection_reason: string | null
  completion_verified: boolean | null
  reviewed_by_name?: string | null
  created_at: string
}

export function DailyTasksPanel({ refreshSignal }: { refreshSignal?: number }) {
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [todayDate, setTodayDate] = useState("")
  const [tomorrowWorkDate, setTomorrowWorkDate] = useState("")
  const [isSubjectToDailyRules, setIsSubjectToDailyRules] = useState(false)
  const [hasManager, setHasManager] = useState(false)
  const [mySubtasks, setMySubtasks] = useState<DailySubTask[]>([])
  const [teamDailyTasks, setTeamDailyTasks] = useState<DailySubTask[]>([])

  const [todayInput, setTodayInput] = useState("")
  const [tomorrowInput, setTomorrowInput] = useState("")
  const [busyId, setBusyId] = useState<string | null>(null)

  // Redefining a rejected task (employee)
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null)
  const [editingTitle, setEditingTitle] = useState("")

  // Rejecting a reportee's planned task with mandatory reason (manager)
  const [rejectingTaskId, setRejectingTaskId] = useState<string | null>(null)
  const [rejectionReason, setRejectionReason] = useState("")
  const [showReviewedHistory, setShowReviewedHistory] = useState(false)

  const loadDailyData = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch("/api/subtasks", { cache: "no-store" })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(data.error || "Failed to load daily tasks.")
        return
      }
      setTodayDate(data.todayDate || "")
      setTomorrowWorkDate(data.tomorrowWorkDate || "")
      setIsSubjectToDailyRules(Boolean(data.isSubjectToDailyRules))
      setHasManager(Boolean(data.hasManager))
      setMySubtasks(data.subtasks || [])
      setTeamDailyTasks(data.teamDailyTasks || [])
    } catch {
      setError("Network error while loading daily tasks.")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    loadDailyData()
  }, [loadDailyData, refreshSignal])

  async function handleAddDailyTask(targetDate: string, rawTitle: string, clearFn: () => void) {
    const clean = rawTitle.trim()
    if (!clean || busyId) return
    setBusyId(`add-${targetDate}`)
    setError(null)
    try {
      const res = await fetch("/api/subtasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          task_id: "daily_plan",
          title: clean,
          target_date: targetDate,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(data.error || "Could not add daily task.")
        return
      }
      clearFn()
      await loadDailyData()
    } finally {
      setBusyId(null)
    }
  }

  async function handleRedefineRejectedTask(id: string) {
    const clean = editingTitle.trim()
    if (!clean || busyId) return
    setBusyId(id)
    setError(null)
    try {
      const res = await fetch("/api/subtasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, title: clean }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(data.error || "Could not resubmit daily task.")
        return
      }
      setEditingTaskId(null)
      setEditingTitle("")
      await loadDailyData()
    } finally {
      setBusyId(null)
    }
  }

  async function handleDeleteDailyTask(id: string) {
    if (busyId) return
    setBusyId(id)
    try {
      await fetch(`/api/subtasks?id=${encodeURIComponent(id)}`, { method: "DELETE" })
      await loadDailyData()
    } finally {
      setBusyId(null)
    }
  }

  async function handleManagerPlanDecision(
    id: string,
    decision: "approved" | "rejected",
    reason?: string
  ) {
    if (decision === "rejected" && !String(reason || "").trim()) {
      setError("Please enter a reason explaining why the daily task is rejected.")
      return
    }
    setBusyId(id)
    setError(null)
    try {
      const res = await fetch("/api/subtasks", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id,
          action: "review_plan",
          decision,
          rejection_reason: decision === "rejected" ? String(reason || "").trim() : undefined,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(data.error || "Could not update daily task approval.")
        return
      }
      setRejectingTaskId(null)
      setRejectionReason("")
      await loadDailyData()
    } finally {
      setBusyId(null)
    }
  }

  async function handleManagerCompletionVerify(task: DailySubTask, completed: boolean) {
    if (busyId === task.id) return
    setBusyId(task.id)
    setError(null)
    try {
      const res = await fetch("/api/subtasks", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: task.id,
          action: "verify_completion",
          completed,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        const msg = data.error || "Could not verify task completion."
        setError(msg)
        toast.error(msg)
        return
      }
      setTeamDailyTasks((prev) =>
        prev.map((item) =>
          item.id === task.id ? { ...item, completion_verified: completed } : item
        )
      )
      toast.success(
        completed
          ? `Marked "${task.title}" as Completed (True) ✓`
          : `Marked "${task.title}" as Not Completed (False) ✗`
      )
      await loadDailyData()
    } catch {
      const msg = "Network error while verifying task completion."
      setError(msg)
      toast.error(msg)
    } finally {
      setBusyId(null)
    }
  }

  if (loading && mySubtasks.length === 0 && teamDailyTasks.length === 0) {
    return null
  }

  if (!isSubjectToDailyRules && teamDailyTasks.length === 0) {
    return null
  }

  const todayTasks = mySubtasks.filter((t) => t.target_date === todayDate)
  const tomorrowTasks = mySubtasks.filter((t) => t.target_date === tomorrowWorkDate)
  const nextWorkDay = formatNextWorkDayLabel(tomorrowWorkDate, todayDate)

  const hasRejectedTomorrow = tomorrowTasks.some((t) => t.plan_approval_status === "rejected")
  const hasPendingTomorrow = tomorrowTasks.some((t) => t.plan_approval_status === "pending")
  const approvedTomorrowCount = tomorrowTasks.filter((t) => t.plan_approval_status === "approved").length
  const clockOutReady =
    !hasManager ||
    (approvedTomorrowCount >= 1 && tomorrowTasks.length <= 5 && !hasRejectedTomorrow && !hasPendingTomorrow)

  const isTaskPendingManagerAction = (t: DailySubTask) =>
    t.plan_approval_status === "pending" ||
    (t.target_date <= todayDate &&
      t.plan_approval_status === "approved" &&
      t.completion_verified === null)

  const pendingManagerTasks = teamDailyTasks.filter(isTaskPendingManagerAction)
  const reviewedManagerTasks = teamDailyTasks.filter((t) => !isTaskPendingManagerAction(t))
  const pendingManagerActionCount = pendingManagerTasks.length

  const renderManagerTaskRow = (t: DailySubTask) => {
    const isTomorrowPlan = t.target_date > todayDate
    const isRejecting = rejectingTaskId === t.id
    const isBusy = busyId === t.id
    return (
      <div
        key={t.id}
        className="rounded-xl border border-border bg-card p-3.5 flex flex-col gap-3"
      >
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full bg-orange-500/15 px-2.5 py-0.5 text-[11px] font-bold text-orange-500">
                {t.employee_name || "Employee"}
              </span>
              <span
                className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                  isTomorrowPlan
                    ? "bg-violet-500/15 text-violet-400"
                    : "bg-blue-500/15 text-blue-400"
                }`}
              >
                {isTomorrowPlan
                  ? `${formatNextWorkDayLabel(t.target_date, todayDate).shortBadge} (${t.target_date})`
                  : `Work Date: ${t.target_date}`}
              </span>
              {t.plan_approval_status === "approved" && (
                <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-500">
                  Plan Approved ✓
                </span>
              )}
              {t.plan_approval_status === "rejected" && (
                <span className="rounded-full bg-red-500/15 px-2 py-0.5 text-[10px] font-bold text-red-500">
                  Plan Rejected
                </span>
              )}
              {t.completion_verified === true && (
                <span className="rounded-full bg-emerald-600/20 border border-emerald-500/40 px-2 py-0.5 text-[10px] font-bold text-emerald-400">
                  Verified: Completed (True) ✓
                </span>
              )}
              {t.completion_verified === false && (
                <span className="rounded-full bg-red-600/20 border border-red-500/40 px-2 py-0.5 text-[10px] font-bold text-red-400">
                  Verified: Not Completed (False) ✗
                </span>
              )}
            </div>
            <p className="text-sm font-semibold text-foreground">{t.title}</p>
            {t.rejection_reason && (
              <p className="text-xs text-red-400">
                Rejection reason: {t.rejection_reason}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Plan Approval Controls */}
            {t.plan_approval_status === "pending" && (
              <>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => handleManagerPlanDecision(t.id, "approved")}
                  className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-500 cursor-pointer disabled:opacity-50"
                >
                  <Check className="h-3.5 w-3.5" />
                  Approve Plan
                </button>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => {
                    setRejectingTaskId(isRejecting ? null : t.id)
                    setRejectionReason("")
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-1.5 text-xs font-bold text-red-500 hover:bg-red-500/20 cursor-pointer disabled:opacity-50"
                >
                  <X className="h-3.5 w-3.5" />
                  Reject & Ask Redefine
                </button>
              </>
            )}

            {/* End-of-Day True / False Completion Controls */}
            {t.target_date <= todayDate && t.plan_approval_status === "approved" && (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  aria-pressed={t.completion_verified === true}
                  disabled={isBusy || t.completion_verified === true}
                  onClick={() => handleManagerCompletionVerify(t, true)}
                  className={`inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-bold transition-colors ${
                    t.completion_verified === true
                      ? "bg-emerald-600 text-white cursor-default ring-2 ring-emerald-400/50"
                      : "border border-emerald-500/40 bg-emerald-500/10 text-emerald-500 hover:bg-emerald-500/20 cursor-pointer disabled:opacity-50"
                  }`}
                >
                  {isBusy ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <CheckCircle2 className="h-3.5 w-3.5" />
                  )}
                  {t.completion_verified === true ? "Completed (True) ✓" : "Completed (True)"}
                </button>
                <button
                  type="button"
                  aria-pressed={t.completion_verified === false}
                  disabled={isBusy || t.completion_verified === false}
                  onClick={() => handleManagerCompletionVerify(t, false)}
                  className={`inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-bold transition-colors ${
                    t.completion_verified === false
                      ? "bg-red-600 text-white cursor-default ring-2 ring-red-400/50"
                      : "border border-red-500/40 bg-red-500/10 text-red-500 hover:bg-red-500/20 cursor-pointer disabled:opacity-50"
                  }`}
                >
                  {isBusy ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <XCircle className="h-3.5 w-3.5" />
                  )}
                  {t.completion_verified === false ? "Not Completed (False) ✗" : "Not Completed (False)"}
                </button>
              </div>
            )}
          </div>
        </div>

        {isRejecting && (
          <div className="flex flex-col sm:flex-row gap-2 pt-2 border-t border-border">
            <input
              type="text"
              value={rejectionReason}
              onChange={(e) => setRejectionReason(e.target.value)}
              placeholder="Why is this task rejected? (Employee must redefine & resubmit)"
              className="flex-1 rounded-lg border border-border bg-background px-3 py-1.5 text-xs"
            />
            <button
              type="button"
              disabled={isBusy}
              onClick={() =>
                handleManagerPlanDecision(t.id, "rejected", rejectionReason)
              }
              className="rounded-lg bg-red-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-red-500 cursor-pointer"
            >
              Confirm Rejection
            </button>
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="space-y-5">
      {error && (
        <div className="flex items-center gap-2 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-xs font-medium text-red-500">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* MANAGER SECTION: Direct Reportees' Daily Plan Approvals & EOD True/False Verification */}
      {teamDailyTasks.length > 0 && (
        <div className="rounded-2xl border border-indigo-500/35 bg-indigo-500/5 p-5 space-y-4">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-sm font-extrabold uppercase tracking-wider text-indigo-400 flex items-center gap-2">
                <CalendarCheck2 className="h-4 w-4" />
                Manager Daily Task Approvals & EOD Verification ({pendingManagerTasks.length} Pending)
              </h2>
              <p className="text-xs text-muted-foreground mt-0.5">
                Approve or reject your reportees&apos; next working day plans (mandatory for their clock-out) and mark today&apos;s work{" "}
                <strong>Completed (True / False)</strong> before your next clock-in.
              </p>
            </div>
            {pendingManagerActionCount > 0 ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/15 px-3 py-1 text-xs font-bold text-amber-500 w-fit">
                <Clock className="h-3.5 w-3.5" />
                {pendingManagerActionCount} Pending Manager Action
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-3 py-1 text-xs font-bold text-emerald-500 w-fit">
                <CheckCircle2 className="h-3.5 w-3.5" />
                All Team Daily Tasks Reviewed
              </span>
            )}
          </div>

          {pendingManagerTasks.length > 0 && (
            <div className="space-y-2.5">
              {pendingManagerTasks.map(renderManagerTaskRow)}
            </div>
          )}

          {reviewedManagerTasks.length > 0 && (
            <div className="pt-1">
              <button
                type="button"
                onClick={() => setShowReviewedHistory((v) => !v)}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-muted-foreground hover:text-foreground cursor-pointer"
              >
                {showReviewedHistory ? (
                  <ChevronDown className="h-3.5 w-3.5" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5" />
                )}
                Reviewed Daily Tasks — Last 7 Days ({reviewedManagerTasks.length})
              </button>
              {showReviewedHistory && (
                <div className="mt-2.5 space-y-2.5">
                  {reviewedManagerTasks.map(renderManagerTaskRow)}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* EMPLOYEE SECTION (IC / L1 / L2 only): Today's Work Subtasks + Tomorrow's Mandatory Daily Plan */}
      {isSubjectToDailyRules && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          {/* Today's Self-Declared Work Log */}
          <div className="rounded-2xl border border-border bg-card p-5 space-y-3.5">
            <div>
              <h2 className="text-sm font-extrabold flex items-center gap-2">
                <ListTodo className="h-4 w-4 text-blue-500" />
                Today&apos;s Daily Work Subtasks ({todayDate})
              </h2>
              <p className="text-xs text-muted-foreground mt-0.5">
                Log what you worked on today. At end of day, your Manager verifies each item{" "}
                <strong>True / False</strong> (counts toward your attended-day efficiency).
              </p>
            </div>

            <div className="flex gap-2">
              <input
                type="text"
                value={todayInput}
                onChange={(e) => setTodayInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault()
                    handleAddDailyTask(todayDate, todayInput, () => setTodayInput(""))
                  }
                }}
                placeholder="Add today's work item..."
                className="flex-1 rounded-xl border border-border bg-background px-3 py-2 text-xs"
              />
              <button
                type="button"
                disabled={!todayInput.trim() || busyId === `add-${todayDate}`}
                onClick={() =>
                  handleAddDailyTask(todayDate, todayInput, () => setTodayInput(""))
                }
                className="inline-flex items-center gap-1 rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-blue-500 cursor-pointer disabled:opacity-50"
              >
                <Plus className="h-3.5 w-3.5" />
                Add
              </button>
            </div>

            <div className="space-y-2">
              {todayTasks.length === 0 ? (
                <p className="text-xs text-muted-foreground italic py-2">
                  No daily work items logged for today yet.
                </p>
              ) : (
                todayTasks.map((t) => (
                  <div
                    key={t.id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-border bg-muted/20 px-3 py-2.5 text-xs"
                  >
                    <span className="font-medium text-foreground">{t.title}</span>
                    <div className="flex items-center gap-2 shrink-0">
                      {t.completion_verified === true ? (
                        <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-500">
                          Verified Completed ✓
                        </span>
                      ) : t.completion_verified === false ? (
                        <span className="rounded-full bg-red-500/15 px-2 py-0.5 text-[10px] font-bold text-red-500">
                          Marked Incomplete ✗
                        </span>
                      ) : (
                        <span className="rounded-full bg-slate-500/15 px-2 py-0.5 text-[10px] font-semibold text-muted-foreground">
                          Awaiting EOD Check
                        </span>
                      )}
                      {t.completion_verified === null && (
                        <button
                          type="button"
                          onClick={() => handleDeleteDailyTask(t.id)}
                          className="text-muted-foreground hover:text-red-500 cursor-pointer"
                          title="Remove"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Tomorrow's Planned Daily Tasks (Mandatory Before Clock-Out) */}
          <div className="rounded-2xl border border-violet-500/35 bg-violet-500/5 p-5 space-y-3.5">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="text-sm font-extrabold flex items-center gap-2 text-violet-400">
                  <CalendarCheck2 className="h-4 w-4" />
                  {nextWorkDay.heading} ({tomorrowWorkDate})
                </h2>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {nextWorkDay.isWeekendSkip
                    ? `Sunday is a weekly off. Mandatory before Clock-Out: submit your ${nextWorkDay.weekdayName} tasks (1–5) and get Manager approval.`
                    : "Mandatory before Clock-Out: submit your next working day's tasks (1–5) and get Manager approval."}
                </p>
              </div>
              {clockOutReady ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-1 text-[11px] font-bold text-emerald-500 shrink-0">
                  <Unlock className="h-3 w-3" />
                  Clock-Out Unlocked
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-1 text-[11px] font-bold text-amber-500 shrink-0">
                  <Lock className="h-3 w-3" />
                  Clock-Out Gated
                </span>
              )}
            </div>

            <div className="flex gap-2">
              <input
                type="text"
                value={tomorrowInput}
                onChange={(e) => setTomorrowInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault()
                    handleAddDailyTask(tomorrowWorkDate, tomorrowInput, () =>
                      setTomorrowInput("")
                    )
                  }
                }}
                placeholder={
                  nextWorkDay.isWeekendSkip
                    ? `Plan task for ${nextWorkDay.weekdayName} (${tomorrowWorkDate})...`
                    : `Plan task for ${tomorrowWorkDate}...`
                }
                className="flex-1 rounded-xl border border-border bg-card px-3 py-2 text-xs"
              />
              <button
                type="button"
                disabled={!tomorrowInput.trim() || busyId === `add-${tomorrowWorkDate}`}
                onClick={() =>
                  handleAddDailyTask(tomorrowWorkDate, tomorrowInput, () =>
                    setTomorrowInput("")
                  )
                }
                className="inline-flex items-center gap-1 rounded-xl bg-violet-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-violet-500 cursor-pointer disabled:opacity-50"
              >
                <Plus className="h-3.5 w-3.5" />
                Submit Plan
              </button>
            </div>

            <div className="space-y-2">
              {tomorrowTasks.length === 0 ? (
                <p className="text-xs text-muted-foreground italic py-2">
                  No tasks submitted for{" "}
                  {nextWorkDay.isWeekendSkip
                    ? `${nextWorkDay.weekdayName} (${tomorrowWorkDate})`
                    : tomorrowWorkDate}{" "}
                  yet. Submit at least 1 task for Manager approval before clocking out.
                </p>
              ) : (
                tomorrowTasks.map((t) => {
                  const isEditing = editingTaskId === t.id
                  return (
                    <div
                      key={t.id}
                      className={`rounded-xl border p-3 text-xs space-y-2 ${
                        t.plan_approval_status === "rejected"
                          ? "border-red-500/40 bg-red-500/10"
                          : "border-border bg-card"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-foreground">{t.title}</span>
                        <div className="flex items-center gap-2 shrink-0">
                          {t.plan_approval_status === "approved" && (
                            <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-500">
                              Approved ✓
                            </span>
                          )}
                          {t.plan_approval_status === "pending" && (
                            <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-500">
                              Awaiting Manager
                            </span>
                          )}
                          {t.plan_approval_status === "rejected" && (
                            <span className="rounded-full bg-red-500/15 px-2 py-0.5 text-[10px] font-bold text-red-500">
                              Rejected
                            </span>
                          )}
                          {t.plan_approval_status !== "approved" && (
                            <button
                              type="button"
                              onClick={() => handleDeleteDailyTask(t.id)}
                              className="text-muted-foreground hover:text-red-500 cursor-pointer"
                              title="Delete"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      {t.plan_approval_status === "rejected" && (
                        <div className="space-y-2 pt-1 border-t border-red-500/20">
                          <p className="text-[11px] text-red-400">
                            <strong>Manager Reason:</strong>{" "}
                            {t.rejection_reason || "Please redefine and resubmit this task."}
                          </p>
                          {isEditing ? (
                            <div className="flex gap-2">
                              <input
                                type="text"
                                value={editingTitle}
                                onChange={(e) => setEditingTitle(e.target.value)}
                                className="flex-1 rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs"
                              />
                              <button
                                type="button"
                                disabled={busyId === t.id}
                                onClick={() => handleRedefineRejectedTask(t.id)}
                                className="rounded-lg bg-violet-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-violet-500 cursor-pointer"
                              >
                                Resubmit
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingTaskId(t.id)
                                setEditingTitle(t.title)
                              }}
                              className="inline-flex items-center gap-1 rounded-lg bg-red-500/20 px-2.5 py-1 text-[11px] font-bold text-red-400 hover:bg-red-500/30 cursor-pointer"
                            >
                              <RotateCcw className="h-3 w-3" />
                              Redefine & Resubmit
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  )
                })
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
