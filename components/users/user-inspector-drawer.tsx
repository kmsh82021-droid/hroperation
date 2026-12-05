"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import {
  X,
  Shield,
  ShieldCheck,
  ShieldAlert,
  UserCheck,
  UserX,
  Lock,
  CheckCircle2,
  XCircle,
  Building2,
  Mail,
  Phone,
  Calendar,
  Briefcase,
  Clock,
  FileCheck2,
  Trash2,
  RefreshCw,
  ExternalLink,
  IndianRupee,
  Users,
  ScanFace,
  MapPin,
  Sparkles,
  CheckSquare,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { toast } from "sonner"
import {
  ACCESS_LEVELS,
  ACCESS_TIER_DEFINITIONS,
  GRANULAR_PERMISSIONS,
  PERMISSION_DEFINITIONS,
  type AccessLevel,
  type GranularPermission,
} from "@/lib/rbac"
import { computeAttendanceNineHourSummary, formatIstTimeShort } from "@/lib/attendance-hours"

export interface InspectorTarget {
  userId?: string | null
  email?: string | null
  name?: string | null
}

interface InspectPayload {
  isPortalRegistered: boolean
  user: {
    id: string | null
    employeeId?: string | null
    email: string
    fullName: string
    displayName: string
    designation: string | null
    phone: string | null
    gender?: string | null
    departmentId: string | null
    departmentName: string | null
    joiningDate: string | null
    isActive: boolean
    avatarUrl: string | null
    manager: { id: string; name: string; email: string; designation: string | null } | null
    directReports: Array<{ id: string; name: string; email: string; designation: string | null; isActive: boolean }>
    schedule?: { work_days: string[]; daily_hours: number } | null
  }
  access: {
    accessLevel: AccessLevel
    label: string
    shortLabel: string
    badgeClass: string
    dbRoles: string[]
    permissions: GranularPermission[]
    scopedDepartments: string[]
    isCustomized: boolean
    isFounder: boolean
  }
  employment: {
    id: string
    roleTitle: string
    track: string
    department: string
    location: string
    duration: string
    workTimings: string
    dailyTargetHours: number
    workingDaysPerMonth: number
    noticePeriodDays: number
    joinedDate: string
    leavesTotal: number
    casualLeaves: number
    holidayLeaves: number
    medicalLeaves: number
    compensationVisible: boolean
    monthlySalary: number | null
    compensationLabel: string | null
    currency: string | null
  } | null
  attendance: Array<{
    id: string
    work_date: string
    clock_in: string | null
    clock_out: string | null
    total_hours: number | null
    status: string | null
  }>
  leaveBalances: Array<{ leave_type: string; total: number; used: number; year: number }>
  recentLeaves: Array<{
    id: string
    leave_type: string
    start_date: string
    end_date: string
    days_count: number
    status: string
    reason: string | null
  }>
  tasks: Array<{
    id: string
    title: string
    priority: string | null
    status: string | null
    due_date: string | null
  }>
  onboarding: {
    completed: boolean
    termsAcceptedAt: string | null
    isLocked: boolean
    faceEnrolled: boolean
    facePhotoPreview: string | null
    workAddress: string | null
    allowedRadiusM: number | null
    documents: Record<
      string,
      {
        uploaded: boolean
        verified: boolean
        purged: boolean
        masked_id: string | null
        verified_by?: string | null
        verified_at?: string | null
        purged_at?: string | null
        url: string | null
        name: string
      }
    > | null
    updatedAt: string | null
  } | null
  capabilities: {
    isSelf: boolean
    canViewRestrictedTabs?: boolean
    canManageAccess: boolean
    grantableTiers: AccessLevel[]
    grantablePermissions?: GranularPermission[]
    canToggleActive: boolean
    toggleActiveReason?: string | null
    canEditOrg: boolean
    canViewCompensation: boolean
    kycVisibility: "full" | "status_only" | "none"
    canVerifyKyc: boolean
    canResetFaceId: boolean
  }
  references: {
    departments: Array<{ id: string; name: string }>
    managers: Array<{ id: string; name: string; email: string; designation: string | null }>
  }
}

type DrawerTab = "overview" | "employment" | "kyc" | "access"

const DOC_LABELS: Record<string, string> = {
  aadhaar: "Aadhaar Card (Sensitive ID)",
  pan: "PAN Card (Tax ID)",
  tenth: "10th Marksheet",
  twelfth: "12th Marksheet",
  graduation: "Graduation / College ID",
  character: "Character Certificate",
}

