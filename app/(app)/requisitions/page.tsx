"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import {
  Briefcase,
  Building2,
  CheckCircle2,
  Clock,
  Layers,
  Loader2,
  Plus,
  RefreshCw,
  ShieldCheck,
  UserCheck,
  UserPlus,
  Users,
  XCircle,
} from "lucide-react"

type RequisitionStatus =
  | "submitted"
  | "hr_review"
  | "recruiting"
  | "partially_placed"
  | "fulfilled"
  | "rejected"
  | "cancelled"

interface RequisitionHire {
  id: string
  requisition_id: string
  linked_offer_id: string | null
  hired_user_id: string
  hired_user_name: string
  hired_user_email: string
  assigned_manager_id: string | null
  assigned_manager_name: string | null
  placement_status: "pending_placement" | "placed"
  placed_by_user_id: string | null
  placed_at: string | null
  created_at: string
}

interface RequisitionItem {
  id: string
  requisition_code: string
  department_id: string
  department_name: string
  requested_by_user_id: string
  requested_by_name: string
  requester_level: number
  requester_level_badge: string
  role_title: string
  track: "Full-Time" | "Internship"
  target_hierarchy_level: number
  target_level_badge: string
  headcount: number
  suggested_manager_id: string | null
  suggested_manager_name: string | null
  skills_required: string | null
  justification: string
  urgency: "low" | "normal" | "high" | "urgent"
  status: RequisitionStatus
  hr_notes: string | null
  created_at: string
  updated_at: string
  hires: RequisitionHire[]
  canUpdateStatus: boolean
  canCancel: boolean
  canPlaceHires: boolean
  eligiblePlacementManagers: Array<{ id: string; name: string; badge: string; hierarchyLevel: number }>
}

interface ViewerContext {
  userId: string
  displayName: string
  departmentId: string | null
  departmentName: string | null
  hierarchyLevel: number
  hierarchyBadge: string
  isFounder: boolean
  isHrOrExec: boolean
  canSubmitRequisition: boolean
  maxRequestableLevel: number
}

interface RequisitionsResponse {
  viewer: ViewerContext
  departments: Array<{ id: string; name: string }>
  formAssignableManagers: Array<{
    id: string
    name: string
    badge: string
    departmentId: string | null
    hierarchyLevel: number
  }>
  linkableStaff: Array<{
    id: string
    name: string
    email: string
    departmentId: string | null
  }>
  requisitions: RequisitionItem[]
}

