"use client"

import { useEffect, useMemo, useState } from "react"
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
  channel: string
  resumeEvaluation: string
  interviewProgress: string
  offerStatus: string
  hiringStatus: string
  verified: boolean
  tags: string[]
  resumes: ResumeItem[]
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
  const [applicants, setApplicants] = useState<Applicant[]>([])
  const [baseUrl, setBaseUrl] = useState<string>(
    "https://sjp924zz9ubo.jp.larksuite.com/base/UPjZbxNA3asuOasy0AgjChX6pbf"
  )
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [query, setQuery] = useState("")
  const [filterEval, setFilterEval] = useState("ALL")
  const [updatingId, setUpdatingId] = useState<string | null>(null)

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

  useEffect(() => {
    fetchApplicants()
  }, [])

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
            Live OTP-verified applications from zivicnexus.com/careers synced with Lark Base.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={fetchApplicants}
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-xl border border-border bg-card px-4 py-2 text-xs font-semibold hover:bg-accent transition-colors cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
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

      {/* Error */}
      {error && (
        <div className="flex items-center gap-2.5 rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-500">
          <AlertCircle className="h-5 w-5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Table / List */}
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
    </div>
  )
}
