"use client"

import { useEffect, useMemo, useState } from "react"
import {
  CheckSquare,
  Plus,
  RefreshCw,
  CheckCircle2,
  Clock,
  Send,
  RotateCcw,
  Trash2,
  ExternalLink,
  AlertCircle,
  Play,
  Calendar,
  ChevronDown,
  ChevronRight,
  ListTodo,
  Sparkles,
  Check,
} from "lucide-react"
import { DailyTasksPanel } from "@/components/tasks/daily-tasks-panel"

interface SubTaskItem {
  id: string
  task_id: string
  title: string
  created_at: string
  expires_at: string
}

interface TaskItem {
  id: string
  title: string
  description: string | null
  assigned_to: string
  assigned_to_name: string
  assigned_to_email: string
  assigned_by: string
  assigned_by_name: string
  period_type: "daily" | "weekly" | "custom"
  priority: "low" | "medium" | "high" | "urgent"
  weight?: number
  start_date: string
  due_date: string
  status: "assigned" | "in_progress" | "submitted" | "completed"
  submission_note: string | null
  proof_url: string | null
  review_note: string | null
  created_at: string
  can_approve?: boolean
}

interface EmployeeOption {
  id: string
  name: string
  email: string
}

const PRIORITY_STYLES: Record<string, string> = {
  low: "bg-slate-500/15 text-slate-400",
  medium: "bg-blue-500/15 text-blue-500",
  high: "bg-orange-500/15 text-orange-500",
  urgent: "bg-red-500/15 text-red-500",
}

const STATUS_STYLES: Record<string, { label: string; cls: string }> = {
  assigned: { label: "Assigned", cls: "bg-slate-500/15 text-slate-400" },
  in_progress: { label: "In Progress", cls: "bg-blue-500/15 text-blue-500" },
  submitted: { label: "Awaiting Admin Approval", cls: "bg-amber-500/15 text-amber-500" },
  completed: { label: "Approved ✓", cls: "bg-emerald-500/15 text-emerald-500" },
}

