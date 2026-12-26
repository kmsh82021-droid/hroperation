"use client"

import { useEffect, useState, useMemo, useCallback } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useAuth } from "@/lib/providers"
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
  Shield,
  SlidersHorizontal,
  ArrowUpCircle,
  ArrowDownCircle,
  GitBranch,
} from "lucide-react"
import { toast } from "sonner"
import { UserInspectorDrawer, type InspectorTarget } from "@/components/users/user-inspector-drawer"

interface OrgPerson {
  id: string
  portalUserId: string | null
  larkOpenId: string | null
  name: string
  email: string
  title: string
  roles: string[]
  accessLevel: string
  accessLabel: string
  accessBadgeClass: string
  isPortalRegistered: boolean
  isActive: boolean
  avatarUrl: string | null
  departmentId: string | null
  departmentName: string | null
  managerId: string | null
  isDepartmentHead: boolean
  isLeadership: boolean
  hierarchyLevel?: number
  hierarchyBadge?: string
  canPromoteToLevel?: number | null
  canDemoteToLevel?: number | null
  canAssignManager?: boolean
  eligibleManagers?: Array<{ id: string; name: string; badge: string }>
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
  source: "lark" | "lark_merged" | "supabase"
  rootName: string
  isAdmin: boolean
  canSeeInactive: boolean
  statusFilter: "all" | "active" | "inactive"
  leaders: OrgPerson[]
  departments: OrgDepartmentNode[]
  unassigned: OrgPerson[]
  stats: {
    totalPeople: number
    activeCount: number
    inactiveCount: number
    totalDepartments: number
    totalLeaders: number
  }
  larkSyncNote: string | null
}

