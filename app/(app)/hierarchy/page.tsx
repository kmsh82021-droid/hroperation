"use client"

import { useEffect, useState, useMemo } from "react"
import Link from "next/link"
import {
  Building2,
  Crown,
  Users,
  Search,
  RefreshCw,
  ChevronDown,
  ChevronRight,
  Mail,
  Settings2,
  Sparkles,
  Database,
  Network,
  UserCircle2,
} from "lucide-react"

interface OrgPerson {
  id: string
  name: string
  email: string
  title: string
  roles: string[]
  avatarUrl: string | null
  departmentId: string | null
  departmentName: string | null
  managerId: string | null
  isDepartmentHead: boolean
  isLeadership: boolean
}

interface OrgDepartmentNode {
  id: string
  name: string
  description: string | null
  parentId: string | null
  head: OrgPerson | null
  members: OrgPerson[]
  subDepartments: OrgDepartmentNode[]
}

interface HierarchyPayload {
  source: "lark" | "supabase"
  rootName: string
  isAdmin: boolean
  leaders: OrgPerson[]
  departments: OrgDepartmentNode[]
  unassigned: OrgPerson[]
  stats: {
    totalPeople: number
    totalDepartments: number
    totalLeaders: number
  }
  larkSyncNote: string | null
}

function Avatar({ person, size = "md" }: { person: OrgPerson; size?: "sm" | "md" | "lg" }) {
  const initials = person.name
    .split(/\s+/)
    .map(w => w[0])
    .filter(Boolean)
    .slice(0, 2)
    .join("")
    .toUpperCase() || "?"

  const dims =
    size === "lg"
      ? "h-12 w-12 text-base"
      : size === "sm"
      ? "h-8 w-8 text-xs"
      : "h-10 w-10 text-sm"

  if (person.avatarUrl) {
    return (
      <img
        src={person.avatarUrl}
        alt={person.name}
        className={`${dims} rounded-full object-cover ring-2 ring-white/10 shrink-0`}
      />
    )
  }

  return (
    <div
      className={`${dims} rounded-full flex items-center justify-center font-semibold shrink-0 ${
        person.isLeadership
          ? "bg-gradient-to-br from-orange-500 to-red-600 text-white"
          : person.isDepartmentHead
          ? "bg-gradient-to-br from-blue-500 to-indigo-600 text-white"
          : "bg-zinc-700/80 text-zinc-100"
      }`}
    >
      {initials}
    </div>
  )
}

function PersonRow({ person, compact = false }: { person: OrgPerson; compact?: boolean }) {
  return (
    <div
      className={`flex items-center gap-3 rounded-xl border border-border/60 bg-background/60 ${
        compact ? "px-3 py-2" : "px-3.5 py-2.5"
      } hover:border-primary/40 transition-colors`}
    >
      <Avatar person={person} size={compact ? "sm" : "md"} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="font-medium text-sm text-foreground truncate">{person.name}</span>
          {person.isDepartmentHead && (
            <span className="inline-flex items-center gap-1 rounded-full bg-indigo-500/15 px-2 py-0.5 text-[10px] font-semibold text-indigo-400 border border-indigo-500/30">
              <Crown className="h-2.5 w-2.5" /> Head
            </span>
          )}
        </div>
        <p className="text-xs text-muted-foreground truncate">{person.title}</p>
        {person.email && (
          <a
            href={`mailto:${person.email}`}
            className="inline-flex items-center gap-1 text-[11px] text-muted-foreground/80 hover:text-primary truncate max-w-full mt-0.5"
          >
            <Mail className="h-3 w-3 shrink-0" />
            <span className="truncate">{person.email}</span>
          </a>
        )}
      </div>
    </div>
  )
}