export default function TasksPage() {
  const today = new Date().toISOString().split("T")[0]
  const [tasks, setTasks] = useState<TaskItem[]>([])
  const [employees, setEmployees] = useState<EmployeeOption[]>([])
  const [canManage, setCanManage] = useState(false)
  const [currentUserId, setCurrentUserId] = useState("")
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [filterStatus, setFilterStatus] = useState("ALL")
  const [filterAssignee, setFilterAssignee] = useState("ALL")

  // Create task form (Admin/Manager)
  const [title, setTitle] = useState("")
  const [description, setDescription] = useState("")
  const [assignedTo, setAssignedTo] = useState("")
  const [periodType, setPeriodType] = useState<"daily" | "weekly" | "custom">("daily")
  const [priority, setPriority] = useState<"low" | "medium" | "high" | "urgent">("medium")
  const [weight, setWeight] = useState<number>(5)
  const [startDate, setStartDate] = useState(today)
  const [dueDate, setDueDate] = useState(today)
  const [creating, setCreating] = useState(false)

  // Employee submit proof inline state
  const [submittingTaskId, setSubmittingTaskId] = useState<string | null>(null)
  const [proofUrl, setProofUrl] = useState("")
  const [submissionNote, setSubmissionNote] = useState("")

  // Self-assigned Sub-Tasks state (24h auto-expiry on load + animated complete & delete)
  const [subtasksByTask, setSubtasksByTask] = useState<Record<string, SubTaskItem[]>>({})
  const [expandedTaskId, setExpandedTaskId] = useState<string | null>(null)
  const [addingSubtaskFor, setAddingSubtaskFor] = useState<string | null>(null)
  const [subtaskInput, setSubtaskInput] = useState("")
  const [savingSubtask, setSavingSubtask] = useState(false)
  const [completingSubtaskIds, setCompletingSubtaskIds] = useState<Record<string, boolean>>({})
  const [dailyRefreshSignal, setDailyRefreshSignal] = useState(0)

  async function loadTasks() {
    setDailyRefreshSignal((n) => n + 1)
    setLoading(true)
    setError(null)
    try {
      const [tasksRes, subRes] = await Promise.all([
        fetch("/api/tasks", { cache: "no-store" }),
        fetch("/api/subtasks", { cache: "no-store" }).catch(() => null),
      ])
      const data = await tasksRes.json()
      if (!tasksRes.ok) {
        setError(data.error || "Could not load tasks.")
      } else {
        setTasks(data.tasks || [])
        setEmployees(data.employees || [])
        setCanManage(Boolean(data.canManage))
        setCurrentUserId(data.currentUserId || "")
        if (!assignedTo && data.employees?.length > 0) {
          setAssignedTo(data.employees[0].id)
        }
      }
      if (subRes && subRes.ok) {
        const subData = await subRes.json().catch(() => ({}))
        const grouped: Record<string, SubTaskItem[]> = {}
        for (const s of (subData.subtasks ?? []) as SubTaskItem[]) {
          if (!grouped[s.task_id]) grouped[s.task_id] = []
          grouped[s.task_id].push(s)
        }
        setSubtasksByTask(grouped)
      }
    } catch {
      setError("Network error while loading tasks.")
    } finally {
      setLoading(false)
    }
  }

  async function handleAddSubtask(taskId: string) {
    const clean = subtaskInput.trim()
    if (!clean || savingSubtask) return
    setSavingSubtask(true)
    try {
      const res = await fetch("/api/subtasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ task_id: taskId, title: clean }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.subtask) {
        setError(json.error || "Could not add sub task.")
        return
      }
      setSubtasksByTask((prev) => ({
        ...prev,
        [taskId]: [...(prev[taskId] ?? []), json.subtask as SubTaskItem],
      }))
      setSubtaskInput("")
    } catch {
      setError("Network error while adding sub task.")
    } finally {
      setSavingSubtask(false)
    }
  }

  async function handleCompleteSubtask(taskId: string, subtaskId: string) {
    if (completingSubtaskIds[subtaskId]) return
    setCompletingSubtaskIds((prev) => ({ ...prev, [subtaskId]: true }))

    // Fire backend delete while the completion animation plays
    fetch(`/api/subtasks?id=${encodeURIComponent(subtaskId)}`, {
      method: "DELETE",
    }).catch(() => {})

    setTimeout(() => {
      setSubtasksByTask((prev) => ({
        ...prev,
        [taskId]: (prev[taskId] ?? []).filter((s) => s.id !== subtaskId),
      }))
      setCompletingSubtaskIds((prev) => {
        const next = { ...prev }
        delete next[subtaskId]
        return next
      })
    }, 650)
  }

  useEffect(() => {
    loadTasks()
  }, [])

  function handlePeriodChange(next: "daily" | "weekly" | "custom") {
    setPeriodType(next)
    const start = new Date(startDate + "T12:00:00")
    if (next === "daily") {
      setDueDate(startDate)
    } else if (next === "weekly") {
      start.setDate(start.getDate() + 6)
      setDueDate(start.toISOString().split("T")[0])
    }
  }

  async function handleCreateTask(e: React.FormEvent) {
    e.preventDefault()
    if (!title.trim() || !assignedTo) return
    setCreating(true)
    setError(null)
    try {
      const res = await fetch("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: title.trim(),
          description: description.trim(),
          assigned_to: assignedTo,
          period_type: periodType,
          priority,
          weight,
          start_date: startDate,
          due_date: dueDate,
        }),
      })
      const data = await res.json()
      if (!res.ok) {
        setError(data.error || "Could not assign task.")
      } else {
        setTitle("")
        setDescription("")
        setWeight(5)
        await loadTasks()
      }
    } finally {
      setCreating(false)
    }
  }

  async function handleAction(
    id: string,
    action: "start" | "submit" | "approve" | "send_back",
    extra?: { proof_url?: string; submission_note?: string; review_note?: string }
  ) {
    setBusyId(id)
    try {
      const res = await fetch("/api/tasks", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, action, ...extra }),
      })
      if (res.ok) {
        setSubmittingTaskId(null)
        setProofUrl("")
        setSubmissionNote("")
        await loadTasks()
      }
    } finally {
      setBusyId(null)
    }
  }

  async function handleDelete(id: string) {
    setBusyId(id)
    try {
      const res = await fetch(`/api/tasks?id=${encodeURIComponent(id)}`, { method: "DELETE" })
      if (res.ok) {
        setTasks((prev) => prev.filter((t) => t.id !== id))
      }
    } finally {
      setBusyId(null)
    }
  }

  const pendingApprovals = useMemo(
    () => tasks.filter((t) => t.status === "submitted"),
    [tasks]
  )

  const filteredTasks = useMemo(() => {
    return tasks.filter((t) => {
      if (filterStatus !== "ALL" && t.status !== filterStatus) return false
      if (filterAssignee !== "ALL" && t.assigned_to !== filterAssignee) return false
      return true
    })
  }, [tasks, filterStatus, filterAssignee])

  return (
    <div className="space-y-6 p-4 sm:p-6 max-w-7xl mx-auto">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight flex items-center gap-2.5">
            <CheckSquare className="h-7 w-7 text-orange-500" />
            {canManage ? "Task Assignment & Approvals" : "My Tasks"}
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            {canManage
              ? "Assign daily or weekly tasks, review submitted proof, and approve completions (updates live monthly efficiency)."
              : "Track your assigned tasks, submit proof when done, and build your monthly efficiency score."}
          </p>
        </div>

        <button
          type="button"
          onClick={loadTasks}
          disabled={loading}
          className="inline-flex items-center gap-2 rounded-xl border border-border bg-card px-4 py-2 text-xs font-semibold hover:bg-accent transition-colors cursor-pointer w-fit"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          Refresh
        </button>
      </div>

      {error && (
        <div className="flex items-start gap-2.5 rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-500">
          <AlertCircle className="h-5 w-5 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {/* Daily Work Subtasks, Tomorrow's Plan & Manager Daily Task Approvals */}
      <DailyTasksPanel refreshSignal={dailyRefreshSignal} />

      {/* Admin / Manager: Pending Approval Queue */}
      {canManage && pendingApprovals.length > 0 && (
        <div className="rounded-2xl border border-amber-500/40 bg-amber-500/5 p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-extrabold uppercase tracking-wider text-amber-500 flex items-center gap-2">
              <Clock className="h-4 w-4" />
              Pending Your Approval ({pendingApprovals.length})
            </h2>
            <span className="text-xs text-muted-foreground">
              Approving increments their monthly completed count (m)
            </span>
          </div>

          <div className="space-y-2.5">
            {pendingApprovals.map((t) => (
              <div
                key={t.id}
                className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between rounded-xl border border-border bg-card p-4"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-foreground">{t.title}</span>
                    <span className="rounded-full bg-violet-500/15 px-2 py-0.5 text-[10px] font-bold text-violet-400">
                      Weight {t.weight ?? 5}/10
                    </span>
                    <span className="rounded-full bg-orange-500/15 px-2 py-0.5 text-[10px] font-bold text-orange-500">
                      {t.assigned_to_name}
                    </span>
                    <span className="text-xs text-muted-foreground">Due {t.due_date}</span>
                  </div>
                  {t.submission_note && (
                    <p className="text-xs text-muted-foreground">Note: {t.submission_note}</p>
                  )}
                  {t.proof_url && (
                    <a
                      href={t.proof_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-xs font-semibold text-orange-500 hover:underline"
                    >
                      <span>View Proof Link</span>
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={busyId === t.id}
                    onClick={() => handleAction(t.id, "approve")}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 px-3.5 py-2 text-xs font-bold text-white cursor-pointer"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Approve ✓
                  </button>
                  <button
                    type="button"
                    disabled={busyId === t.id}
                    onClick={() => handleAction(t.id, "send_back")}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-background hover:bg-accent px-3 py-2 text-xs font-semibold cursor-pointer"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Send Back
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Admin / Manager: Assign New Task Form */}
      {canManage && (
        <form
          onSubmit={handleCreateTask}
          className="rounded-2xl border border-border bg-card p-5 space-y-4"
        >
          <h2 className="text-base font-bold flex items-center gap-2">
            <Plus className="h-4 w-4 text-orange-500" />
            Assign New Task
          </h2>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Task title (e.g. Create 3 Instagram Reels for Lucknow campaign)"
              className="h-10 rounded-xl border border-border bg-background px-3.5 text-sm sm:col-span-2 focus:border-orange-500 focus:outline-none"
            />
            <select
              required
              value={assignedTo}
              onChange={(e) => setAssignedTo(e.target.value)}
              className="h-10 rounded-xl border border-border bg-background px-3 text-sm"
            >
              <option value="">Select Employee / Intern</option>
              {employees.map((emp) => (
                <option key={emp.id} value={emp.id}>
                  {emp.name} ({emp.email})
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            <select
              value={periodType}
              onChange={(e) => handlePeriodChange(e.target.value as "daily" | "weekly" | "custom")}
              className="h-10 rounded-xl border border-border bg-background px-3 text-sm"
            >
              <option value="daily">Daily Task</option>
              <option value="weekly">Weekly Task (7 days)</option>
              <option value="custom">Custom Range</option>
            </select>

            <select
              value={priority}
              onChange={(e) => setPriority(e.target.value as "low" | "medium" | "high" | "urgent")}
              className="h-10 rounded-xl border border-border bg-background px-3 text-sm"
            >
              <option value="low">Low Priority</option>
              <option value="medium">Medium Priority</option>
              <option value="high">High Priority</option>
              <option value="urgent">Urgent</option>
            </select>

            <select
              value={weight}
              onChange={(e) => setWeight(Number(e.target.value))}
              title="Task Weight out of 10 (used in weighted efficiency calculation)"
              className="h-10 rounded-xl border border-border bg-background px-3 text-sm font-medium"
            >
              <option value={1}>Weight: 1/10 (Routine / Data Entry)</option>
              <option value={2}>Weight: 2/10 (Light)</option>
              <option value={3}>Weight: 3/10 (Standard)</option>
              <option value={4}>Weight: 4/10 (Moderate)</option>
              <option value={5}>Weight: 5/10 (Core / Coding)</option>
              <option value={6}>Weight: 6/10 (Important)</option>
              <option value={7}>Weight: 7/10 (High Impact)</option>
              <option value={8}>Weight: 8/10 (Major Feature)</option>
              <option value={9}>Weight: 9/10 (Critical)</option>
              <option value={10}>Weight: 10/10 (Mission Critical)</option>
            </select>

            <label className="flex flex-col text-[10px] font-semibold uppercase text-muted-foreground">
              Start Date
              <input
                type="date"
                required
                value={startDate}
                onChange={(e) => {
                  setStartDate(e.target.value)
                  if (periodType === "daily") setDueDate(e.target.value)
                }}
                className="h-8 rounded-lg border border-border bg-background px-2 text-xs text-foreground"
              />
            </label>

            <label className="flex flex-col text-[10px] font-semibold uppercase text-muted-foreground">
              Close Date (Due)
              <input
                type="date"
                required
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="h-8 rounded-lg border border-border bg-background px-2 text-xs text-foreground"
              />
            </label>
          </div>

          <div className="flex flex-col sm:flex-row gap-3">
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Optional instructions / deliverables..."
              className="flex-1 h-10 rounded-xl border border-border bg-background px-3.5 text-sm focus:border-orange-500 focus:outline-none"
            />
            <button
              type="submit"
              disabled={creating}
              className="h-10 rounded-xl bg-gradient-to-r from-red-600 to-orange-500 hover:opacity-95 px-6 text-xs font-bold text-white inline-flex items-center justify-center gap-1.5 shrink-0 disabled:opacity-60 cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              {creating ? "Assigning..." : "Assign Task"}
            </button>
          </div>
        </form>
      )}

      {/* Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {["ALL", "assigned", "in_progress", "submitted", "completed"].map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setFilterStatus(st)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold border transition-colors cursor-pointer ${
                filterStatus === st
                  ? "border-orange-500 bg-orange-500/15 text-orange-500"
                  : "border-border bg-card text-muted-foreground hover:text-foreground"
              }`}
            >
              {st === "ALL" ? "All" : STATUS_STYLES[st]?.label || st}
            </button>
          ))}
        </div>

        {canManage && employees.length > 0 && (
          <select
            value={filterAssignee}
            onChange={(e) => setFilterAssignee(e.target.value)}
            className="h-9 rounded-lg border border-border bg-card px-3 text-xs font-semibold"
          >
            <option value="ALL">All Employees</option>
            {employees.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </select>
        )}
      </div>

      {/* Tasks List */}
      <div className="space-y-3">
        {loading ? (
          <div className="rounded-2xl border border-border bg-card p-10 text-center text-sm text-muted-foreground">
            Loading tasks from Supabase 2...
          </div>
        ) : filteredTasks.length === 0 ? (
          <div className="rounded-2xl border border-border bg-card p-10 text-center text-sm text-muted-foreground">
            No tasks found for this filter.
          </div>
        ) : (
          filteredTasks.map((t) => {
            const st = STATUS_STYLES[t.status] || STATUS_STYLES.assigned
            const isOverdue = t.status !== "completed" && t.due_date < today
            const isMine = t.assigned_to === currentUserId
            const isExpanded = expandedTaskId === t.id
            const taskSubtasks = subtasksByTask[t.id] ?? []

            return (
              <div
                key={t.id}
                className="rounded-2xl border border-border bg-card p-4 space-y-3 transition-colors hover:border-border/80"
              >
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() =>
                    setExpandedTaskId((prev) => (prev === t.id ? null : t.id))
                  }
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault()
                      setExpandedTaskId((prev) => (prev === t.id ? null : t.id))
                    }
                  }}
                  className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between cursor-pointer select-none"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      {isExpanded ? (
                        <ChevronDown className="h-4 w-4 text-orange-500 shrink-0" />
                      ) : (
                        <ChevronRight className="h-4 w-4 text-muted-foreground shrink-0" />
                      )}
                      <span className="font-bold text-foreground">{t.title}</span>
                      {taskSubtasks.length > 0 && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-orange-500/15 px-2 py-0.5 text-[10px] font-bold text-orange-400">
                          <ListTodo className="h-3 w-3" />
                          {taskSubtasks.length} Sub Task{taskSubtasks.length > 1 ? "s" : ""}
                        </span>
                      )}
                      <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${st.cls}`}>
                        {st.label}
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${PRIORITY_STYLES[t.priority]}`}
                      >
                        {t.priority}
                      </span>
                      <span className="rounded-full bg-violet-500/15 px-2 py-0.5 text-[10px] font-bold text-violet-400">
                        Weight {t.weight ?? 5}/10
                      </span>
                      <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-semibold uppercase text-muted-foreground">
                        {t.period_type}
                      </span>
                      {isOverdue && (
                        <span className="rounded-full bg-red-500/15 px-2 py-0.5 text-[10px] font-bold text-red-500">
                          OVERDUE
                        </span>
                      )}
                    </div>

                    {t.description && (
                      <p className="text-xs text-muted-foreground">{t.description}</p>
                    )}

                    <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground pt-1">
                      <span>
                        Assignee: <strong className="text-foreground">{t.assigned_to_name}</strong>
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Calendar className="h-3.5 w-3.5 text-orange-500" />
                        {t.start_date} → {t.due_date}
                      </span>
                      <span>Assigned by {t.assigned_by_name}</span>
                    </div>

                    {t.review_note && t.status !== "completed" && (
                      <p className="text-xs text-amber-500 font-medium pt-1">
                        Reviewer feedback: {t.review_note}
                      </p>
                    )}
                  </div>

                  {/* Action Buttons */}
                  <div
                    className="flex flex-wrap items-center gap-2 shrink-0"
                    onClick={(e) => e.stopPropagation()}
                  >
                    {isMine && t.status === "assigned" && (
                      <button
                        type="button"
                        disabled={busyId === t.id}
                        onClick={() => handleAction(t.id, "start")}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-blue-500/30 bg-blue-500/10 px-3 py-1.5 text-xs font-bold text-blue-500 hover:bg-blue-500/20 cursor-pointer"
                      >
                        <Play className="h-3.5 w-3.5" />
                        Start
                      </button>
                    )}

                    {isMine &&
                      (t.status === "assigned" || t.status === "in_progress") && (
                        <button
                          type="button"
                          onClick={() =>
                            setSubmittingTaskId(submittingTaskId === t.id ? null : t.id)
                          }
                          className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-red-600 to-orange-500 px-3.5 py-1.5 text-xs font-bold text-white cursor-pointer"
                        >
                          <Send className="h-3.5 w-3.5" />
                          Submit for Approval
                        </button>
                      )}

                    {t.can_approve && t.status === "submitted" && (
                      <button
                        type="button"
                        disabled={busyId === t.id}
                        onClick={() => handleAction(t.id, "approve")}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 px-3.5 py-1.5 text-xs font-bold text-white cursor-pointer"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Approve ✓
                      </button>
                    )}

                    {canManage && (
                      <button
                        type="button"
                        disabled={busyId === t.id}
                        onClick={() => handleDelete(t.id)}
                        title="Delete task"
                        className="p-1.5 rounded-lg text-muted-foreground hover:text-red-500 hover:bg-red-500/10 cursor-pointer"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Expandable Self-Assigned Sub-Tasks Section */}
                {isExpanded && (
                  <div className="rounded-xl border border-border/70 bg-muted/25 p-3.5 space-y-3 animate-in fade-in slide-in-from-top-1 duration-200">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-2">
                        <ListTodo className="h-4 w-4 text-orange-500" />
                        <span className="text-xs font-bold text-foreground">
                          Personal Sub Tasks
                        </span>
                        <span className="text-[10px] text-muted-foreground">
                          (Auto-deleted after 24h or when completed)
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setAddingSubtaskFor((prev) => (prev === t.id ? null : t.id))
                          setSubtaskInput("")
                        }}
                        className="inline-flex items-center gap-1 rounded-xl border border-orange-500/40 bg-orange-500/10 hover:bg-orange-500/20 px-3 py-1.5 text-xs font-bold text-orange-400 transition-colors cursor-pointer"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Add Sub Task
                      </button>
                    </div>

                    {addingSubtaskFor === t.id && (
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          value={subtaskInput}
                          onChange={(e) => setSubtaskInput(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault()
                              handleAddSubtask(t.id)
                            }
                          }}
                          placeholder="Enter a sub task you are assigning to yourself..."
                          autoFocus
                          className="flex-1 h-9 rounded-xl border border-border bg-background px-3 text-xs text-foreground placeholder:text-muted-foreground focus:border-orange-500 focus:outline-none"
                        />
                        <button
                          type="button"
                          disabled={savingSubtask || !subtaskInput.trim()}
                          onClick={() => handleAddSubtask(t.id)}
                          className="h-9 rounded-xl bg-gradient-to-r from-red-600 to-orange-500 px-4 text-xs font-bold text-white disabled:opacity-50 cursor-pointer"
                        >
                          {savingSubtask ? "Adding..." : "Add"}
                        </button>
                      </div>
                    )}

                    {taskSubtasks.length === 0 ? (
                      <p className="text-xs text-muted-foreground italic">
                        No sub tasks yet. Click &quot;Add Sub Task&quot; to break down your work.
                      </p>
                    ) : (
                      <div className="space-y-1.5">
                        {taskSubtasks.map((sub) => {
                          const isDone = Boolean(completingSubtaskIds[sub.id])
                          const hrsLeft = Math.max(
                            1,
                            Math.ceil(
                              (new Date(sub.expires_at).getTime() - Date.now()) / 3600000
                            )
                          )
                          return (
                            <div
                              key={sub.id}
                              className={`flex items-center justify-between gap-3 rounded-xl border px-3 py-2 transition-all duration-500 ${
                                isDone
                                  ? "border-emerald-500/60 bg-emerald-500/15 scale-[0.97] opacity-0 translate-x-4"
                                  : "border-border/70 bg-background/80 hover:border-border"
                              }`}
                            >
                              <label className="flex items-center gap-2.5 flex-1 min-w-0 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={isDone}
                                  onChange={() => handleCompleteSubtask(t.id, sub.id)}
                                  className="sr-only"
                                />
                                <span
                                  className={`h-4 w-4 rounded-md border flex items-center justify-center shrink-0 transition-all duration-300 ${
                                    isDone
                                      ? "border-emerald-500 bg-emerald-500 text-white scale-110"
                                      : "border-muted-foreground/50 bg-background hover:border-orange-500"
                                  }`}
                                >
                                  {isDone && <Check className="h-3 w-3 stroke-[3]" />}
                                </span>
                                <span
                                  className={`text-xs font-medium truncate transition-all duration-300 ${
                                    isDone
                                      ? "line-through text-emerald-400"
                                      : "text-foreground"
                                  }`}
                                >
                                  {sub.title}
                                </span>
                              </label>
                              {isDone ? (
                                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] font-bold text-emerald-400 animate-bounce shrink-0">
                                  <Sparkles className="h-3 w-3" />
                                  Completed!
                                </span>
                              ) : (
                                <span className="text-[10px] text-muted-foreground shrink-0">
                                  {hrsLeft}h left
                                </span>
                              )}
                            </div>
                          )
                        })}
                      </div>
                    )}
                  </div>
                )}

                {/* Inline Submit Proof Drawer */}
                {submittingTaskId === t.id && (
                  <div className="rounded-xl border border-orange-500/30 bg-orange-500/5 p-3.5 space-y-2.5">
                    <p className="text-xs font-bold text-orange-500">
                      Submit Work for Admin Approval
                    </p>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <input
                        type="url"
                        value={proofUrl}
                        onChange={(e) => setProofUrl(e.target.value)}
                        placeholder="Proof link (Google Doc, GitHub, Drive, Reel URL)"
                        className="h-9 rounded-lg border border-border bg-background px-3 text-xs"
                      />
                      <input
                        type="text"
                        value={submissionNote}
                        onChange={(e) => setSubmissionNote(e.target.value)}
                        placeholder="Short completion note..."
                        className="h-9 rounded-lg border border-border bg-background px-3 text-xs"
                      />
                    </div>
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setSubmittingTaskId(null)}
                        className="rounded-lg border border-border px-3 py-1.5 text-xs font-semibold cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={busyId === t.id}
                        onClick={() =>
                          handleAction(t.id, "submit", {
                            proof_url: proofUrl,
                            submission_note: submissionNote,
                          })
                        }
                        className="rounded-lg bg-gradient-to-r from-red-600 to-orange-500 px-4 py-1.5 text-xs font-bold text-white cursor-pointer"
                      >
                        Confirm Submit
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )
          })
        )}
      </div>
    </div>
  )
}