function Avatar({ person, size = "md" }: { person: OrgPerson; size?: "sm" | "md" | "lg" }) {
  const initials =
    person.name
      .split(/\s+/)
      .map(w => w[0])
      .filter(Boolean)
      .slice(0, 2)
      .join("")
      .toUpperCase() || "?"

  const dims =
    size === "lg" ? "h-12 w-12 text-base" : size === "sm" ? "h-8 w-8 text-xs" : "h-10 w-10 text-sm"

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

function PersonRow({
  person,
  compact = false,
  onSelect,
  onHierarchyUpdated,
}: {
  person: OrgPerson
  compact?: boolean
  onSelect: (p: OrgPerson) => void
  onHierarchyUpdated?: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [editingMgr, setEditingMgr] = useState(false)
  const [nextMgrId, setNextMgrId] = useState(person.managerId ?? "")

  const handleLevelChange = async (desiredLevel: number) => {
    if (!person.portalUserId || busy) return
    setBusy(true)
    try {
      const res = await fetch("/api/hierarchy/promote", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetUserId: person.portalUserId, desiredLevel }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json.error || "Could not update hierarchy level")
      toast.success(`${person.name} is now ${desiredLevel === 0 ? "IC" : `L${desiredLevel}`}`)
      onHierarchyUpdated?.()
    } catch (err: any) {
      toast.error(err?.message || "Hierarchy update failed")
    } finally {
      setBusy(false)
    }
  }

  const handleReassignManager = async (managerId: string) => {
    if (!person.portalUserId || !managerId || busy) return
    setBusy(true)
    try {
      const res = await fetch("/api/hierarchy/reporting", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetUserId: person.portalUserId, managerId }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json.error || "Could not update reporting line")
      toast.success(`Updated reporting manager for ${person.name}`)
      setEditingMgr(false)
      onHierarchyUpdated?.()
    } catch (err: any) {
      toast.error(err?.message || "Reporting update failed")
    } finally {
      setBusy(false)
    }
  }

  const levelBadge = person.hierarchyBadge || (person.isLeadership ? "Founder" : "IC")
  const hasQuickActions =
    person.portalUserId &&
    (person.canPromoteToLevel != null || person.canDemoteToLevel != null || person.canAssignManager)

  return (
    <div
      className={`w-full rounded-xl border bg-background/70 ${
        compact ? "px-3 py-2" : "px-3.5 py-2.5"
      } ${
        !person.isActive
          ? "border-amber-500/40 opacity-85"
          : "border-border/60 hover:border-primary/50"
      } transition-all`}
    >
      <button
        type="button"
        onClick={() => onSelect(person)}
        className="w-full text-left flex items-center gap-3 cursor-pointer group"
      >
        <Avatar person={person} size={compact ? "sm" : "md"} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="font-semibold text-sm text-foreground truncate group-hover:text-primary transition-colors">
              {person.name}
            </span>
            <span
              className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[10px] font-mono font-bold ${
                (person.hierarchyLevel ?? 0) >= 99
                  ? "border-orange-500/40 bg-orange-500/15 text-orange-400"
                  : (person.hierarchyLevel ?? 0) >= 1
                  ? "border-indigo-500/40 bg-indigo-500/15 text-indigo-300"
                  : "border-border bg-muted text-muted-foreground"
              }`}
            >
              {levelBadge}
            </span>
            {person.accessLabel && (
              <span
                className={`inline-flex items-center gap-0.5 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${person.accessBadgeClass}`}
              >
                <Shield className="h-2.5 w-2.5" />
                {person.accessLabel}
              </span>
            )}
            {person.isDepartmentHead && (
              <span className="inline-flex items-center gap-1 rounded-full bg-indigo-500/15 px-2 py-0.5 text-[10px] font-semibold text-indigo-400 border border-indigo-500/30">
                <Crown className="h-2.5 w-2.5" /> Head
              </span>
            )}
            {!person.isActive && (
              <span className="inline-flex items-center rounded-full bg-amber-500/20 px-2 py-0.5 text-[10px] font-semibold text-amber-500 border border-amber-500/35">
                Pending / Inactive
              </span>
            )}
            {!person.isPortalRegistered && (
              <span className="inline-flex items-center rounded-full bg-sky-500/15 px-2 py-0.5 text-[10px] font-semibold text-sky-400 border border-sky-500/30">
                Lark Only
              </span>
            )}
          </div>
          <p className="text-xs text-muted-foreground truncate">{person.title}</p>
          {person.email && (
            <div className="inline-flex items-center gap-1 text-[11px] text-muted-foreground/80 truncate max-w-full mt-0.5">
              <Mail className="h-3 w-3 shrink-0" />
              <span className="truncate">{person.email}</span>
            </div>
          )}
        </div>
        <SlidersHorizontal className="h-3.5 w-3.5 text-muted-foreground/50 group-hover:text-primary shrink-0 transition-colors" />
      </button>

      {hasQuickActions && (
        <div className="mt-2 pt-2 border-t border-border/50 flex flex-wrap items-center gap-1.5">
          {person.canPromoteToLevel != null && (
            <button
              type="button"
              disabled={busy}
              onClick={() => handleLevelChange(person.canPromoteToLevel!)}
              className="inline-flex items-center gap-1 rounded-lg border border-indigo-500/35 bg-indigo-500/10 hover:bg-indigo-500/20 px-2 py-0.5 text-[10px] font-bold text-indigo-300 cursor-pointer disabled:opacity-50"
            >
              <ArrowUpCircle className="h-3 w-3" />
              Promote to L{person.canPromoteToLevel}
            </button>
          )}
          {person.canDemoteToLevel != null && (
            <button
              type="button"
              disabled={busy}
              onClick={() => handleLevelChange(person.canDemoteToLevel!)}
              className="inline-flex items-center gap-1 rounded-lg border border-border bg-muted/50 hover:bg-muted px-2 py-0.5 text-[10px] font-semibold text-muted-foreground cursor-pointer disabled:opacity-50"
            >
              <ArrowDownCircle className="h-3 w-3" />
              Set {person.canDemoteToLevel === 0 ? "IC" : `L${person.canDemoteToLevel}`}
            </button>
          )}
          {person.canAssignManager && (
            <button
              type="button"
              onClick={() => {
                setNextMgrId(person.managerId ?? person.eligibleManagers?.[0]?.id ?? "")
                setEditingMgr(v => !v)
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-border bg-background hover:bg-muted px-2 py-0.5 text-[10px] font-semibold text-foreground cursor-pointer"
            >
              <GitBranch className="h-3 w-3 text-primary" />
              Reports To
            </button>
          )}
          {editingMgr && person.eligibleManagers && person.eligibleManagers.length > 0 && (
            <div className="w-full flex items-center gap-1.5 mt-1">
              <select
                value={nextMgrId}
                onChange={e => setNextMgrId(e.target.value)}
                className="flex-1 h-7 rounded-lg border border-input bg-background px-2 text-[11px] text-foreground"
              >
                {person.eligibleManagers.map(m => (
                  <option key={m.id} value={m.id}>
                    {m.name} ({m.badge})
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={busy || !nextMgrId}
                onClick={() => handleReassignManager(nextMgrId)}
                className="h-7 rounded-lg bg-primary px-2.5 text-[11px] font-bold text-primary-foreground disabled:opacity-50 cursor-pointer"
              >
                Save
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function OrgTreeBranch({
  person,
  reportsByManager,
  onSelectPerson,
  onHierarchyUpdated,
  visited = new Set<string>(),
  depth = 0,
}: {
  person: OrgPerson
  reportsByManager: Map<string, OrgPerson[]>
  onSelectPerson: (p: OrgPerson) => void
  onHierarchyUpdated?: () => void
  visited?: Set<string>
  depth?: number
}) {
  const nextVisited = new Set(visited)
  nextVisited.add(person.id)
  const children = (reportsByManager.get(person.id) ?? []).filter(c => !nextVisited.has(c.id))

  return (
    <div className="space-y-1.5">
      <PersonRow
        person={person}
        compact={depth > 0}
        onSelect={onSelectPerson}
        onHierarchyUpdated={onHierarchyUpdated}
      />
      {children.length > 0 && (
        <div className="pl-5 border-l-2 border-border/60 ml-4 space-y-1.5">
          {children.map(child => (
            <OrgTreeBranch
              key={child.id}
              person={child}
              reportsByManager={reportsByManager}
              onSelectPerson={onSelectPerson}
              onHierarchyUpdated={onHierarchyUpdated}
              visited={nextVisited}
              depth={depth + 1}
            />
          ))}
        </div>
      )}
    </div>
  )
}

function DepartmentBranch({
  dept,
  searchQuery,
  depth = 0,
  onSelectPerson,
  onHierarchyUpdated,
}: {
  dept: OrgDepartmentNode
  searchQuery: string
  depth?: number
  onSelectPerson: (p: OrgPerson) => void
  onHierarchyUpdated?: () => void
}) {
  const [expanded, setExpanded] = useState(true)

  const q = searchQuery.trim().toLowerCase()
  const matchesPerson = (p: OrgPerson) =>
    !q ||
    p.name.toLowerCase().includes(q) ||
    p.email.toLowerCase().includes(q) ||
    p.title.toLowerCase().includes(q) ||
    p.accessLabel.toLowerCase().includes(q) ||
    (p.hierarchyBadge || "").toLowerCase().includes(q)

  const deptNameMatches = !q || dept.name.toLowerCase().includes(q)
  const allDeptPeople = [...(dept.head ? [dept.head] : []), ...dept.members]
  const peopleById = new Map(allDeptPeople.map(p => [p.id, p]))

  // Retain full ancestor paths for any nested person matching search query
  const visibleIds = new Set<string>()
  for (const p of allDeptPeople) {
    if (deptNameMatches || matchesPerson(p)) {
      visibleIds.add(p.id)
      let cursor = p.managerId
      const seen = new Set<string>([p.id])
      while (cursor && peopleById.has(cursor) && !seen.has(cursor)) {
        seen.add(cursor)
        visibleIds.add(cursor)
        cursor = peopleById.get(cursor)?.managerId ?? null
      }
    }
  }

  const visiblePeople = allDeptPeople.filter(p => visibleIds.has(p.id))
  const reportsByManager = new Map<string, OrgPerson[]>()
  const rootPeople: OrgPerson[] = []
  for (const p of visiblePeople) {
    if (p.managerId && visibleIds.has(p.managerId)) {
      const list = reportsByManager.get(p.managerId) ?? []
      list.push(p)
      reportsByManager.set(p.managerId, list)
    } else {
      rootPeople.push(p)
    }
  }
  rootPeople.sort((a, b) => (b.hierarchyLevel ?? 0) - (a.hierarchyLevel ?? 0) || a.name.localeCompare(b.name))
  for (const list of reportsByManager.values()) {
    list.sort((a, b) => (b.hierarchyLevel ?? 0) - (a.hierarchyLevel ?? 0) || a.name.localeCompare(b.name))
  }

  // Compute level distribution summary (e.g. "1 L3 · 3 L2 · 4 L1 · 2 IC")
  const levelCounts = new Map<number, number>()
  for (const p of allDeptPeople) {
    const lvl = p.hierarchyLevel ?? 0
    levelCounts.set(lvl, (levelCounts.get(lvl) ?? 0) + 1)
  }
  const levelSummaryParts = Array.from(levelCounts.entries())
    .sort((a, b) => b[0] - a[0])
    .map(([lvl, cnt]) => `${cnt} ${lvl <= 0 ? "IC" : `L${lvl}`}`)

  const totalCount = allDeptPeople.length

  if (q && !deptNameMatches && visiblePeople.length === 0 && dept.subDepartments.length === 0) {
    return null
  }

  return (
    <div className={`flex flex-col ${depth > 0 ? "mt-3 pl-4 border-l-2 border-border/60" : ""}`}>
      <div className="rounded-2xl border border-border/80 bg-card/90 shadow-sm overflow-hidden">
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
              <p className="text-[11px] text-muted-foreground truncate">
                {levelSummaryParts.length > 0 ? levelSummaryParts.join(" · ") : dept.description || "Empty department"}
              </p>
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

        {expanded && (
          <div className="p-4 space-y-3">
            {rootPeople.length > 0 ? (
              <div className="space-y-2">
                {rootPeople.map(person => (
                  <OrgTreeBranch
                    key={person.id}
                    person={person}
                    reportsByManager={reportsByManager}
                    onSelectPerson={onSelectPerson}
                    onHierarchyUpdated={onHierarchyUpdated}
                  />
                ))}
              </div>
            ) : (
              dept.subDepartments.length === 0 && (
                <p className="text-xs text-muted-foreground italic py-1">
                  No members assigned to this department yet.
                </p>
              )
            )}

            {dept.subDepartments.length > 0 && (
              <div className="pt-1 space-y-2">
                {dept.subDepartments.map(sub => (
                  <DepartmentBranch
                    key={sub.id}
                    dept={sub}
                    searchQuery={searchQuery}
                    depth={depth + 1}
                    onSelectPerson={onSelectPerson}
                    onHierarchyUpdated={onHierarchyUpdated}
                  />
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
  const router = useRouter()
  const { accessLevel } = useAuth()
  const [data, setData] = useState<HierarchyPayload | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [search, setSearch] = useState("")
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "inactive">("all")
  const [inspectTarget, setInspectTarget] = useState<InspectorTarget | null>(null)

  const loadHierarchy = useCallback(async (status: "all" | "active" | "inactive" = statusFilter) => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch(`/api/hierarchy?status=${status}`, { cache: "no-store" })
      if (!res.ok) throw new Error("Failed to load organization hierarchy")
      const json = (await res.json()) as HierarchyPayload
      setData(json)
    } catch (err: any) {
      setError(err?.message || "Could not load org hierarchy")
    } finally {
      setLoading(false)
    }
  }, [statusFilter])

  useEffect(() => {
    if (accessLevel === "intern") {
      router.replace("/")
      return
    }
    loadHierarchy(statusFilter)
  }, [accessLevel, router, statusFilter, loadHierarchy])

  const openPerson = (p: OrgPerson) => {
    setInspectTarget({
      userId: p.portalUserId,
      email: p.email,
      name: p.name,
    })
  }

  const filteredLeaders = useMemo(() => {
    if (!data) return []
    const q = search.trim().toLowerCase()
    if (!q) return data.leaders
    return data.leaders.filter(
      l =>
        l.name.toLowerCase().includes(q) ||
        l.email.toLowerCase().includes(q) ||
        l.title.toLowerCase().includes(q) ||
        l.accessLabel.toLowerCase().includes(q)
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
        u.title.toLowerCase().includes(q) ||
        u.accessLabel.toLowerCase().includes(q)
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
                  data.source === "lark" || data.source === "lark_merged"
                    ? "bg-emerald-500/15 text-emerald-400 border-emerald-500/30"
                    : "bg-blue-500/15 text-blue-400 border-blue-500/30"
                }`}
              >
                {data.source === "lark" || data.source === "lark_merged" ? (
                  <>
                    <Sparkles className="h-3 w-3" /> Lark + Portal Synced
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
            Click any person in the org chart to expand their full card, inspect details, and assign portal access levels.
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
            onClick={() => loadHierarchy(statusFilter)}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3.5 py-2 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-60 transition-colors"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Stats + Filter Pills + Search */}
      <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 flex-wrap">
          <div className="rounded-xl border border-border bg-card px-3.5 py-2 text-xs">
            <span className="text-muted-foreground">Showing: </span>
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

          {data?.canSeeInactive && (
            <div className="flex items-center gap-1.5 ml-1">
              {(
                [
                  { id: "all" as const, label: `All Staff (${(data.stats.activeCount ?? 0) + (data.stats.inactiveCount ?? 0)})` },
                  { id: "active" as const, label: `Active (${data.stats.activeCount ?? 0})` },
                  { id: "inactive" as const, label: `Pending / Inactive (${data.stats.inactiveCount ?? 0})` },
                ] as const
              ).map(pill => (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => setStatusFilter(pill.id)}
                  className={`rounded-full px-3 py-1 text-xs font-semibold border transition-colors ${
                    statusFilter === pill.id
                      ? "bg-primary text-primary-foreground border-primary"
                      : "bg-card text-muted-foreground border-border hover:text-foreground"
                  }`}
                >
                  {pill.label}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="relative w-full lg:w-72">
          <Search className="h-4 w-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Search name, access tier, or dept..."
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
            {data.larkSyncNote}
          </div>
        </div>
      )}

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
                  <button
                    key={leader.id}
                    type="button"
                    onClick={() => openPerson(leader)}
                    className="text-left flex items-center gap-3.5 rounded-2xl border-2 border-orange-500/35 bg-card p-4 shadow-md hover:border-orange-500 hover:shadow-lg transition-all cursor-pointer group"
                  >
                    <Avatar person={leader} size="lg" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h2 className="font-bold text-base text-foreground truncate group-hover:text-primary">
                          {leader.name}
                        </h2>
                        <span
                          className={`inline-flex items-center gap-0.5 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${leader.accessBadgeClass}`}
                        >
                          {leader.accessLabel}
                        </span>
                      </div>
                      <p className="text-xs font-medium text-orange-400 truncate">{leader.title}</p>
                      {leader.email && (
                        <p className="text-xs text-muted-foreground truncate mt-0.5">{leader.email}</p>
                      )}
                    </div>
                    <SlidersHorizontal className="h-4 w-4 text-muted-foreground/50 group-hover:text-primary shrink-0" />
                  </button>
                ))}
              </div>
            ) : (
              <div className="rounded-xl border border-border bg-card px-5 py-3 text-xs text-muted-foreground">
                No matching leadership entries.
              </div>
            )}
          </div>

          {/* Vertical Connector Line */}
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
                <DepartmentBranch
                  key={dept.id}
                  dept={dept}
                  searchQuery={search}
                  onSelectPerson={openPerson}
                  onHierarchyUpdated={() => loadHierarchy(statusFilter)}
                />
              ))}
            </div>
          ) : (
            <div className="w-full max-w-xl mt-6 rounded-2xl border border-dashed border-border bg-card/50 p-8 text-center">
              <Building2 className="h-8 w-8 text-muted-foreground mx-auto mb-2" />
              <h3 className="font-semibold text-sm">No Departments Created Yet</h3>
              <p className="text-xs text-muted-foreground mt-1">
                Create departments (e.g., Human Resources, Engineering, Sales) and assign a Department Head to organize your company tree.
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

          {/* Unassigned / Pending Members */}
          {filteredUnassigned.length > 0 && (
            <div className="w-full mt-8 rounded-2xl border border-border/70 bg-card/70 p-5">
              <div className="flex items-center justify-between gap-2 mb-3">
                <div className="flex items-center gap-2">
                  <UserCircle2 className="h-4 w-4 text-muted-foreground" />
                  <h3 className="font-semibold text-sm">
                    General Team / Unassigned Department ({filteredUnassigned.length})
                  </h3>
                </div>
                <Link href="/directory" className="text-xs text-primary hover:underline">
                  View Directory →
                </Link>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {filteredUnassigned.map(person => (
                  <PersonRow key={person.id} person={person} compact onSelect={openPerson} />
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Expandable User Inspector & Access Control Drawer */}
      <UserInspectorDrawer
        target={inspectTarget}
        onClose={() => setInspectTarget(null)}
        onUpdated={() => loadHierarchy(statusFilter)}
      />
    </div>
  )
}