export function UserInspectorDrawer({
  target,
  onClose,
  onUpdated,
}: {
  target: InspectorTarget | null
  onClose: () => void
  onUpdated?: () => void
}) {
  const [data, setData] = useState<InspectPayload | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [tab, setTab] = useState<DrawerTab>("overview")
  const [saving, setSaving] = useState(false)

  // Access & Org editable form state
  const [selectedLevel, setSelectedLevel] = useState<AccessLevel>("employee")
  const [selectedPerms, setSelectedPerms] = useState<GranularPermission[]>([])
  const [selectedDeptId, setSelectedDeptId] = useState<string>("")
  const [selectedManagerId, setSelectedManagerId] = useState<string>("")
  const [designation, setDesignation] = useState<string>("")
  const [isActive, setIsActive] = useState<boolean>(true)
  const [assignDob, setAssignDob] = useState<string>("")
  const [syncingLarkDepts, setSyncingLarkDepts] = useState<boolean>(false)
  const [maskedInputs, setMaskedInputs] = useState<Record<string, string>>({})

  async function fetchInspect(t: InspectorTarget) {
    setLoading(true)
    setError(null)
    try {
      const qs = new URLSearchParams()
      if (t.userId) qs.set("userId", t.userId)
      if (t.email) qs.set("email", t.email)
      const res = await fetch(`/api/users/inspect?${qs.toString()}`, { cache: "no-store" })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || "Failed to load user profile")
      const payload = json as InspectPayload
      setData(payload)
      setSelectedLevel(payload.access.accessLevel)
      setSelectedPerms(payload.access.permissions)
      setSelectedDeptId(payload.user.departmentId ?? "")
      setSelectedManagerId(payload.user.manager?.id ?? "")
      setDesignation(payload.user.designation ?? "")
      setIsActive(payload.user.isActive)
    } catch (err: any) {
      setError(err?.message || "Could not inspect user")
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (!target) {
      setData(null)
      setError(null)
      return
    }
    setTab("overview")
    fetchInspect(target)
  }, [target?.userId, target?.email])

  useEffect(() => {
    if (!target) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose()
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [target, onClose])

  const canViewRestrictedTabs = Boolean(data?.capabilities.canViewRestrictedTabs)
  const showKycTab =
    Boolean(data) &&
    canViewRestrictedTabs &&
    (data!.capabilities.kycVisibility !== "none" || data!.capabilities.canResetFaceId)
  const showAccessTab =
    Boolean(data) &&
    canViewRestrictedTabs &&
    (data!.capabilities.canManageAccess || data!.capabilities.canEditOrg || data!.capabilities.canToggleActive)

  useEffect(() => {
    if ((tab === "kyc" && !showKycTab) || (tab === "access" && !showAccessTab)) {
      setTab("overview")
    }
  }, [tab, showKycTab, showAccessTab])

  if (!target) return null

  const handleSelectTier = (lvl: AccessLevel) => {
    setSelectedLevel(lvl)
    const allowedPerms = data?.capabilities.grantablePermissions
    const defaults = [...ACCESS_TIER_DEFINITIONS[lvl].defaultPermissions]
    setSelectedPerms(
      allowedPerms ? defaults.filter(p => allowedPerms.includes(p)) : defaults
    )
  }

  const togglePerm = (perm: GranularPermission) => {
    setSelectedPerms(prev =>
      prev.includes(perm) ? prev.filter(p => p !== perm) : [...prev, perm]
    )
  }

  const handleSaveAccessAndOrg = async () => {
    if (!data) return
    setSaving(true)
    try {
      const payload: Record<string, unknown> = {
        userId: data.user.id,
        email: data.user.email,
        fullName: data.user.fullName,
      }
      if (data.capabilities.canManageAccess) {
        payload.accessLevel = selectedLevel
        const grantablePerms = data.capabilities.grantablePermissions
        payload.permissions = grantablePerms
          ? selectedPerms.filter(p => grantablePerms.includes(p))
          : selectedPerms
      }
      if (data.capabilities.canEditOrg) {
        payload.departmentId = selectedDeptId || null
        payload.managerId = selectedManagerId || null
        payload.designation = designation.trim() || null
      }
      if (data.capabilities.canToggleActive) {
        payload.isActive = isActive
      }

      const res = await fetch("/api/users/access", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || "Failed to update access")

      toast.success(
        data.isPortalRegistered
          ? "Access level & profile settings saved (logged to Audit Trail)"
          : "User pre-provisioned & access level saved"
      )
      await fetchInspect({ userId: json.userId ?? data.user.id, email: data.user.email })
      onUpdated?.()
    } catch (err: any) {
      toast.error(err?.message || "Failed to save changes")
    } finally {
      setSaving(false)
    }
  }

  const handleResetFaceId = async () => {
    if (!data?.user.id) return
    if (!confirm(`Reset Face ID & work location lock for ${data.user.displayName}? They will need to re-enroll.`)) {
      return
    }
    setSaving(true)
    try {
      const res = await fetch("/api/users/access", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: data.user.id, resetFaceId: true }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || "Failed to reset Face ID")
      toast.success("Face ID reset & logged to Audit Trail")
      await fetchInspect({ userId: data.user.id, email: data.user.email })
      onUpdated?.()
    } catch (err: any) {
      toast.error(err?.message || "Reset failed")
    } finally {
      setSaving(false)
    }
  }

  const handleAssignEmployeeId = async () => {
    if (!data?.user.email || !assignDob.trim()) {
      toast.error("Please select a valid Date of Birth first.")
      return
    }
    setSaving(true)
    try {
      const res = await fetch("/api/users/access", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userId: data.user.id,
          email: data.user.email,
          fullName: data.user.fullName,
          assignEmployeeIdDob: assignDob.trim(),
        }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || "Could not assign Employee ID")
      toast.success(`Assigned unique Employee ID: ${json.employeeId}`)
      setAssignDob("")
      await fetchInspect({ userId: json.userId ?? data.user.id, email: data.user.email })
      onUpdated?.()
    } catch (err: any) {
      toast.error(err?.message || "Assignment failed")
    } finally {
      setSaving(false)
    }
  }

  const handleSyncLarkDepartments = async () => {
    setSyncingLarkDepts(true)
    try {
      const res = await fetch("/api/admin/org/sync-lark", { method: "POST" })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json.error || "Could not sync departments from Lark")
      toast.success(
        json.addedCount > 0
          ? `Synced ${json.addedCount} new department(s) from Lark`
          : `Departments are up to date (${(json.departments ?? []).length} total)`
      )
      if (Array.isArray(json.departments)) {
        setData(prev =>
          prev
            ? {
                ...prev,
                references: {
                  ...prev.references,
                  departments: json.departments,
                },
              }
            : prev
        )
      }
      onUpdated?.()
    } catch (err: any) {
      toast.error(err?.message || "Lark department sync failed")
    } finally {
      setSyncingLarkDepts(false)
    }
  }

  const handleKycAction = async (docType: string, action: "verify_and_purge" | "verify") => {
    if (!data?.user.id) return
    const maskedId = maskedInputs[docType]?.trim() || ""
    if (
      action === "verify_and_purge" &&
      !confirm(
        `Verify and permanently PURGE raw ${docType.toUpperCase()} file from CDN? Only masked reference (${maskedId || "XXXX"}) and verification timestamp will be retained per Zivic Nexus Privacy Policy §5(b).`
      )
    ) {
      return
    }
    setSaving(true)
    try {
      const res = await fetch("/api/users/access", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userId: data.user.id,
          kycAction: { docType, action, maskedId },
        }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || "KYC action failed")
      toast.success(
        action === "verify_and_purge"
          ? `${docType.toUpperCase()} verified & raw file purged`
          : `${docType.toUpperCase()} marked verified`
      )
      await fetchInspect({ userId: data.user.id, email: data.user.email })
      onUpdated?.()
    } catch (err: any) {
      toast.error(err?.message || "KYC update failed")
    } finally {
      setSaving(false)
    }
  }

  const previewTier = ACCESS_TIER_DEFINITIONS[selectedLevel]

  const displayName = data?.user.displayName || target.name || target.email || "Staff Member"
  const initials = displayName
    .split(/\s+/)
    .map(w => w[0])
    .filter(Boolean)
    .slice(0, 2)
    .join("")
    .toUpperCase() || "?"

  return (
    <div className="fixed inset-0 z-[70] flex justify-end bg-black/55 backdrop-blur-xs animate-in fade-in duration-150">
      <div className="flex-1" onClick={onClose} />
      <div className="relative w-full max-w-2xl h-full bg-card border-l border-border shadow-2xl flex flex-col overflow-hidden animate-in slide-in-from-right duration-200">
        {/* Top Header */}
        <div className="flex items-start justify-between gap-4 px-5 py-4 border-b border-border bg-muted/20 shrink-0">
          <div className="flex items-center gap-3.5 min-w-0">
            {data?.user.avatarUrl ? (
              <img
                src={data.user.avatarUrl}
                alt={displayName}
                className="h-12 w-12 rounded-2xl object-cover ring-2 ring-border shrink-0"
              />
            ) : (
              <div className="h-12 w-12 rounded-2xl bg-primary/15 text-primary font-bold flex items-center justify-center text-base shrink-0">
                {initials}
              </div>
            )}
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-base font-bold text-foreground truncate">{displayName}</h2>
                {data && (
                  <span
                    className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold ${data.access.badgeClass}`}
                  >
                    {data.access.shortLabel}
                  </span>
                )}
                {data && (
                  data.user.employeeId ? (
                    <span className="inline-flex items-center rounded-full border border-indigo-500/40 bg-indigo-500/15 px-2 py-0.5 text-[10px] font-mono font-bold text-indigo-300">
                      ID: {data.user.employeeId}
                    </span>
                  ) : (
                    <span className="inline-flex items-center rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-semibold text-amber-400">
                      ID: Not Assigned
                    </span>
                  )
                )}
                {data && !data.isPortalRegistered && (
                  <Badge variant="outline" className="text-[10px] border-amber-500/40 text-amber-500">
                    Not Provisioned Yet
                  </Badge>
                )}
                {data && data.isPortalRegistered && !data.user.isActive && (
                  <Badge variant="destructive" className="text-[10px]">
                    Pending / Inactive
                  </Badge>
                )}
              </div>
              <p className="text-xs text-muted-foreground truncate mt-0.5">
                {data?.user.designation || data?.access.label || "Team Member"}
                {data?.user.departmentName ? ` · ${data.user.departmentName}` : ""}
              </p>
              <p className="text-[11px] text-muted-foreground truncate">{data?.user.email || target.email}</p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {data?.user.id && (
              <Link
                href={`/directory/${data.user.id}`}
                className="inline-flex items-center gap-1 rounded-xl border border-border bg-background px-2.5 py-1.5 text-[11px] font-medium text-muted-foreground hover:text-foreground transition-colors"
                title="Open full profile page"
              >
                <ExternalLink className="h-3 w-3" />
                Full Page
              </Link>
            )}
            <button
              type="button"
              onClick={onClose}
              className="h-8 w-8 rounded-xl flex items-center justify-center text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
              aria-label="Close inspector"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="flex items-center gap-1 px-4 border-b border-border bg-card shrink-0 overflow-x-auto">
          {(
            [
              { id: "overview" as DrawerTab, label: "Overview", icon: Users, show: true },
              { id: "employment" as DrawerTab, label: "Employment & Activity", icon: Briefcase, show: true },
              { id: "kyc" as DrawerTab, label: "Onboarding & KYC", icon: ScanFace, show: showKycTab },
              { id: "access" as DrawerTab, label: "Portal Access & Roles", icon: Shield, show: showAccessTab },
            ] as const
          )
            .filter(t => t.show)
            .map(t => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`flex items-center gap-1.5 px-3 py-3 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap -mb-px ${
                  tab === t.id
                    ? "border-primary text-primary"
                    : "border-transparent text-muted-foreground hover:text-foreground"
                }`}
              >
                <t.icon className="h-3.5 w-3.5" />
                {t.label}
              </button>
            ))}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {loading && !data && (
            <div className="py-16 text-center text-sm text-muted-foreground flex flex-col items-center gap-2">
              <RefreshCw className="h-5 w-5 animate-spin text-primary" />
              Loading employee record & access matrix…
            </div>
          )}

          {error && (
            <div className="rounded-2xl border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive">
              {error}
            </div>
          )}

          {data && tab === "overview" && (
            <div className="space-y-5">
              {/* Quick activation banner for pending/inactive staff */}
              {data.isPortalRegistered && !data.user.isActive && data.capabilities.canToggleActive && (
                <div className="rounded-2xl border border-amber-500/35 bg-amber-500/10 p-4 flex items-center justify-between gap-3">
                  <div>
                    <p className="text-xs font-bold text-amber-500">Account Pending Activation</p>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      This staff member is currently inactive and cannot sign in until activated.
                    </p>
                  </div>
                  <Button
                    size="sm"
                    disabled={saving}
                    onClick={async () => {
                      setIsActive(true)
                      setSaving(true)
                      try {
                        const res = await fetch("/api/users/access", {
                          method: "PATCH",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ userId: data.user.id, isActive: true }),
                        })
                        const json = await res.json()
                        if (!res.ok) throw new Error(json.error || "Failed to activate")
                        toast.success(`${data.user.displayName} activated`)
                        await fetchInspect({ userId: data.user.id, email: data.user.email })
                        onUpdated?.()
                      } catch (err: any) {
                        toast.error(err?.message || "Activation failed")
                      } finally {
                        setSaving(false)
                      }
                    }}
                    className="rounded-xl gap-1.5 shrink-0"
                  >
                    <UserCheck className="h-3.5 w-3.5" /> Activate Now
                  </Button>
                </div>
              )}

              {/* Employee ID Card */}
              <div className="rounded-2xl border border-indigo-500/30 bg-indigo-500/5 p-3.5 space-y-2">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-indigo-400">
                    Official Zivic Nexus Employee ID
                  </p>
                  {data.user.employeeId ? (
                    <code className="rounded-lg border border-indigo-500/40 bg-indigo-500/15 px-2.5 py-0.5 text-xs font-mono font-bold text-indigo-300">
                      {data.user.employeeId}
                    </code>
                  ) : (
                    <span className="text-[11px] text-amber-400 font-semibold">Not Assigned Yet</span>
                  )}
                </div>
                {!data.user.employeeId && data.capabilities.canEditOrg && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <input
                      type="date"
                      value={assignDob}
                      onChange={e => setAssignDob(e.target.value)}
                      max="2020-12-31"
                      min="1930-01-01"
                      className="h-8 rounded-xl border border-input bg-background px-2.5 text-xs text-foreground"
                      aria-label="Date of Birth for Employee ID"
                    />
                    <Button
                      type="button"
                      size="sm"
                      disabled={saving || !assignDob}
                      onClick={handleAssignEmployeeId}
                      className="h-8 rounded-xl text-xs bg-indigo-600 hover:bg-indigo-500 text-white"
                    >
                      Assign Unique Employee ID
                    </Button>
                  </div>
                )}
              </div>

              {/* Contact & Work Profile */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="rounded-2xl border border-border bg-muted/20 p-3.5 space-y-1">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1">
                    <Mail className="h-3 w-3" /> Email
                  </p>
                  <p className="text-xs font-medium text-foreground break-all">{data.user.email}</p>
                </div>
                <div className="rounded-2xl border border-border bg-muted/20 p-3.5 space-y-1">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1">
                    <Phone className="h-3 w-3" /> Phone
                  </p>
                  <p className="text-xs font-medium text-foreground">{data.user.phone || "—"}</p>
                </div>
                <div className="rounded-2xl border border-border bg-muted/20 p-3.5 space-y-1">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1">
                    <Building2 className="h-3 w-3" /> Department
                  </p>
                  <p className="text-xs font-medium text-foreground">
                    {data.user.departmentName || "Unassigned"}
                  </p>
                </div>
                <div className="rounded-2xl border border-border bg-muted/20 p-3.5 space-y-1">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1">
                    <Calendar className="h-3 w-3" /> Joining Date
                  </p>
                  <p className="text-xs font-medium text-foreground">{data.user.joiningDate || "—"}</p>
                </div>
              </div>

              {/* Current Access Tier Summary */}
              <div className="rounded-2xl border border-border bg-muted/20 p-4 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <ShieldCheck className="h-4 w-4 text-primary" />
                    <span className="text-xs font-bold text-foreground">Portal Access Level</span>
                  </div>
                  {showAccessTab && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setTab("access")}
                      className="h-7 text-[11px] rounded-lg"
                    >
                      Change Access →
                    </Button>
                  )}
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${data.access.badgeClass}`}>
                    {data.access.label}
                  </span>
                  {data.access.permissions.map(p => (
                    <Badge key={p} variant="secondary" className="text-[10px]">
                      {PERMISSION_DEFINITIONS[p]?.label ?? p}
                    </Badge>
                  ))}
                </div>
                <p className="text-xs text-muted-foreground">
                  {ACCESS_TIER_DEFINITIONS[data.access.accessLevel].description}
                </p>
              </div>

              {/* Reporting Line */}
              <div className="rounded-2xl border border-border bg-muted/20 p-4 space-y-3">
                <h3 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                  Reporting Line
                </h3>
                <div>
                  <p className="text-[11px] text-muted-foreground mb-1">Reports To</p>
                  {data.user.manager ? (
                    <div className="rounded-xl border border-border bg-background px-3 py-2 flex items-center justify-between">
                      <div>
                        <p className="text-xs font-semibold text-foreground">{data.user.manager.name}</p>
                        <p className="text-[11px] text-muted-foreground">
                          {data.user.manager.designation || data.user.manager.email}
                        </p>
                      </div>
                    </div>
                  ) : (
                    <p className="text-xs text-muted-foreground italic">No direct manager assigned</p>
                  )}
                </div>

                {data.user.directReports.length > 0 && (
                  <div>
                    <p className="text-[11px] text-muted-foreground mb-1.5">
                      Direct Reports ({data.user.directReports.length})
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {data.user.directReports.map(rep => (
                        <div
                          key={rep.id}
                          className="rounded-xl border border-border bg-background px-3 py-2 text-xs"
                        >
                          <p className="font-semibold text-foreground truncate">{rep.name}</p>
                          <p className="text-[11px] text-muted-foreground truncate">
                            {rep.designation || rep.email}
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Attendance Clock-In/Out & Monthly Calendar (Visible to all staff) */}
              <div className="rounded-2xl border border-border bg-muted/20 p-4 space-y-3">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                    <Clock className="h-3.5 w-3.5" /> Attendance &amp; Calendar (9h Target)
                  </h3>
                  <div className="flex items-center gap-2 text-[10px] font-semibold">
                    <span className="inline-flex items-center gap-1 text-emerald-500">
                      <span className="h-2 w-2 rounded-full bg-emerald-500" /> P (≥9h)
                    </span>
                    <span className="inline-flex items-center gap-1 text-rose-500">
                      <span className="h-2 w-2 rounded-full bg-rose-500" /> A (&lt;9h)
                    </span>
                  </div>
                </div>

                {(() => {
                  const now = new Date()
                  const year = now.getFullYear()
                  const month = now.getMonth()
                  const daysInMonth = new Date(year, month + 1, 0).getDate()
                  const firstDayMonOffset = (new Date(year, month, 1).getDay() + 6) % 7
                  const attByDate = new Map(
                    (data.attendance ?? []).map(a => [a.work_date, a])
                  )
                  const monthLabel = now.toLocaleDateString("en-IN", {
                    month: "long",
                    year: "numeric",
                  })

                  return (
                    <div className="space-y-3">
                      <p className="text-[11px] font-semibold text-foreground">{monthLabel}</p>
                      <div className="grid grid-cols-7 gap-1 text-center">
                        {["M", "T", "W", "T", "F", "S", "S"].map((d, i) => (
                          <div key={i} className="text-[10px] font-bold text-muted-foreground pb-1">
                            {d}
                          </div>
                        ))}
                        {Array.from({ length: firstDayMonOffset }).map((_, i) => (
                          <div key={`pad-${i}`} className="h-11 rounded-lg" />
                        ))}
                        {Array.from({ length: daysInMonth }, (_, i) => {
                          const dayNum = i + 1
                          const dateKey = `${year}-${String(month + 1).padStart(2, "0")}-${String(dayNum).padStart(2, "0")}`
                          const rec = attByDate.get(dateKey)
                          if (!rec || !rec.clock_in) {
                            return (
                              <div
                                key={dateKey}
                                className="h-11 rounded-lg border border-border/50 bg-background/40 flex flex-col items-center justify-center text-[10px] text-muted-foreground/60"
                              >
                                <span>{dayNum}</span>
                              </div>
                            )
                          }
                          const summary = computeAttendanceNineHourSummary(rec)
                          const inStr = formatIstTimeShort(rec.clock_in)
                          const outStr = formatIstTimeShort(rec.clock_out)
                          return (
                            <div
                              key={dateKey}
                              title={`${dateKey} · In: ${inStr} · Out: ${outStr} · ${summary.ratioLabel} (${summary.statusMark})`}
                              className={`h-11 rounded-lg border flex flex-col items-center justify-center px-0.5 ${
                                summary.isPresent
                                  ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-400"
                                  : "border-rose-500/40 bg-rose-500/10 text-rose-400"
                              }`}
                            >
                              <span className="text-[9px] font-semibold leading-none opacity-80">
                                {dayNum}
                              </span>
                              <span className="text-[10px] font-extrabold leading-tight mt-0.5">
                                {summary.ratioLabel} {summary.statusMark}
                              </span>
                            </div>
                          )
                        })}
                      </div>

                      {data.attendance.length > 0 ? (
                        <div className="space-y-1.5 pt-1 max-h-48 overflow-y-auto">
                          {data.attendance.slice(0, 10).map(att => {
                            const summary = computeAttendanceNineHourSummary(att)
                            return (
                              <div
                                key={att.id}
                                className="flex items-center justify-between gap-2 rounded-xl border border-border/60 bg-background px-3 py-1.5 text-xs"
                              >
                                <span className="font-medium text-foreground">{att.work_date}</span>
                                <span className="text-[11px] text-muted-foreground">
                                  In {formatIstTimeShort(att.clock_in)} · Out {formatIstTimeShort(att.clock_out)}
                                </span>
                                <span
                                  className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[10px] font-bold ${
                                    summary.isPresent
                                      ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-400"
                                      : "border-rose-500/40 bg-rose-500/15 text-rose-400"
                                  }`}
                                >
                                  {summary.ratioLabel} {summary.statusMark}
                                </span>
                              </div>
                            )
                          })}
                        </div>
                      ) : (
                        <p className="text-xs text-muted-foreground italic">
                          No clock-in records in the last 35 days.
                        </p>
                      )}
                    </div>
                  )
                })()}
              </div>
            </div>
          )}

          {data && tab === "employment" && (
            <div className="space-y-5">
              {/* Job Terms & Compensation */}
              <div className="rounded-2xl border border-border bg-muted/20 p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                    <Briefcase className="h-3.5 w-3.5" /> Job Terms &amp; Compensation
                  </h3>
                  {data.employment && (
                    <Badge variant="outline" className="text-[10px]">
                      {data.employment.track}
                    </Badge>
                  )}
                </div>

                {data.employment ? (
                  <>
                    <div className="grid grid-cols-2 gap-3 text-xs">
                      <div>
                        <p className="text-[10px] text-muted-foreground uppercase">Role Title</p>
                        <p className="font-semibold text-foreground">{data.employment.roleTitle}</p>
                      </div>
                      <div>
                        <p className="text-[10px] text-muted-foreground uppercase">Work Timings</p>
                        <p className="font-medium text-foreground">{data.employment.workTimings || "—"}</p>
                      </div>
                      <div>
                        <p className="text-[10px] text-muted-foreground uppercase">Target Hours / Days</p>
                        <p className="font-medium text-foreground">
                          {data.employment.dailyTargetHours}h/day · {data.employment.workingDaysPerMonth} days/mo
                        </p>
                      </div>
                      <div>
                        <p className="text-[10px] text-muted-foreground uppercase">Notice Period</p>
                        <p className="font-medium text-foreground">{data.employment.noticePeriodDays} days</p>
                      </div>
                    </div>

                    {/* Compensation Banner (Server-Masked!) */}
                    {data.employment.compensationVisible ? (
                      <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <IndianRupee className="h-4 w-4 text-emerald-500" />
                          <div>
                            <p className="text-[10px] font-bold uppercase text-emerald-500">
                              Monthly Compensation
                            </p>
                            <p className="text-sm font-bold text-foreground">
                              {data.employment.monthlySalary != null && data.employment.monthlySalary > 0
                                ? `₹${data.employment.monthlySalary.toLocaleString("en-IN")} / month`
                                : data.employment.compensationLabel || "Unpaid / Performance-based"}
                            </p>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="rounded-xl border border-border bg-background/80 p-3 flex items-center gap-2.5 text-xs text-muted-foreground">
                        <Lock className="h-4 w-4 text-amber-500 shrink-0" />
                        <span>
                          <strong className="text-foreground">Compensation Masked:</strong> Your current access level
                          does not permit viewing ₹ salary details for this account (DPDP §7(i) purpose limitation).
                        </span>
                      </div>
                    )}
                  </>
                ) : (
                  <p className="text-xs text-muted-foreground italic">
                    No active job role assignment linked yet.
                  </p>
                )}
              </div>

              {/* Leave Balances */}
              {data.leaveBalances.length > 0 && (
                <div className="rounded-2xl border border-border bg-muted/20 p-4 space-y-2.5">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                    Leave Balances ({new Date().getFullYear()})
                  </h3>
                  <div className="grid grid-cols-3 gap-2">
                    {data.leaveBalances.map(lb => (
                      <div
                        key={lb.leave_type}
                        className="rounded-xl border border-border bg-background p-2.5 text-center"
                      >
                        <p className="text-[10px] font-bold uppercase text-muted-foreground">{lb.leave_type}</p>
                        <p className="text-base font-black text-foreground mt-0.5">
                          {Math.max(0, Number(lb.total) - Number(lb.used))}
                        </p>
                        <p className="text-[10px] text-muted-foreground">
                          {lb.used} / {lb.total} used
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Recent Attendance */}
              <div className="rounded-2xl border border-border bg-muted/20 p-4 space-y-2.5">
                <h3 className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                  <Clock className="h-3.5 w-3.5" /> Recent Attendance (14 Days)
                </h3>
                {data.attendance.length === 0 ? (
                  <p className="text-xs text-muted-foreground italic">No attendance records available.</p>
                ) : (
                  <div className="space-y-1.5">
                    {data.attendance.slice(0, 7).map(att => (
                      <div
                        key={att.id}
                        className="flex items-center justify-between rounded-xl border border-border bg-background px-3 py-2 text-xs"
                      >
                        <span className="font-medium text-foreground">{att.work_date}</span>
                        <span className="text-muted-foreground">
                          {att.total_hours != null ? `${Number(att.total_hours).toFixed(1)}h` : "—"}
                        </span>
                        <Badge variant="secondary" className="text-[10px] capitalize">
                          {att.status || "present"}
                        </Badge>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Recent Tasks */}
              {data.tasks.length > 0 && (
                <div className="rounded-2xl border border-border bg-muted/20 p-4 space-y-2.5">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                    <CheckSquare className="h-3.5 w-3.5" /> Assigned Tasks ({data.tasks.length})
                  </h3>
                  <div className="space-y-1.5">
                    {data.tasks.map(t => (
                      <div
                        key={t.id}
                        className="flex items-center justify-between rounded-xl border border-border bg-background px-3 py-2 text-xs gap-2"
                      >
                        <span className="font-medium text-foreground truncate">{t.title}</span>
                        <Badge variant="outline" className="text-[10px] capitalize shrink-0">
                          {t.status || "open"}
                        </Badge>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {data && tab === "kyc" && showKycTab && (
            <div className="space-y-5">
              {/* Compliance Note */}
              <div className="rounded-2xl border border-blue-500/30 bg-blue-500/10 p-3.5 text-xs text-blue-300 space-y-1">
                <p className="font-bold flex items-center gap-1.5">
                  <ShieldCheck className="h-4 w-4" /> DPDP Act 2023 &amp; Privacy Policy §5(b) Guardrail
                </p>
                <p className="text-[11px] text-muted-foreground">
                  Raw 128-d Face ID biometric vectors are never exposed in the UI (IT Act SPDI Rules 2011). After
                  verifying Aadhaar/PAN, click <strong>Verify &amp; Purge Raw ID</strong> to delete the raw document
                  file from CDN and retain only the masked last-4 reference.
                </p>
              </div>

              {!data.onboarding ? (
                <div className="rounded-2xl border border-dashed border-border p-8 text-center text-xs text-muted-foreground">
                  This employee has not submitted onboarding Face ID, location, or KYC documents yet.
                </div>
              ) : (
                <>
                  {/* Face ID & Work Location */}
                  <div className="rounded-2xl border border-border bg-muted/20 p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                        <ScanFace className="h-3.5 w-3.5" /> Face ID &amp; Geo-Fence
                      </h3>
                      {data.capabilities.canResetFaceId && (
                        <Button
                          size="sm"
                          variant="destructive"
                          disabled={saving}
                          onClick={handleResetFaceId}
                          className="h-7 text-[11px] rounded-lg gap-1"
                        >
                          <RefreshCw className="h-3 w-3" /> Reset Face ID
                        </Button>
                      )}
                    </div>
                    <div className="flex items-center gap-4">
                      {data.onboarding.facePhotoPreview && (
                        <img
                          src={data.onboarding.facePhotoPreview}
                          alt="Enrolled face"
                          className="h-16 w-16 rounded-2xl object-cover border border-border shrink-0"
                        />
                      )}
                      <div className="space-y-1 text-xs">
                        <p className="font-semibold text-foreground flex items-center gap-1.5">
                          {data.onboarding.faceEnrolled ? (
                            <>
                              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" /> Face ID Enrolled &amp; Locked
                            </>
                          ) : (
                            <>
                              <XCircle className="h-3.5 w-3.5 text-amber-500" /> Not Enrolled
                            </>
                          )}
                        </p>
                        {data.onboarding.workAddress && (
                          <p className="text-muted-foreground flex items-center gap-1">
                            <MapPin className="h-3 w-3 shrink-0" />
                            {data.onboarding.workAddress} ({data.onboarding.allowedRadiusM ?? 500}m radius)
                          </p>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* KYC Documents */}
                  <div className="rounded-2xl border border-border bg-muted/20 p-4 space-y-3">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                      <FileCheck2 className="h-3.5 w-3.5" /> Verification Documents (KYC)
                    </h3>
                    {!data.onboarding.documents || Object.keys(data.onboarding.documents).length === 0 ? (
                      <p className="text-xs text-muted-foreground italic">No KYC documents uploaded.</p>
                    ) : (
                      <div className="space-y-2.5">
                        {Object.entries(data.onboarding.documents).map(([docType, doc]) => {
                          const isSensitiveId = docType === "aadhaar" || docType === "pan"
                          return (
                            <div
                              key={docType}
                              className="rounded-xl border border-border bg-background p-3 space-y-2"
                            >
                              <div className="flex items-center justify-between gap-2 flex-wrap">
                                <div>
                                  <p className="text-xs font-semibold text-foreground">
                                    {DOC_LABELS[docType] || docType.toUpperCase()}
                                  </p>
                                  <p className="text-[11px] text-muted-foreground">
                                    {doc.purged
                                      ? `Purged on ${new Date(doc.purged_at!).toLocaleDateString("en-IN")} · Ref: ${doc.masked_id || "Verified"}`
                                      : doc.verified
                                      ? `Verified · Ref: ${doc.masked_id || "OK"}`
                                      : doc.name}
                                  </p>
                                </div>
                                <div className="flex items-center gap-1.5">
                                  {doc.verified && (
                                    <Badge className="text-[10px] bg-emerald-500/15 text-emerald-500 border-emerald-500/30">
                                      Verified
                                    </Badge>
                                  )}
                                  {doc.purged && (
                                    <Badge variant="outline" className="text-[10px] text-blue-400 border-blue-500/30">
                                      Raw File Purged
                                    </Badge>
                                  )}
                                  {doc.url && data.capabilities.kycVisibility === "full" && (
                                    <a
                                      href={doc.url}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="inline-flex items-center gap-1 rounded-lg border border-border px-2 py-1 text-[11px] font-medium text-primary hover:bg-muted"
                                    >
                                      <ExternalLink className="h-3 w-3" /> View
                                    </a>
                                  )}
                                </div>
                              </div>

                              {data.capabilities.canVerifyKyc && !doc.purged && (
                                <div className="flex items-center gap-2 pt-1 flex-wrap">
                                  {isSensitiveId && (
                                    <Input
                                      value={maskedInputs[docType] ?? ""}
                                      onChange={e =>
                                        setMaskedInputs(prev => ({ ...prev, [docType]: e.target.value }))
                                      }
                                      placeholder={
                                        docType === "aadhaar" ? "Last 4 digits (e.g. 4821)" : "Last 4 of PAN (e.g. 123K)"
                                      }
                                      className="h-8 text-xs rounded-lg max-w-[200px]"
                                    />
                                  )}
                                  {isSensitiveId ? (
                                    <Button
                                      size="sm"
                                      variant="destructive"
                                      disabled={saving}
                                      onClick={() => handleKycAction(docType, "verify_and_purge")}
                                      className="h-8 text-[11px] rounded-lg gap-1"
                                    >
                                      <Trash2 className="h-3 w-3" /> Verify &amp; Purge Raw {docType.toUpperCase()}
                                    </Button>
                                  ) : (
                                    !doc.verified && (
                                      <Button
                                        size="sm"
                                        variant="outline"
                                        disabled={saving}
                                        onClick={() => handleKycAction(docType, "verify")}
                                        className="h-8 text-[11px] rounded-lg gap-1"
                                      >
                                        <CheckCircle2 className="h-3 w-3" /> Mark Verified
                                      </Button>
                                    )
                                  )}
                                </div>
                              )}
                            </div>
                          )
                        })}
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          )}

          {data && tab === "access" && showAccessTab && (
            <div className="space-y-5">
              {/* Founder Immutability Banner */}
              {data.access.isFounder && (
                <div className="rounded-2xl border border-orange-500/35 bg-orange-500/10 p-3.5 text-xs text-orange-400 flex items-start gap-2.5">
                  <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-bold">Founder Super-Admin Protection Active</p>
                    <p className="text-muted-foreground mt-0.5">
                      The Founder access tier is immutable and cannot be demoted or deactivated to guarantee uninterrupted
                      legal governance.
                    </p>
                  </div>
                </div>
              )}

              {/* 11-Tier Access Selector */}
              {data.capabilities.canManageAccess && (
                <div className="space-y-3">
                  <div>
                    <h3 className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                      <Shield className="h-3.5 w-3.5 text-primary" /> 1. Select Portal Access Level (11 Tiers)
                    </h3>
                    <p className="text-[11px] text-muted-foreground mt-0.5">
                      Changes sync cleanly to Supabase Auth, Postgres role constraints, Cloudflare D1 &amp; Audit Log.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {ACCESS_LEVELS.map(lvl => {
                      const def = ACCESS_TIER_DEFINITIONS[lvl]
                      const isGrantable = data.capabilities.grantableTiers.includes(lvl)
                      const isSelected = selectedLevel === lvl
                      return (
                        <button
                          key={lvl}
                          type="button"
                          disabled={!isGrantable}
                          onClick={() => handleSelectTier(lvl)}
                          className={`text-left rounded-xl border p-3 transition-all ${
                            isSelected
                              ? "border-primary bg-primary/10 ring-1 ring-primary/40"
                              : isGrantable
                              ? "border-border bg-background hover:border-primary/40"
                              : "border-border/50 bg-muted/20 opacity-45 cursor-not-allowed"
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold text-foreground">{def.label}</span>
                            {!isGrantable ? (
                              <Lock className="h-3 w-3 text-muted-foreground shrink-0" />
                            ) : isSelected ? (
                              <CheckCircle2 className="h-3.5 w-3.5 text-primary shrink-0" />
                            ) : null}
                          </div>
                          <p className="text-[10px] text-muted-foreground mt-1 line-clamp-2">
                            {def.description}
                          </p>
                        </button>
                      )
                    })}
                  </div>

                  {/* Live "Can View" vs "Restricted From" Preview Pills */}
                  <div className="rounded-2xl border border-border bg-muted/25 p-4 space-y-3">
                    <div className="flex items-center gap-2">
                      <Sparkles className="h-3.5 w-3.5 text-primary" />
                      <span className="text-xs font-bold text-foreground">
                        Live Access Preview — {previewTier.label}
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="space-y-1.5">
                        <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-500">
                          Can View &amp; Perform
                        </p>
                        <div className="space-y-1">
                          {previewTier.canView.map(item => (
                            <div
                              key={item}
                              className="flex items-start gap-1.5 rounded-lg bg-emerald-500/10 border border-emerald-500/20 px-2.5 py-1.5 text-[11px] text-foreground"
                            >
                              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500 shrink-0 mt-0.5" />
                              <span>{item}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                      <div className="space-y-1.5">
                        <p className="text-[10px] font-bold uppercase tracking-wider text-rose-500">
                          Strictly Restricted From
                        </p>
                        <div className="space-y-1">
                          {previewTier.restrictedFrom.map(item => (
                            <div
                              key={item}
                              className="flex items-start gap-1.5 rounded-lg bg-rose-500/10 border border-rose-500/20 px-2.5 py-1.5 text-[11px] text-foreground"
                            >
                              <XCircle className="h-3.5 w-3.5 text-rose-500 shrink-0 mt-0.5" />
                              <span>{item}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Granular Permission Switches */}
                  <div className="space-y-2.5">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                      2. Granular Permission Overrides
                    </h3>
                    <div className="space-y-2">
                      {GRANULAR_PERMISSIONS.map(permKey => {
                        const def = PERMISSION_DEFINITIONS[permKey]
                        const checked = selectedLevel === "founder" || selectedPerms.includes(permKey)
                        const canGrantThisPerm =
                          !data.capabilities.grantablePermissions ||
                          data.capabilities.grantablePermissions.includes(permKey)
                        const disabled = selectedLevel === "founder" || !canGrantThisPerm
                        return (
                          <div
                            key={permKey}
                            className={`flex items-start justify-between gap-3 rounded-xl border border-border bg-background px-3.5 py-2.5 ${
                              !canGrantThisPerm && selectedLevel !== "founder" ? "opacity-55" : ""
                            }`}
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <p className="text-xs font-semibold text-foreground">{def.label}</p>
                                {!canGrantThisPerm && selectedLevel !== "founder" && (
                                  <Lock className="h-3 w-3 text-muted-foreground shrink-0" />
                                )}
                              </div>
                              <p className="text-[11px] text-muted-foreground">{def.description}</p>
                              {def.legalNote && (
                                <p className="text-[10px] text-amber-500/90 mt-0.5">{def.legalNote}</p>
                              )}
                            </div>
                            <button
                              type="button"
                              disabled={disabled}
                              onClick={() => togglePerm(permKey)}
                              title={!canGrantThisPerm ? "Your access tier cannot grant this permission" : def.label}
                              className={`relative inline-flex h-5 w-9 shrink-0 rounded-full transition-colors mt-0.5 ${
                                checked ? "bg-primary" : "bg-muted-foreground/30"
                              } ${disabled ? "opacity-60 cursor-not-allowed" : "cursor-pointer"}`}
                              aria-label={def.label}
                            >
                              <span
                                className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform ${
                                  checked ? "translate-x-4" : "translate-x-0.5"
                                }`}
                              />
                            </button>
                          </div>
                        )
                      })}
                    </div>
                  </div>
                </div>
              )}

              {/* Department, Reporting Manager, Designation */}
              {data.capabilities.canEditOrg && (
                <div className="space-y-3 pt-2 border-t border-border">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                    3. Department, Designation &amp; Reporting Line
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="text-[11px] font-semibold text-foreground">Designation / Job Title</label>
                      <Input
                        value={designation}
                        onChange={e => setDesignation(e.target.value)}
                        placeholder="e.g. HR Executive, Growth Manager"
                        className="h-9 text-xs rounded-xl"
                      />
                    </div>
                    <div className="space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <label className="text-[11px] font-semibold text-foreground">Department</label>
                        <button
                          type="button"
                          disabled={syncingLarkDepts}
                          onClick={handleSyncLarkDepartments}
                          className="inline-flex items-center gap-1 text-[10px] font-semibold text-orange-400 hover:text-orange-300 disabled:opacity-50 cursor-pointer"
                          title="Sync departments from Lark Admin Console"
                        >
                          <RefreshCw className={`h-2.5 w-2.5 ${syncingLarkDepts ? "animate-spin" : ""}`} />
                          {syncingLarkDepts ? "Syncing..." : "Sync from Lark"}
                        </button>
                      </div>
                      <select
                        value={selectedDeptId}
                        onChange={e => setSelectedDeptId(e.target.value)}
                        className="w-full h-9 rounded-xl border border-input bg-background px-3 text-xs text-foreground"
                      >
                        <option value="">— Unassigned —</option>
                        {data.references.departments.map(d => (
                          <option key={d.id} value={d.id}>
                            {d.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="space-y-1 sm:col-span-2">
                      <label className="text-[11px] font-semibold text-foreground">Direct Reporting Manager</label>
                      <select
                        value={selectedManagerId}
                        onChange={e => setSelectedManagerId(e.target.value)}
                        className="w-full h-9 rounded-xl border border-input bg-background px-3 text-xs text-foreground"
                      >
                        <option value="">— No Direct Manager —</option>
                        {data.references.managers.map(m => (
                          <option key={m.id} value={m.id}>
                            {m.name} ({m.designation || m.email})
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                </div>
              )}

              {/* Account Status Toggle */}
              {data.capabilities.canToggleActive && (
                <div className="flex items-center justify-between gap-3 rounded-2xl border border-border bg-muted/20 p-4">
                  <div className="flex items-center gap-2.5">
                    {isActive ? (
                      <UserCheck className="h-4 w-4 text-emerald-500" />
                    ) : (
                      <UserX className="h-4 w-4 text-rose-500" />
                    )}
                    <div>
                      <p className="text-xs font-bold text-foreground">
                        Portal Account Status: {isActive ? "Active" : "Inactive / Suspended"}
                      </p>
                      <p className="text-[11px] text-muted-foreground">
                        {isActive
                          ? "Staff member can sign in and access their permitted modules."
                          : "Account is blocked from signing in until activated."}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setIsActive(prev => !prev)}
                    className={`relative inline-flex h-6 w-11 shrink-0 rounded-full transition-colors ${
                      isActive ? "bg-emerald-500" : "bg-rose-500/70"
                    }`}
                  >
                    <span
                      className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${
                        isActive ? "translate-x-5" : "translate-x-0.5"
                      }`}
                    />
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Sticky Footer when on Access tab */}
        {data && tab === "access" && showAccessTab && (
          <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-t border-border bg-card shrink-0">
            <p className="text-[11px] text-muted-foreground">
              Every change is logged to immutable CERT-In Audit Trail.
            </p>
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" onClick={onClose} className="rounded-xl">
                Cancel
              </Button>
              <Button
                size="sm"
                disabled={saving}
                onClick={handleSaveAccessAndOrg}
                className="rounded-xl gap-1.5"
              >
                {saving ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <ShieldCheck className="h-3.5 w-3.5" />}
                {saving ? "Saving…" : data.isPortalRegistered ? "Save Access & Profile" : "Pre-Provision & Grant Access"}
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
