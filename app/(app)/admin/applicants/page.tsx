"use client"

import { useEffect, useMemo, useState } from "react"
import { useAuth } from "@/lib/providers"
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
} from "lucide-react"

interface ResumeItem {
  file_token: string
  name: string
  size: number
}

interface Applicant {
  recordId: string
  candidateName: string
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
}

interface OpenRole {
  recordId: string
  title: string
  track: "Internship" | "Full-Time"
  department: string
  location: string
  duration: string
  compensation?: string
  work_timings?: string
  highlights: string
  terms_conditions?: string
  leaves_per_week?: number | null
  leaves_per_month?: number | null
  leaves_per_year?: number | null
  leaves_total?: number | null
  leave_clauses?: string
  status: "Recruiting" | "Not recruiting"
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
  const { roles: userRoles } = useAuth()
  const isStrictAdmin = userRoles.includes("admin")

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

  // New / Edit Role form state (Founder / Admin only)
  const [editingRoleId, setEditingRoleId] = useState<string | null>(null)
  const [newTitle, setNewTitle] = useState("")
  const [newTrack, setNewTrack] = useState<"Internship" | "Full-Time">("Internship")
  const [newDept, setNewDept] = useState("Operations")
  const [newLocation, setNewLocation] = useState("Lucknow / Hybrid")
  const [newDuration, setNewDuration] = useState("3 – 6 Months")
  const [newCompensation, setNewCompensation] = useState("")
  const [newWorkTimings, setNewWorkTimings] = useState("Mon–Sat, 10:00 AM – 6:30 PM IST")
  const [newHighlights, setNewHighlights] = useState("")
  const [newTerms, setNewTerms] = useState("")
  const [newLeavesWeek, setNewLeavesWeek] = useState("1")
  const [newLeavesMonth, setNewLeavesMonth] = useState("1")
  const [newLeavesYear, setNewLeavesYear] = useState("12")
  const [newLeavesTotal, setNewLeavesTotal] = useState("6")
  const [newLeaveClauses, setNewLeaveClauses] = useState("")
  const [savingRole, setSavingRole] = useState(false)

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
      }
    } catch {
      setError("Network error while fetching applicants.")
    } finally {
      setLoading(false)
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

  useEffect(() => {
    fetchApplicants()
  }, [])

  useEffect(() => {
    if (isStrictAdmin) {
      fetchOpenRoles()
    }
  }, [isStrictAdmin])

  async function updateField(
    recordId: string,
    patch: Partial<Pick<Applicant, "resumeEvaluation" | "interviewProgress" | "hiringStatus">>
  ) {
    setUpdatingId(recordId)
    try {
      const res = await fetch("/api/admin/applicants", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ recordId, ...patch }),
      })
      if (res.ok) {
        setApplicants((prev) =>
          prev.map((a) => (a.recordId === recordId ? { ...a, ...patch } : a))
        )
      }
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
    setNewWorkTimings(role.work_timings || "Mon–Sat, 10:00 AM – 6:30 PM IST")
    setNewHighlights(role.highlights || "")
    setNewTerms(role.terms_conditions || "")
    setNewLeavesWeek(role.leaves_per_week != null ? String(role.leaves_per_week) : "")
    setNewLeavesMonth(role.leaves_per_month != null ? String(role.leaves_per_month) : "")
    setNewLeavesYear(role.leaves_per_year != null ? String(role.leaves_per_year) : "")
    setNewLeavesTotal(role.leaves_total != null ? String(role.leaves_total) : "")
    setNewLeaveClauses(role.leave_clauses || "")
    window.scrollTo({ top: 0, behavior: "smooth" })
  }

  function resetRoleForm() {
    setEditingRoleId(null)
    setNewTitle("")
    setNewTrack("Internship")
    setNewDept("Operations")
    setNewLocation("Lucknow / Hybrid")
    setNewDuration("3 – 6 Months")
    setNewCompensation("")
    setNewWorkTimings("Mon–Sat, 10:00 AM – 6:30 PM IST")
    setNewHighlights("")
    setNewTerms("")
    setNewLeavesWeek("1")
    setNewLeavesMonth("1")
    setNewLeavesYear("12")
    setNewLeavesTotal("6")
    setNewLeaveClauses("")
  }

  async function handleAddRole(e: React.FormEvent) {
    e.preventDefault()
    if (!newTitle.trim()) return
    setSavingRole(true)
    setRolesError(null)
    try {
      const payload = {
        ...(editingRoleId ? { recordId: editingRoleId } : {}),
        title: newTitle.trim(),
        track: newTrack,
        department: newDept,
        location: newLocation.trim() || "Lucknow",
        duration: newDuration.trim() || (newTrack === "Full-Time" ? "Full-Time" : "3 – 6 Months"),
        compensation: newCompensation.trim(),
        work_timings: newWorkTimings.trim() || "Mon–Sat, 10:00 AM – 6:30 PM IST",
        highlights: newHighlights.trim(),
        terms_conditions: newTerms.trim(),
        leaves_per_week: newLeavesWeek === "" ? null : Number(newLeavesWeek),
        leaves_per_month: newLeavesMonth === "" ? null : Number(newLeavesMonth),
        leaves_per_year: newLeavesYear === "" ? null : Number(newLeavesYear),
        leaves_total: newLeavesTotal === "" ? null : Number(newLeavesTotal),
        leave_clauses: newLeaveClauses.trim(),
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
        resetRoleForm()
        await fetchOpenRoles()
      }
    } finally {
      setSavingRole(false)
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

  async function handleDeleteRole(recordId: string) {
    setUpdatingId(recordId)
    try {
      const res = await fetch(`/api/admin/roles?recordId=${encodeURIComponent(recordId)}`, {
        method: "DELETE",
      })
      if (res.ok) {
        setOpenRoles((prev) => prev.filter((r) => r.recordId !== recordId))
      }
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
            Live OTP-verified applications &amp; open roles synced with zivicnexus.com/careers and Lark Base.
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
            className="inline-flex items-center gap-2 rounded-xl border border-border bg-card px-4 py-2 text-xs font-semibold hover:bg-accent transition-colors cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading || rolesLoading ? "animate-spin" : ""}`} />
            Refresh
          </button>
          <a
            href={baseUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-red-600 to-orange-500 px-4 py-2 text-xs font-bold text-white shadow-sm hover:opacity-95 transition-opacity"
          >
            <span>Open in Lark Base</span>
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
                Loading live applications from Lark Base...
              </div>
            ) : filtered.length === 0 ? (
              <div className="p-12 text-center text-sm text-muted-foreground">
                No applications yet. Share{" "}
                <a
                  href="https://zivicnexus.com/careers"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-semibold text-orange-500 underline"
                >
                  zivicnexus.com/careers
                </a>{" "}
                to start receiving OTP-verified intern &amp; full-time applications!
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-border bg-muted/40 text-xs uppercase text-muted-foreground">
                    <tr>
                      <th className="px-4 py-3 font-semibold">Candidate</th>
                      <th className="px-4 py-3 font-semibold">Contact</th>
                      <th className="px-4 py-3 font-semibold">Resume</th>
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

                        <td className="px-4 py-3.5 align-top">
                          {a.resumes.length > 0 ? (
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
                            <span className="text-xs text-muted-foreground">No file</span>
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

                        <td className="px-4 py-3.5 align-top">
                          <select
                            disabled={updatingId === a.recordId}
                            value={a.hiringStatus}
                            onChange={(e) => updateField(a.recordId, { hiringStatus: e.target.value })}
                            className="rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs font-medium"
                          >
                            {HIRING_OPTIONS.map((o) => (
                              <option key={o || "pending"} value={o}>
                                {o || "— Pending —"}
                              </option>
                            ))}
                          </select>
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
                  ? "Edit Open Role (Updates live on zivicnexus.com/careers)"
                  : "Create Open Role (Publishes live to zivicnexus.com/careers)"}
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
                }}
                className="h-10 rounded-xl border border-border bg-background px-3 text-sm"
              >
                <option value="Internship">Internship Track</option>
                <option value="Full-Time">Full-Time Role</option>
              </select>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <select
                value={newDept}
                onChange={(e) => setNewDept(e.target.value)}
                className="h-10 rounded-xl border border-border bg-background px-3 text-sm"
              >
                <option value="R&D">R&amp;D / Tech</option>
                <option value="Sales">Sales &amp; Marketing</option>
                <option value="Operations">Operations &amp; HR</option>
                <option value="Product">Product &amp; Design</option>
              </select>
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
                placeholder="Stipend / Salary (e.g. ₹8,000 – ₹12,000 / month + PPO)"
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

            <input
              type="text"
              value={newHighlights}
              onChange={(e) => setNewHighlights(e.target.value)}
              placeholder="Short description / key skills (e.g. Next.js, TypeScript, Supabase)"
              className="w-full h-10 rounded-xl border border-border bg-background px-3.5 text-sm focus:border-orange-500 focus:outline-none"
            />

            {/* Leave Policy Allowances */}
            <div className="rounded-xl border border-border/80 bg-background/50 p-3.5 space-y-3">
              <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                Leave Allowance &amp; Clauses
              </p>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <label className="flex flex-col text-[11px] font-semibold text-muted-foreground gap-1">
                  Leaves / Week
                  <input
                    type="number"
                    min={0}
                    step="0.5"
                    value={newLeavesWeek}
                    onChange={(e) => setNewLeavesWeek(e.target.value)}
                    placeholder="e.g. 1"
                    className="h-9 rounded-lg border border-border bg-background px-3 text-sm text-foreground focus:border-orange-500 focus:outline-none"
                  />
                </label>
                <label className="flex flex-col text-[11px] font-semibold text-muted-foreground gap-1">
                  Leaves / Month
                  <input
                    type="number"
                    min={0}
                    step="0.5"
                    value={newLeavesMonth}
                    onChange={(e) => setNewLeavesMonth(e.target.value)}
                    placeholder="e.g. 1"
                    className="h-9 rounded-lg border border-border bg-background px-3 text-sm text-foreground focus:border-orange-500 focus:outline-none"
                  />
                </label>
                <label className="flex flex-col text-[11px] font-semibold text-muted-foreground gap-1">
                  Leaves / Year
                  <input
                    type="number"
                    min={0}
                    step="0.5"
                    value={newLeavesYear}
                    onChange={(e) => setNewLeavesYear(e.target.value)}
                    placeholder="e.g. 12"
                    className="h-9 rounded-lg border border-border bg-background px-3 text-sm text-foreground focus:border-orange-500 focus:outline-none"
                  />
                </label>
                <label className="flex flex-col text-[11px] font-semibold text-muted-foreground gap-1">
                  Total Allowed Leaves
                  <input
                    type="number"
                    min={0}
                    step="0.5"
                    value={newLeavesTotal}
                    onChange={(e) => setNewLeavesTotal(e.target.value)}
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
            {rolesLoading ? (
              <div className="p-10 text-center text-sm text-muted-foreground">Loading open roles...</div>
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
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                            r.status === "Recruiting"
                              ? "bg-emerald-500/15 text-emerald-500"
                              : "bg-muted text-muted-foreground"
                          }`}
                        >
                          {r.status === "Recruiting" ? "Live on /careers" : "Paused"}
                        </span>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {r.department} &middot; {r.location} &middot; {r.duration}
                        {r.compensation ? ` · ${r.compensation}` : ""}
                        {r.work_timings ? ` · ${r.work_timings}` : ""}
                        {r.highlights ? ` — ${r.highlights}` : ""}
                      </p>
                      {(r.leaves_per_week != null || r.leaves_per_month != null || r.leaves_per_year != null || r.leaves_total != null) && (
                        <p className="text-[11px] text-blue-400/90">
                          <strong>Leaves:</strong>{" "}
                          {[
                            r.leaves_per_week != null ? `${r.leaves_per_week}/wk` : null,
                            r.leaves_per_month != null ? `${r.leaves_per_month}/mo` : null,
                            r.leaves_per_year != null ? `${r.leaves_per_year}/yr` : null,
                            r.leaves_total != null ? `${r.leaves_total} total` : null,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                          {r.leave_clauses ? ` — ${r.leave_clauses}` : ""}
                        </p>
                      )}
                      {r.terms_conditions && (
                        <p className="text-[11px] text-amber-400/90 line-clamp-1">
                          <strong>T&amp;C:</strong> {r.terms_conditions}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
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
                      <button
                        type="button"
                        disabled={updatingId === r.recordId}
                        onClick={() => handleDeleteRole(r.recordId)}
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
    </div>
  )
}