const STATUS_STYLE: Record<RequisitionStatus, { label: string; cls: string }> = {
  submitted: { label: "Submitted", cls: "bg-sky-500/15 text-sky-300 border-sky-500/30" },
  hr_review: { label: "HR Review", cls: "bg-indigo-500/15 text-indigo-300 border-indigo-500/30" },
  recruiting: { label: "Recruiting", cls: "bg-amber-500/15 text-amber-300 border-amber-500/30" },
  partially_placed: { label: "Pending Placement", cls: "bg-violet-500/15 text-violet-300 border-violet-500/30" },
  fulfilled: { label: "Fulfilled & Placed", cls: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30" },
  rejected: { label: "Rejected", cls: "bg-red-500/15 text-red-300 border-red-500/30" },
  cancelled: { label: "Cancelled", cls: "bg-slate-500/15 text-slate-400 border-slate-500/30" },
}

const URGENCY_STYLE: Record<string, string> = {
  urgent: "bg-red-500/15 text-red-300 border-red-500/30",
  high: "bg-orange-500/15 text-orange-300 border-orange-500/30",
  normal: "bg-slate-800 text-slate-300 border-slate-700",
  low: "bg-slate-900 text-slate-400 border-slate-800",
}

export default function RequisitionsPage() {
  const [data, setData] = useState<RequisitionsResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; msg: string } | null>(null)
  const [filterTab, setFilterTab] = useState<"all" | "active" | "placement" | "closed">("all")

  // Create form state
  const [showCreateForm, setShowCreateForm] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [departmentId, setDepartmentId] = useState("")
  const [roleTitle, setRoleTitle] = useState("")
  const [track, setTrack] = useState<"Full-Time" | "Internship">("Full-Time")
  const [targetLevel, setTargetLevel] = useState(0)
  const [headcount, setHeadcount] = useState(1)
  const [urgency, setUrgency] = useState<"low" | "normal" | "high" | "urgent">("normal")
  const [suggestedMgrId, setSuggestedMgrId] = useState("")
  const [skillsRequired, setSkillsRequired] = useState("")
  const [justification, setJustification] = useState("")

  // Row interaction state
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [selectedPlacementMgr, setSelectedPlacementMgr] = useState<Record<string, string>>({})
  const [selectedLinkUser, setSelectedLinkUser] = useState<Record<string, string>>({})
  const [hrNotesDraft, setHrNotesDraft] = useState<Record<string, string>>({})

  const loadData = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch("/api/requisitions", { cache: "no-store" })
      const json = await res.json()
      if (!res.ok) {
        setError(json.error || "Failed to load hiring requisitions.")
        setData(null)
      } else {
        setData(json as RequisitionsResponse)
        const v = (json as RequisitionsResponse).viewer
        const firstDeptId = (json as RequisitionsResponse).departments[0]?.id ?? ""
        setDepartmentId((prev) => {
          if (prev) return prev
          if (v.departmentId) return v.departmentId
          if (v.isFounder && firstDeptId) return firstDeptId
          return ""
        })
      }
    } catch (e: any) {
      setError(e?.message || "Network error loading requisitions.")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    loadData()
  }, [loadData])

  const levelOptions = useMemo(() => {
    if (!data) return [{ value: 0, label: "IC — Individual Contributor (Developer, Tester, Executive)" }]
    const maxLvl = data.viewer.isFounder ? 10 : data.viewer.maxRequestableLevel
    const opts: Array<{ value: number; label: string }> = []
    if (maxLvl >= 0) {
      opts.push({ value: 0, label: "IC — Individual Contributor (Developer, Tester, Executive)" })
    }
    for (let lvl = 1; lvl <= maxLvl; lvl++) {
      opts.push({ value: lvl, label: `L${lvl} Manager (below ${data.viewer.hierarchyBadge})` })
    }
    return opts
  }, [data])

  const eligibleSuggestedManagers = useMemo(() => {
    if (!data) return []
    return data.formAssignableManagers.filter((m) => {
      if (m.hierarchyLevel <= targetLevel) return false
      if (!data.viewer.isFounder && departmentId && m.departmentId && m.departmentId !== departmentId) {
        return false
      }
      if (data.viewer.isFounder && departmentId && m.departmentId && m.departmentId !== departmentId) {
        return false
      }
      return true
    })
  }, [data, targetLevel, departmentId])

  const filteredRequisitions = useMemo(() => {
    if (!data) return []
    return data.requisitions.filter((r) => {
      if (filterTab === "active") {
        return ["submitted", "hr_review", "recruiting"].includes(r.status)
      }
      if (filterTab === "placement") {
        return r.status === "partially_placed" || r.hires.some((h) => h.placement_status === "pending_placement")
      }
      if (filterTab === "closed") {
        return ["fulfilled", "rejected", "cancelled"].includes(r.status)
      }
      return true
    })
  }, [data, filterTab])

  async function handleCreateRequisition(e: React.FormEvent) {
    e.preventDefault()
    setFeedback(null)
    setSubmitting(true)
    try {
      const res = await fetch("/api/requisitions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          department_id: departmentId,
          role_title: roleTitle,
          track,
          target_hierarchy_level: targetLevel,
          headcount,
          urgency,
          suggested_manager_id: suggestedMgrId || null,
          skills_required: skillsRequired || null,
          justification,
        }),
      })
      const json = await res.json()
      if (!res.ok) {
        setFeedback({ type: "err", msg: json.error || "Could not submit hiring request." })
      } else {
        setFeedback({
          type: "ok",
          msg: `Submitted ${json.requisition?.requisition_code || "requisition"} to HR for recruitment.`,
        })
        setRoleTitle("")
        setSkillsRequired("")
        setJustification("")
        setSuggestedMgrId("")
        setHeadcount(1)
        setTargetLevel(0)
        setShowCreateForm(false)
        await loadData()
      }
    } catch (err: any) {
      setFeedback({ type: "err", msg: err?.message || "Network error submitting requisition." })
    } finally {
      setSubmitting(false)
    }
  }

  async function handleUpdateStatus(reqId: string, status: RequisitionStatus) {
    setFeedback(null)
    setBusyKey(`${reqId}:status:${status}`)
    try {
      const res = await fetch(`/api/requisitions/${reqId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status,
          hr_notes: hrNotesDraft[reqId] ?? undefined,
        }),
      })
      const json = await res.json()
      if (!res.ok) {
        setFeedback({ type: "err", msg: json.error || "Failed to update requisition status." })
      } else {
        setFeedback({ type: "ok", msg: `Updated requisition status to ${status}.` })
        await loadData()
      }
    } catch (err: any) {
      setFeedback({ type: "err", msg: err?.message || "Network error updating status." })
    } finally {
      setBusyKey(null)
    }
  }

  async function handleLinkHire(reqId: string) {
    const hiredUserId = selectedLinkUser[reqId]
    if (!hiredUserId) return
    setFeedback(null)
    setBusyKey(`${reqId}:link`)
    try {
      const res = await fetch(`/api/requisitions/${reqId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ link_hired_user_id: hiredUserId }),
      })
      const json = await res.json()
      if (!res.ok) {
        setFeedback({ type: "err", msg: json.error || "Failed to link hired employee." })
      } else {
        setFeedback({
          type: "ok",
          msg: "Employee linked to requisition and ready for reporting manager placement.",
        })
        setSelectedLinkUser((prev) => ({ ...prev, [reqId]: "" }))
        await loadData()
      }
    } catch (err: any) {
      setFeedback({ type: "err", msg: err?.message || "Network error linking employee." })
    } finally {
      setBusyKey(null)
    }
  }

  async function handleAssignHireManager(reqId: string, hiredUserId: string, fallbackMgrId?: string) {
    const mgrId = selectedPlacementMgr[`${reqId}:${hiredUserId}`] || fallbackMgrId
    if (!mgrId) {
      setFeedback({ type: "err", msg: "Select a reporting manager first." })
      return
    }
    setFeedback(null)
    setBusyKey(`${reqId}:place:${hiredUserId}`)
    try {
      const res = await fetch(`/api/requisitions/${reqId}/place`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          hired_user_id: hiredUserId,
          manager_id: mgrId,
        }),
      })
      const json = await res.json()
      if (!res.ok) {
        setFeedback({ type: "err", msg: json.error || "Failed to place hire." })
      } else {
        setFeedback({
          type: "ok",
          msg: `Assigned reporting manager (${json.assignedManagerName}) and synced leave/attendance routing.`,
        })
        await loadData()
      }
    } catch (err: any) {
      setFeedback({ type: "err", msg: err?.message || "Network error placing hire." })
    } finally {
      setBusyKey(null)
    }
  }

  return (
    <div className="space-y-6 pb-12">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2.5">
            <UserPlus className="h-6 w-6 text-blue-400" />
            <h1 className="text-2xl font-bold text-slate-100">Hiring Requests & Placement</h1>
          </div>
          <p className="mt-1 text-sm text-slate-400">
            L1–Ln managers submit hiring requisitions to HR, track recruitment, and assign final reporting lines within their downward subtree.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={loadData}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>

          {data?.viewer.canSubmitRequisition && data.viewer.maxRequestableLevel >= 0 && (
            <button
              onClick={() => setShowCreateForm((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-500"
            >
              <Plus className="h-4 w-4" />
              {showCreateForm ? "Close Form" : "New Hiring Request"}
            </button>
          )}
        </div>
      </div>

      {/* Viewer Governance Strip */}
      {data && (
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5 text-xs">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-indigo-500/30 bg-indigo-500/15 px-2.5 py-1 font-semibold text-indigo-300">
              <Layers className="h-3.5 w-3.5" />
              Your Level: {data.viewer.hierarchyBadge}
            </span>
            {data.viewer.departmentName && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-700 bg-slate-800 px-2.5 py-1 text-slate-300">
                <Building2 className="h-3.5 w-3.5 text-slate-400" />
                {data.viewer.departmentName}
              </span>
            )}
            {data.viewer.isHrOrExec && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/15 px-2.5 py-1 text-emerald-300">
                <ShieldCheck className="h-3.5 w-3.5" />
                HR Fulfillment Queue Enabled
              </span>
            )}
          </div>
          <p className="text-xs text-slate-400">
            {data.viewer.isFounder
              ? "Founder root access: you can request hires for any department and place into any valid manager line."
              : data.viewer.canSubmitRequisition
              ? `As ${data.viewer.hierarchyBadge}, you can request roles below ${data.viewer.hierarchyBadge} and assign reporting only to yourself or subordinates in your subtree (never L${data.viewer.hierarchyLevel + 1}+).`
              : "Only L1+ Managers or Founder can submit requisitions; HR Admin / HR Executive processes open requests."}
          </p>
        </div>
      )}

      {/* Alerts */}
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
          <button
            onClick={() => setFeedback(null)}
            className="text-xs underline opacity-75 hover:opacity-100"
          >
            Dismiss
          </button>
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-300">
          {error}
        </div>
      )}

      {/* Create Requisition Form */}
      {showCreateForm && data && (
        <form
          onSubmit={handleCreateRequisition}
          className="rounded-xl border border-blue-500/30 bg-slate-900/90 p-5 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-100 flex items-center gap-2">
              <Briefcase className="h-4 w-4 text-blue-400" />
              Submit New Hiring Requisition to HR
            </h2>
            <span className="text-[11px] text-slate-400">
              Requester: {data.viewer.displayName} ({data.viewer.hierarchyBadge})
            </span>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">Department</label>
              {data.viewer.isFounder ? (
                <select
                  value={departmentId}
                  onChange={(e) => setDepartmentId(e.target.value)}
                  required
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
                >
                  {data.departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  readOnly
                  value={data.viewer.departmentName || "Assigned Department Required"}
                  className="w-full rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2 text-sm text-slate-400 cursor-not-allowed"
                />
              )}
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">Role Title *</label>
              <input
                type="text"
                required
                placeholder="e.g. Frontend Developer, QA Engineer"
                value={roleTitle}
                onChange={(e) => setRoleTitle(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-600"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">Target Level (Strictly Below {data.viewer.hierarchyBadge})</label>
              <select
                value={targetLevel}
                onChange={(e) => setTargetLevel(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
              >
                {levelOptions.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">Employment Track</label>
              <select
                value={track}
                onChange={(e) => setTrack(e.target.value as "Full-Time" | "Internship")}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
              >
                <option value="Full-Time">Full-Time</option>
                <option value="Internship">Internship</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">Headcount</label>
              <input
                type="number"
                min={1}
                max={50}
                value={headcount}
                onChange={(e) => setHeadcount(Math.max(1, Number(e.target.value) || 1))}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">Urgency</label>
              <select
                value={urgency}
                onChange={(e) => setUrgency(e.target.value as "low" | "normal" | "high" | "urgent")}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
              >
                <option value="low">Low</option>
                <option value="normal">Normal</option>
                <option value="high">High</option>
                <option value="urgent">Urgent</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">
                Intended Reporting Manager (Optional — Same/Lower L-Level Only)
              </label>
              <select
                value={suggestedMgrId}
                onChange={(e) => setSuggestedMgrId(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
              >
                <option value="">Decide post-hire ({data.viewer.displayName} interim)</option>
                {eligibleSuggestedManagers.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name} ({m.badge})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">Key Skills / Stack (Optional)</label>
              <input
                type="text"
                placeholder="e.g. Next.js, TypeScript, Supabase, MongoDB"
                value={skillsRequired}
                onChange={(e) => setSkillsRequired(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-600"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">Business Justification *</label>
            <textarea
              required
              rows={2}
              placeholder="Explain why this headcount is needed and what deliverables this hire will own..."
              value={justification}
              onChange={(e) => setJustification(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-600"
            />
          </div>

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowCreateForm(false)}
              className="rounded-lg border border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-500 disabled:opacity-50"
            >
              {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Submit Request to HR
            </button>
          </div>
        </form>
      )}

      {/* Filter Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-800 pb-3">
        {(
          [
            { key: "all", label: `All (${data?.requisitions.length ?? 0})` },
            {
              key: "active",
              label: `HR Active (${
                data?.requisitions.filter((r) => ["submitted", "hr_review", "recruiting"].includes(r.status)).length ?? 0
              })`,
            },
            {
              key: "placement",
              label: `Pending Placement (${
                data?.requisitions.filter(
                  (r) => r.status === "partially_placed" || r.hires.some((h) => h.placement_status === "pending_placement")
                ).length ?? 0
              })`,
            },
            {
              key: "closed",
              label: `Closed (${
                data?.requisitions.filter((r) => ["fulfilled", "rejected", "cancelled"].includes(r.status)).length ?? 0
              })`,
            },
          ] as const
        ).map((tab) => (
          <button
            key={tab.key}
            onClick={() => setFilterTab(tab.key)}
            className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
              filterTab === tab.key
                ? "bg-blue-600 text-white"
                : "bg-slate-900 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Loading / Empty */}
      {loading && !data ? (
        <div className="flex items-center justify-center py-16 text-sm text-slate-400">
          <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading hiring requisitions...
        </div>
      ) : filteredRequisitions.length === 0 ? (
        <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-10 text-center">
          <Users className="mx-auto h-8 w-8 text-slate-600" />
          <p className="mt-2 text-sm font-medium text-slate-300">No hiring requisitions in this view</p>
          <p className="mt-1 text-xs text-slate-500">
            L1+ managers can raise requests to HR here, and assign reporting lines once HR provisions the new hire.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {filteredRequisitions.map((r) => {
            const st = STATUS_STYLE[r.status] || STATUS_STYLE.submitted
            const placedCount = r.hires.filter((h) => h.placement_status === "placed").length

            return (
              <div key={r.id} className="rounded-xl border border-slate-800 bg-slate-900/75 p-5 space-y-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-semibold text-blue-400">
                        {r.requisition_code}
                      </span>
                      <span className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${st.cls}`}>
                        {st.label}
                      </span>
                      <span
                        className={`rounded-full border px-2 py-0.5 text-[11px] font-medium uppercase ${
                          URGENCY_STYLE[r.urgency] || URGENCY_STYLE.normal
                        }`}
                      >
                        {r.urgency}
                      </span>
                      <span className="rounded-full border border-indigo-500/30 bg-indigo-500/15 px-2 py-0.5 text-[11px] font-medium text-indigo-300">
                        Target: {r.target_level_badge}
                      </span>
                    </div>

                    <h3 className="text-base font-semibold text-slate-100">
                      {r.role_title}{" "}
                      <span className="text-xs font-normal text-slate-400">
                        · {r.track} · Headcount {placedCount}/{r.headcount} placed
                      </span>
                    </h3>

                    <p className="text-xs text-slate-400">
                      Department: <span className="text-slate-200">{r.department_name}</span> · Requested by{" "}
                      <span className="text-slate-200">
                        {r.requested_by_name} ({r.requester_level_badge})
                      </span>{" "}
                      · {new Date(r.created_at).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}
                    </p>
                  </div>

                  {r.canCancel && (
                    <button
                      onClick={() => handleUpdateStatus(r.id, "cancelled")}
                      disabled={Boolean(busyKey)}
                      className="self-start rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-800 disabled:opacity-50"
                    >
                      Cancel Request
                    </button>
                  )}
                </div>

                <div className="rounded-lg border border-slate-800/80 bg-slate-950/60 p-3 text-xs text-slate-300 space-y-1">
                  <p>
                    <span className="font-semibold text-slate-400">Justification:</span> {r.justification}
                  </p>
                  {r.skills_required && (
                    <p>
                      <span className="font-semibold text-slate-400">Skills:</span> {r.skills_required}
                    </p>
                  )}
                  {r.suggested_manager_name && (
                    <p>
                      <span className="font-semibold text-slate-400">Suggested Reporting To:</span>{" "}
                      {r.suggested_manager_name}
                    </p>
                  )}
                  {r.hr_notes && (
                    <p className="text-amber-300">
                      <span className="font-semibold">HR Notes:</span> {r.hr_notes}
                    </p>
                  )}
                </div>

                {/* HR Fulfillment & Linking Controls */}
                {r.canUpdateStatus && !["fulfilled", "rejected", "cancelled"].includes(r.status) && (
                  <div className="rounded-lg border border-emerald-500/20 bg-emerald-500/5 p-3 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-emerald-300 flex items-center gap-1.5">
                        <ShieldCheck className="h-3.5 w-3.5" />
                        HR Recruitment Controls
                      </span>
                      <div className="flex flex-wrap items-center gap-2">
                        {r.status === "submitted" && (
                          <button
                            onClick={() => handleUpdateStatus(r.id, "hr_review")}
                            disabled={Boolean(busyKey)}
                            className="rounded-md border border-indigo-500/40 bg-indigo-500/15 px-2.5 py-1 text-xs font-medium text-indigo-200 hover:bg-indigo-500/25"
                          >
                            Move to HR Review
                          </button>
                        )}
                        {["submitted", "hr_review"].includes(r.status) && (
                          <button
                            onClick={() => handleUpdateStatus(r.id, "recruiting")}
                            disabled={Boolean(busyKey)}
                            className="rounded-md border border-amber-500/40 bg-amber-500/15 px-2.5 py-1 text-xs font-medium text-amber-200 hover:bg-amber-500/25"
                          >
                            Mark Recruiting
                          </button>
                        )}
                        <button
                          onClick={() => handleUpdateStatus(r.id, "rejected")}
                          disabled={Boolean(busyKey)}
                          className="rounded-md border border-red-500/40 bg-red-500/15 px-2.5 py-1 text-xs font-medium text-red-200 hover:bg-red-500/25"
                        >
                          Reject
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <input
                        type="text"
                        placeholder="Optional HR status note (interview pipeline / ETA)..."
                        value={hrNotesDraft[r.id] ?? r.hr_notes ?? ""}
                        onChange={(e) =>
                          setHrNotesDraft((prev) => ({ ...prev, [r.id]: e.target.value }))
                        }
                        className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-200 placeholder:text-slate-600"
                      />

                      <div className="flex items-center gap-2">
                        <select
                          value={selectedLinkUser[r.id] || ""}
                          onChange={(e) =>
                            setSelectedLinkUser((prev) => ({ ...prev, [r.id]: e.target.value }))
                          }
                          className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200"
                        >
                          <option value="">Link newly hired employee for placement...</option>
                          {data?.linkableStaff.map((u) => (
                            <option key={u.id} value={u.id}>
                              {u.name} ({u.email})
                            </option>
                          ))}
                        </select>
                        <button
                          onClick={() => handleLinkHire(r.id)}
                          disabled={!selectedLinkUser[r.id] || Boolean(busyKey)}
                          className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-40"
                        >
                          Link Hire
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {/* Linked Hires & Post-Hire Manager Placement */}
                {r.hires.length > 0 && (
                  <div className="space-y-2 border-t border-slate-800 pt-3">
                    <p className="text-xs font-semibold text-slate-300 flex items-center gap-1.5">
                      <UserCheck className="h-3.5 w-3.5 text-violet-400" />
                      Hired Candidates & Reporting Placement
                    </p>
                    <div className="space-y-2">
                      {r.hires.map((h) => {
                        const selectKey = `${r.id}:${h.hired_user_id}`
                        const defaultMgr =
                          selectedPlacementMgr[selectKey] ??
                          h.assigned_manager_id ??
                          r.eligiblePlacementManagers[0]?.id ??
                          ""

                        return (
                          <div
                            key={h.id}
                            className="flex flex-col gap-2 rounded-lg border border-slate-800 bg-slate-950/80 p-3 sm:flex-row sm:items-center sm:justify-between"
                          >
                            <div className="text-xs">
                              <div className="flex items-center gap-2">
                                <span className="font-semibold text-slate-100">{h.hired_user_name}</span>
                                <span
                                  className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                    h.placement_status === "placed"
                                      ? "bg-emerald-500/15 text-emerald-300"
                                      : "bg-violet-500/15 text-violet-300"
                                  }`}
                                >
                                  {h.placement_status === "placed" ? "Placed" : "Pending Placement"}
                                </span>
                              </div>
                              <p className="text-slate-400 mt-0.5">
                                {h.hired_user_email} · Reports to:{" "}
                                <span className="text-slate-200">
                                  {h.assigned_manager_name || "Unassigned"}
                                </span>
                              </p>
                            </div>

                            {r.canPlaceHires ? (
                              <div className="flex items-center gap-2">
                                <select
                                  value={defaultMgr}
                                  onChange={(e) =>
                                    setSelectedPlacementMgr((prev) => ({
                                      ...prev,
                                      [selectKey]: e.target.value,
                                    }))
                                  }
                                  className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100"
                                >
                                  {r.eligiblePlacementManagers.map((m) => (
                                    <option key={m.id} value={m.id}>
                                      {m.name} ({m.badge})
                                    </option>
                                  ))}
                                </select>
                                <button
                                  onClick={() => handleAssignHireManager(r.id, h.hired_user_id, defaultMgr)}
                                  disabled={!defaultMgr || Boolean(busyKey)}
                                  className="inline-flex items-center gap-1 rounded-lg bg-violet-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-violet-500 disabled:opacity-40"
                                >
                                  {busyKey === `${r.id}:place:${h.hired_user_id}` ? (
                                    <Loader2 className="h-3 w-3 animate-spin" />
                                  ) : (
                                    <Clock className="h-3 w-3" />
                                  )}
                                  {h.placement_status === "placed" ? "Reassign" : "Assign Manager"}
                                </button>
                              </div>
                            ) : (
                              h.placement_status === "pending_placement" && (
                                <span className="text-[11px] text-slate-500">
                                  Awaiting placement by requesting manager ({r.requested_by_name})
                                </span>
                              )
                            )}
                          </div>
                        )
                      })}
                    </div>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