function DepartmentBranch({
  dept,
  searchQuery,
  depth = 0,
}: {
  dept: OrgDepartmentNode
  searchQuery: string
  depth?: number
}) {
  const [expanded, setExpanded] = useState(true)

  const q = searchQuery.trim().toLowerCase()
  const matchesPerson = (p: OrgPerson) =>
    !q ||
    p.name.toLowerCase().includes(q) ||
    p.email.toLowerCase().includes(q) ||
    p.title.toLowerCase().includes(q)

  const deptNameMatches = !q || dept.name.toLowerCase().includes(q)
  const filteredHead = dept.head && (deptNameMatches || matchesPerson(dept.head)) ? dept.head : null
  const filteredMembers = deptNameMatches ? dept.members : dept.members.filter(matchesPerson)

  // Group direct reports under their manager within the same department if managerId matches
  const memberIds = new Set(dept.members.map(m => m.id))
  const topMembers = filteredMembers.filter(m => !m.managerId || !memberIds.has(m.managerId))
  const reportsByManager = new Map<string, OrgPerson[]>()
  for (const m of filteredMembers) {
    if (m.managerId && memberIds.has(m.managerId)) {
      const list = reportsByManager.get(m.managerId) ?? []
      list.push(m)
      reportsByManager.set(m.managerId, list)
    }
  }

  const totalCount = (dept.head ? 1 : 0) + dept.members.length

  if (
    q &&
    !deptNameMatches &&
    !filteredHead &&
    filteredMembers.length === 0 &&
    dept.subDepartments.length === 0
  ) {
    return null
  }

  return (
    <div className={`flex flex-col ${depth > 0 ? "mt-3 pl-4 border-l-2 border-border/60" : ""}`}>
      <div className="rounded-2xl border border-border/80 bg-card/90 shadow-sm overflow-hidden">
        {/* Department Header */}
        <button
          type="button"
          onClick={() => setExpanded(e => !e)}
          className="w-full flex items-center justify-between gap-3 px-4 py-3.5 bg-muted/40 hover:bg-muted/60 transition-colors text-left"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="h-8 w-8 rounded-lg bg-primary/15 text-primary flex items-center justify-center shrink-0">
              <Building2 className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h3 className="font-semibold text-sm text-foreground truncate">{dept.name}</h3>
              {dept.description && (
                <p className="text-xs text-muted-foreground truncate">{dept.description}</p>
              )}
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <span className="inline-flex items-center gap-1 rounded-full bg-background/80 border border-border px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
              <Users className="h-3 w-3" /> {totalCount}
            </span>
            {expanded ? (
              <ChevronDown className="h-4 w-4 text-muted-foreground" />
            ) : (
              <ChevronRight className="h-4 w-4 text-muted-foreground" />
            )}
          </div>
        </button>

        {/* Department Body */}
        {expanded && (
          <div className="p-4 space-y-3">
            {filteredHead && (
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-indigo-400 mb-1.5">
                  Department Head
                </p>
                <PersonRow person={filteredHead} />
              </div>
            )}

            {topMembers.length > 0 && (
              <div>
                {filteredHead && (
                  <div className="flex items-center gap-2 my-2">
                    <div className="h-4 w-px bg-border ml-5" />
                    <span className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                      Team Members ({filteredMembers.length})
                    </span>
                  </div>
                )}
                <div className="space-y-2">
                  {topMembers.map(member => {
                    const directs = reportsByManager.get(member.id) ?? []
                    return (
                      <div key={member.id} className="space-y-1.5">
                        <PersonRow person={member} compact />
                        {directs.length > 0 && (
                          <div className="pl-6 border-l-2 border-border/60 ml-4 space-y-1.5">
                            {directs.map(rep => (
                              <PersonRow key={rep.id} person={rep} compact />
                            ))}
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              </div>
            )}

            {!filteredHead && topMembers.length === 0 && dept.subDepartments.length === 0 && (
              <p className="text-xs text-muted-foreground italic py-1">
                No members assigned to this department yet.
              </p>
            )}

            {dept.subDepartments.length > 0 && (
              <div className="pt-1 space-y-2">
                {dept.subDepartments.map(sub => (
                  <DepartmentBranch key={sub.id} dept={sub} searchQuery={searchQuery} depth={depth + 1} />
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

export default function HierarchyPage() {
  const [data, setData] = useState<HierarchyPayload | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [search, setSearch] = useState("")

  async function loadHierarchy() {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch("/api/hierarchy", { cache: "no-store" })
      if (!res.ok) throw new Error("Failed to load organization hierarchy")
      const json = (await res.json()) as HierarchyPayload
      setData(json)
    } catch (err: any) {
      setError(err?.message || "Could not load org hierarchy")
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadHierarchy()
  }, [])

  const filteredLeaders = useMemo(() => {
    if (!data) return []
    const q = search.trim().toLowerCase()
    if (!q) return data.leaders
    return data.leaders.filter(
      l =>
        l.name.toLowerCase().includes(q) ||
        l.email.toLowerCase().includes(q) ||
        l.title.toLowerCase().includes(q)
    )
  }, [data, search])

  const filteredUnassigned = useMemo(() => {
    if (!data) return []
    const q = search.trim().toLowerCase()
    if (!q) return data.unassigned
    return data.unassigned.filter(
      u =>
        u.name.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        u.title.toLowerCase().includes(q)
    )
  }, [data, search])

  return (
    <div className="space-y-6 pb-10">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2">
              <Network className="h-6 w-6 text-primary" />
              Organization Hierarchy
            </h1>
            {data && (
              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium border ${
                  data.source === "lark"
                    ? "bg-emerald-500/15 text-emerald-400 border-emerald-500/30"
                    : "bg-blue-500/15 text-blue-400 border-blue-500/30"
                }`}
              >
                {data.source === "lark" ? (
                  <>
                    <Sparkles className="h-3 w-3" /> Live Lark Sync
                  </>
                ) : (
                  <>
                    <Database className="h-3 w-3" /> Live Portal DB
                  </>
                )}
              </span>
            )}
          </div>
          <p className="text-sm text-muted-foreground mt-1">
            Live company structure, departments, heads, and reporting lines across Zivic Nexus.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {data?.isAdmin && (
            <Link
              href="/admin/org"
              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-2 text-xs font-medium hover:bg-muted transition-colors"
            >
              <Settings2 className="h-3.5 w-3.5" />
              Manage Departments
            </Link>
          )}
          <button
            type="button"
            onClick={loadHierarchy}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3.5 py-2 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-60 transition-colors"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Stats + Search Bar */}
      <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
        <div className="flex items-center gap-3 flex-wrap">
          <div className="rounded-xl border border-border bg-card px-3.5 py-2 text-xs">
            <span className="text-muted-foreground">Team Size: </span>
            <span className="font-semibold text-foreground">{data?.stats.totalPeople ?? "—"}</span>
          </div>
          <div className="rounded-xl border border-border bg-card px-3.5 py-2 text-xs">
            <span className="text-muted-foreground">Departments: </span>
            <span className="font-semibold text-foreground">{data?.stats.totalDepartments ?? "—"}</span>
          </div>
          <div className="rounded-xl border border-border bg-card px-3.5 py-2 text-xs">
            <span className="text-muted-foreground">Leadership: </span>
            <span className="font-semibold text-foreground">{data?.stats.totalLeaders ?? "—"}</span>
          </div>
        </div>

        <div className="relative w-full md:w-72">
          <Search className="h-4 w-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Search name, role, or department..."
            className="w-full rounded-xl border border-border bg-card pl-9 pr-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
          />
        </div>
      </div>

      {/* Admin Tip for Lark Live Auto-Sync */}
      {data?.isAdmin && data.source === "supabase" && data.larkSyncNote && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-200/90 flex items-start gap-2.5">
          <Sparkles className="h-4 w-4 text-amber-400 shrink-0 mt-0.5" />
          <div>
            <span className="font-semibold text-amber-300">Auto-Sync with Lark Available: </span>
            Currently showing live departments &amp; staff from your HR Portal database. To mirror your
            Lark Organization tree automatically, enable{" "}
            <code className="px-1.5 py-0.5 rounded bg-black/30 text-amber-200">
              contact:contact.base:readonly
            </code>{" "}
            in Lark Developer Console and publish a new version.
          </div>
        </div>
      )}

      {/* Loading / Error */}
      {loading && !data && (
        <div className="rounded-2xl border border-border bg-card p-12 text-center text-sm text-muted-foreground">
          Loading live organization hierarchy...
        </div>
      )}

      {error && (
        <div className="rounded-2xl border border-destructive/40 bg-destructive/10 p-6 text-sm text-destructive">
          {error}
        </div>
      )}

      {/* Visual Tree */}
      {data && (
        <div className="flex flex-col items-center">
          {/* LEVEL 1: Root / Leadership */}
          <div className="w-full max-w-3xl flex flex-col items-center">
            <div className="inline-flex items-center gap-2 rounded-full border border-orange-500/40 bg-gradient-to-r from-orange-500/15 to-red-500/15 px-4 py-1.5 text-xs font-semibold text-orange-300 mb-3">
              <Crown className="h-3.5 w-3.5 text-orange-400" />
              {data.rootName} — Executive Leadership
            </div>

            {filteredLeaders.length > 0 ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 w-full justify-center">
                {filteredLeaders.map(leader => (
                  <div
                    key={leader.id}
                    className="flex items-center gap-3.5 rounded-2xl border-2 border-orange-500/35 bg-card p-4 shadow-md"
                  >
                    <Avatar person={leader} size="lg" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <h2 className="font-bold text-base text-foreground truncate">{leader.name}</h2>
                      </div>
                      <p className="text-xs font-medium text-orange-400 truncate">{leader.title}</p>
                      {leader.email && (
                        <p className="text-xs text-muted-foreground truncate mt-0.5">{leader.email}</p>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="rounded-xl border border-border bg-card px-5 py-3 text-xs text-muted-foreground">
                No matching leadership entries.
              </div>
            )}
          </div>

          {/* Vertical Connector Line from Leadership to Departments */}
          {data.departments.length > 0 && (
            <div className="flex flex-col items-center w-full my-1">
              <div className="h-7 w-0.5 bg-border" />
              <div className="h-0.5 w-3/4 max-w-4xl bg-border" />
              <div className="h-4 w-0.5 bg-border" />
            </div>
          )}

          {/* LEVEL 2: Departments Grid */}
          {data.departments.length > 0 ? (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5 w-full mt-2">
              {data.departments.map(dept => (
                <DepartmentBranch key={dept.id} dept={dept} searchQuery={search} />
              ))}
            </div>
          ) : (
            <div className="w-full max-w-xl mt-6 rounded-2xl border border-dashed border-border bg-card/50 p-8 text-center">
              <Building2 className="h-8 w-8 text-muted-foreground mx-auto mb-2" />
              <h3 className="font-semibold text-sm">No Departments Created Yet</h3>
              <p className="text-xs text-muted-foreground mt-1">
                Create departments (e.g., Human Resources, Engineering, Sales) and assign a Department Head to see your full company tree here.
              </p>
              {data.isAdmin && (
                <Link
                  href="/admin/org"
                  className="inline-flex items-center gap-1.5 mt-4 rounded-lg bg-primary px-4 py-2 text-xs font-medium text-primary-foreground hover:bg-primary/90"
                >
                  <Settings2 className="h-3.5 w-3.5" /> Create First Department
                </Link>
              )}
            </div>
          )}

          {/* Unassigned Members */}
          {filteredUnassigned.length > 0 && (
            <div className="w-full mt-8 rounded-2xl border border-border/70 bg-card/70 p-5">
              <div className="flex items-center justify-between gap-2 mb-3">
                <div className="flex items-center gap-2">
                  <UserCircle2 className="h-4 w-4 text-muted-foreground" />
                  <h3 className="font-semibold text-sm">
                    General Team / Unassigned Department ({filteredUnassigned.length})
                  </h3>
                </div>
                {data.isAdmin && (
                  <Link href="/directory" className="text-xs text-primary hover:underline">
                    View Directory →
                  </Link>
                )}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {filteredUnassigned.map(person => (
                  <PersonRow key={person.id} person={person} compact />
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
