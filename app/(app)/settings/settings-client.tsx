"use client"

import { useState, useTransition, useRef } from "react"
import { useRouter } from "next/navigation"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Input } from "@/components/ui/input"
import { useTheme } from "next-themes"
import { User, Sun, Moon, Monitor, Edit2, Check, Users, KeyRound, X, Plus, Camera, Loader2, CalendarClock, ShieldCheck, Globe, Linkedin, Instagram, Twitter, BookUser } from "lucide-react"
import { Textarea } from "@/components/ui/textarea"
import { toast } from "sonner"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { updateProfile, updateKioskPin, clearKioskPin, getAvatarUploadUrl, saveAvatarUrl, updateProfileExtras, updateJoinedAt } from "@/lib/actions/settings"
import { formatHierarchyLevelLabel, formatHierarchyShortBadge } from "@/lib/hierarchy-engine"
import { saveWorkSchedule } from "@/lib/actions/schedule"
import type { WorkDayCode, WorkSchedule, HoursByDay } from "@/types/database"
import { useAuth } from "@/lib/providers"

interface Approver {
    id: string
    name: string
    email?: string | null
    job_title: string | null
    hierarchyLevel?: number
    isFounder?: boolean
    priority: number
}

interface Props {
    profile: {
        id: string
        full_name: string
        display_name: string | null
        email: string
        job_title: string | null
        phone: string | null
        department_id: string | null
        location_id: string | null
        kiosk_pin: string | null
        is_active: boolean
        gender?: string | null
        desk_extension?: string | null
        avatar_url?: string | null
        birthday?: string | null
        joined_at?: string | null
        bio?: string | null
        hobbies?: string[] | null
        linkedin_url?: string | null
        instagram_url?: string | null
        twitter_url?: string | null
        facebook_url?: string | null
        discord_url?: string | null
        teams_url?: string | null
        website_url?: string | null
    } | null
    roles: string[]
    accessLabel?: string | null
    employeeId?: string | null
    hierarchyLevel?: number
    isFounder?: boolean
    canEditOrgFields?: boolean
    departments: { id: string; name: string }[]
    locations: { id: string; name: string }[]
    currentApprovers: Approver[]
    assignedHr?: {
        id: string
        name: string
        email: string
        designation: string | null
        isFallbackFounder: boolean
    } | null
    allUsers?: { id: string; full_name: string; display_name: string | null; job_title: string | null }[]
    schedule: WorkSchedule | null
}

function parseBirthday(val: string | null | undefined) {
    if (!val) return { day: "", month: "", year: "" }
    const parts = val.split("-")
    const y = parseInt(parts[0] ?? "0")
    return { day: parts[2] ?? "", month: parts[1] ?? "", year: y <= 1 ? "" : parts[0] ?? "" }
}
function buildBirthdayDate(day: string, month: string, year: string): string | null {
    if (!day || !month) return null
    const y = year || "0001"
    return `${y.padStart(4, "0")}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`
}

const ALL_DAYS: { code: WorkDayCode; label: string }[] = [
    { code: "mon", label: "Mon" },
    { code: "tue", label: "Tue" },
    { code: "wed", label: "Wed" },
    { code: "thu", label: "Thu" },
    { code: "fri", label: "Fri" },
    { code: "sat", label: "Sat" },
    { code: "sun", label: "Sun" },
]

function SectionHeader({ icon: Icon, title, description }: { icon: React.ElementType; title: string; description?: string }) {
    return (
        <div className="flex items-start gap-3 mb-5">
            <div className="h-8 w-8 rounded-lg bg-muted flex items-center justify-center shrink-0 mt-0.5">
                <Icon className="h-4 w-4 text-muted-foreground" />
            </div>
            <div>
                <p className="text-sm font-bold text-foreground">{title}</p>
                {description && <p className="text-xs text-muted-foreground mt-0.5">{description}</p>}
            </div>
        </div>
    )
}

function FieldRow({ label, value }: { label: string; value: React.ReactNode }) {
    return (
        <div className="flex items-start justify-between py-2.5 border-b border-border/40 last:border-0">
            <span className="text-xs text-muted-foreground w-32 shrink-0 pt-0.5">{label}</span>
            <span className="text-sm text-foreground font-medium text-right flex-1">{value}</span>
        </div>
    )
}

export default function SettingsClient({ profile, roles, accessLabel, employeeId, hierarchyLevel = 0, isFounder = false, canEditOrgFields = false, departments, locations, currentApprovers, assignedHr = null, schedule }: Props) {
    const { theme, setTheme } = useTheme()
    const { refreshProfile } = useAuth()
    const router = useRouter()
    const [editing, setEditing] = useState(false)
    const [isPending, startTransition] = useTransition()
    const [fullName, setFullName] = useState(profile?.full_name ?? "")
    const [displayName, setDisplayName] = useState(profile?.display_name ?? "")
    const [phone, setPhone] = useState(profile?.phone ?? "")
    const [jobTitle, setJobTitle] = useState(profile?.job_title ?? "")
    const [gender, setGender] = useState(profile?.gender ?? "")
    const [deskExtension, setDeskExtension] = useState(profile?.desk_extension ?? "")
    const [departmentId, setDepartmentId] = useState(profile?.department_id ?? "")
    const [joinedAt, setJoinedAt] = useState(profile?.joined_at ?? "")
    const [savingJoined, setSavingJoined] = useState(false)
    const parsedBday = parseBirthday(profile?.birthday)
    const [bdayDay, setBdayDay] = useState(parsedBday.day)
    const [bdayMonth, setBdayMonth] = useState(parsedBday.month)
    const [bdayYear, setBdayYear] = useState(parsedBday.year)

    const [avatarUrl, setAvatarUrl] = useState<string | null>(profile?.avatar_url ?? null)
    const [uploading, setUploading] = useState(false)
    const fileRef = useRef<HTMLInputElement>(null)

    const [pin, setPin] = useState("")
    const [confirmPin, setConfirmPin] = useState("")
    const [hasPin, setHasPin] = useState(!!profile?.kiosk_pin)

    // Profile extras
    const [bio, setBio] = useState(profile?.bio ?? "")
    const [hobbies, setHobbies] = useState<string[]>(profile?.hobbies ?? [])
    const [hobbyInput, setHobbyInput] = useState("")
    const [linkedinUrl, setLinkedinUrl] = useState(profile?.linkedin_url ?? "")
    const [instagramUrl, setInstagramUrl] = useState(profile?.instagram_url ?? "")
    const [twitterUrl, setTwitterUrl] = useState(profile?.twitter_url ?? "")
    const [facebookUrl, setFacebookUrl] = useState(profile?.facebook_url ?? "")
    const [discordUrl, setDiscordUrl] = useState(profile?.discord_url ?? "")
    const [teamsUrl, setTeamsUrl] = useState(profile?.teams_url ?? "")
    const [websiteUrl, setWebsiteUrl] = useState(profile?.website_url ?? "")
    const [savingExtras, setSavingExtras] = useState(false)

    const addHobby = (val: string) => {
        const trimmed = val.replace(/,/g, "").trim()
        if (!trimmed || hobbies.includes(trimmed) || hobbies.length >= 10) return
        setHobbies(prev => [...prev, trimmed])
        setHobbyInput("")
    }
    const removeHobby = (h: string) => setHobbies(prev => prev.filter(x => x !== h))
    const handleHobbyKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
        if (e.key === "Enter" || e.key === ",") { e.preventDefault(); addHobby(hobbyInput) }
        if (e.key === "Backspace" && hobbyInput === "" && hobbies.length > 0) removeHobby(hobbies[hobbies.length - 1])
    }
    const handleSaveExtras = async () => {
        setSavingExtras(true)
        const result = await updateProfileExtras({
            bio: bio.trim() || null,
            hobbies,
            linkedin_url: linkedinUrl.trim() || null,
            instagram_url: instagramUrl.trim() || null,
            twitter_url: twitterUrl.trim() || null,
            facebook_url: facebookUrl.trim() || null,
            discord_url: discordUrl.trim() || null,
            teams_url: teamsUrl.trim() || null,
            website_url: websiteUrl.trim() || null,
        })
        setSavingExtras(false)
        if (result.success) toast.success("Profile page updated")
        else toast.error(result.error ?? "Failed to save")
    }

    const [workDays, setWorkDays] = useState<WorkDayCode[]>(
        (schedule?.work_days as WorkDayCode[]) ?? ["mon", "tue", "wed", "thu", "fri"]
    )
    const buildInitialHours = (): HoursByDay => {
        const base: HoursByDay = {};
        (schedule?.work_days ?? ["mon", "tue", "wed", "thu", "fri"] as WorkDayCode[]).forEach(d => {
            base[d] = schedule?.hours_by_day?.[d] ?? schedule?.daily_hours ?? 7.5
        })
        return base
    }
    const [hoursByDay, setHoursByDay] = useState<HoursByDay>(buildInitialHours)
    const [savingSchedule, setSavingSchedule] = useState(false)

    const weeklyHours = ALL_DAYS.filter(d => workDays.includes(d.code)).reduce((sum, d) => sum + (hoursByDay[d.code] ?? 7.5), 0)

    const toggleDay = (code: WorkDayCode) => {
        setWorkDays(prev => {
            if (prev.includes(code)) return prev.filter(d => d !== code)
            if (hoursByDay[code] === undefined) setHoursByDay(h => ({ ...h, [code]: 7.5 }))
            return [...prev, code]
        })
    }

    const setDayHours = (code: WorkDayCode, hours: number) => setHoursByDay(prev => ({ ...prev, [code]: hours }))

    const handleSaveSchedule = async () => {
        setSavingSchedule(true)
        const result = await saveWorkSchedule(workDays, hoursByDay)
        setSavingSchedule(false)
        if (result.error) { toast.error(result.error); return }
        toast.success("Work schedule saved")
    }

    const displayLabel = profile?.display_name || profile?.full_name || "—"
    const initials = displayLabel.split(" ").map((n) => n[0]).join("").toUpperCase().slice(0, 2)
    const primaryRole = accessLabel
        || (roles.includes("admin") ? "Admin"
        : roles.includes("director") ? "Director"
        : roles.includes("accounts") ? "Accounts"
        : roles.includes("reception") ? "Reception"
        : "Employee")
    const deptName = departments.find(d => d.id === profile?.department_id)?.name ?? "—"
    const locName = locations.find(l => l.id === profile?.location_id)?.name ?? "—"

    const handleAvatarChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0]
        if (!file) return
        setUploading(true)
        try {
            const fd = new FormData()
            fd.append("photo", file)
            const res = await fetch("/api/profile/photo", { method: "POST", body: fd })
            const data = await res.json()
            if (!res.ok || !data.avatarUrl) {
                toast.error(data.error ?? "Upload failed — please try again")
                return
            }
            setAvatarUrl(data.avatarUrl)
            toast.success("Profile photo updated — now visible across the portal!")
            await refreshProfile()
            router.refresh()
        } catch {
            toast.error("Upload failed — please try again")
        } finally {
            setUploading(false)
            e.target.value = ""
        }
    }

    const handleSave = () => {
        const formData = new FormData()
        formData.set("full_name", fullName)
        formData.set("display_name", displayName)
        formData.set("phone", phone)
        formData.set("job_title", jobTitle)
        formData.set("gender", gender)
        formData.set("desk_extension", deskExtension)
        formData.set("department_id", departmentId)
        const bday = buildBirthdayDate(bdayDay, bdayMonth, bdayYear)
        if (bday) formData.set("birthday", bday)
        startTransition(async () => {
            const result = await updateProfile(formData)
            if (result.success) { toast.success("Profile updated"); setEditing(false) }
            else toast.error(result.error ?? "Failed to update profile")
        })
    }

    const savePin = () => {
        if (pin !== confirmPin) { toast.error("PINs don't match"); return }
        startTransition(async () => {
            const result = await updateKioskPin(pin)
            if (result.success) { toast.success("Kiosk PIN set"); setHasPin(true); setPin(""); setConfirmPin("") }
            else toast.error(result.error ?? "Failed to set PIN")
        })
    }

    const removePin = () => {
        startTransition(async () => {
            const result = await clearKioskPin()
            if (result.success) { toast.success("Kiosk PIN removed"); setHasPin(false) }
            else toast.error(result.error ?? "Failed to remove PIN")
        })
    }

    return (
        <div className="p-4 md:p-6 max-w-2xl mx-auto space-y-6">

            {/* Page header */}
            <div>
                <h1 className="text-3xl font-extrabold text-foreground tracking-tight">Settings</h1>
                <p className="text-sm text-muted-foreground mt-1">Manage your profile and preferences</p>
            </div>

            {/* ── Profile ── */}
            <div className="rounded-2xl border border-border/60 bg-card shadow-sm overflow-hidden">
                {/* Avatar banner */}
                <div className="flex items-center justify-between px-5 pt-5 pb-4">
                    <div className="flex items-center gap-4">
                        <div className="relative group/avatar shrink-0">
                            {avatarUrl ? (
                                <img src={avatarUrl} alt={displayLabel} className="h-16 w-16 rounded-full object-cover border-2 border-border" />
                            ) : (
                                <div className="h-16 w-16 rounded-full bg-brand-taupe/20 text-brand-taupe flex items-center justify-center font-bold text-xl">
                                    {initials}
                                </div>
                            )}
                            <button
                                type="button"
                                onClick={() => fileRef.current?.click()}
                                disabled={uploading}
                                className="absolute -bottom-0.5 -right-0.5 h-6 w-6 rounded-full bg-primary text-primary-foreground border-2 border-card flex items-center justify-center shadow-sm hover:bg-primary/90 transition-colors"
                                title="Replace onboarding / profile photo"
                                aria-label="Replace onboarding / profile photo"
                            >
                                {uploading ? <Loader2 className="h-3 w-3 animate-spin" /> : <Camera className="h-3 w-3" />}
                            </button>
                            <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={handleAvatarChange} />
                        </div>
                        <div>
                            <p className="text-base font-bold text-foreground leading-tight">{displayLabel}</p>
                            <p className="text-sm text-muted-foreground">{profile?.job_title ?? "—"}</p>
                            <div className="flex flex-wrap items-center gap-2 mt-1.5">
                                <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-muted text-muted-foreground">{primaryRole}</span>
                                {employeeId && (
                                    <span className="text-[11px] font-mono font-bold px-2 py-0.5 rounded-full border border-indigo-500/35 bg-indigo-500/10 text-indigo-400">
                                        {employeeId}
                                    </span>
                                )}
                                <span className="text-[11px] text-muted-foreground">{deptName} · {locName}</span>
                                <button
                                    type="button"
                                    onClick={() => fileRef.current?.click()}
                                    disabled={uploading}
                                    className="text-[11px] font-semibold text-primary hover:underline disabled:opacity-50"
                                >
                                    {uploading ? "Uploading…" : "Change photo"}
                                </button>
                            </div>
                        </div>
                    </div>
                    {!editing ? (
                        <Button variant="outline" size="sm" className="rounded-xl gap-1.5 h-8 shrink-0" onClick={() => setEditing(true)}>
                            <Edit2 className="h-3.5 w-3.5" />Edit
                        </Button>
                    ) : (
                        <div className="flex gap-2 shrink-0">
                            <Button variant="outline" size="sm" className="rounded-xl h-8" onClick={() => setEditing(false)} disabled={isPending}>Cancel</Button>
                            <Button size="sm" className="rounded-xl gap-1.5 h-8" onClick={handleSave} disabled={isPending}>
                                <Check className="h-3.5 w-3.5" />{isPending ? "Saving…" : "Save"}
                            </Button>
                        </div>
                    )}
                </div>

                <div className="border-t border-border/50 px-5 py-4">
                    {editing ? (
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                            <div className="space-y-1.5">
                                <Label className="text-xs">Full Name *</Label>
                                <Input value={fullName} onChange={e => setFullName(e.target.value)} className="rounded-xl h-9" />
                            </div>
                            <div className="space-y-1.5">
                                <Label className="text-xs">Display Name</Label>
                                <Input value={displayName} onChange={e => setDisplayName(e.target.value)} placeholder="Leave blank to use full name" className="rounded-xl h-9" />
                            </div>
                            <div className="space-y-1.5">
                                <Label className="text-xs">Job Title</Label>
                                <Input value={jobTitle} onChange={e => setJobTitle(e.target.value)} disabled={!canEditOrgFields} className="rounded-xl h-9" />
                            </div>
                            <div className="space-y-1.5">
                                <Label className="text-xs">Phone</Label>
                                <Input value={phone} onChange={e => setPhone(e.target.value)} placeholder="+44 7700 000000" className="rounded-xl h-9" />
                            </div>
                            <div className="space-y-1.5">
                                <Label className="text-xs">Department</Label>
                                <Select value={departmentId || "none"} onValueChange={v => setDepartmentId(v === "none" ? "" : v)} disabled={!canEditOrgFields}>
                                    <SelectTrigger className="rounded-xl h-9"><SelectValue placeholder="Select department" /></SelectTrigger>
                                    <SelectContent>
                                        <SelectItem value="none">None</SelectItem>
                                        {departments.map(d => <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>)}
                                    </SelectContent>
                                </Select>
                            </div>
                            <div className="space-y-1.5">
                                <Label className="text-xs">Desk Extension</Label>
                                <Input value={deskExtension} onChange={e => setDeskExtension(e.target.value)} placeholder="e.g. 104" className="rounded-xl h-9" />
                            </div>
                            <div className="space-y-1.5">
                                <Label className="text-xs">Gender</Label>
                                <Select value={gender || "none"} onValueChange={v => setGender(v === "none" ? "" : v)}>
                                    <SelectTrigger className="rounded-xl h-9"><SelectValue placeholder="Select gender" /></SelectTrigger>
                                    <SelectContent>
                                        <SelectItem value="none">Prefer not to say</SelectItem>
                                        <SelectItem value="male">Male</SelectItem>
                                        <SelectItem value="female">Female</SelectItem>
                                        <SelectItem value="other">Other</SelectItem>
                                    </SelectContent>
                                </Select>
                            </div>
                            <div className="space-y-1.5 sm:col-span-2">
                                <Label className="text-xs">Birthday</Label>
                                <div className="flex gap-2">
                                    <Select value={bdayDay} onValueChange={setBdayDay}>
                                        <SelectTrigger className="rounded-xl h-9 flex-1"><SelectValue placeholder="Day" /></SelectTrigger>
                                        <SelectContent>
                                            {Array.from({ length: 31 }, (_, i) => i + 1).map(d => (
                                                <SelectItem key={d} value={String(d).padStart(2, "0")}>{d}</SelectItem>
                                            ))}
                                        </SelectContent>
                                    </Select>
                                    <Select value={bdayMonth} onValueChange={setBdayMonth}>
                                        <SelectTrigger className="rounded-xl h-9 flex-1"><SelectValue placeholder="Month" /></SelectTrigger>
                                        <SelectContent>
                                            {["January","February","March","April","May","June","July","August","September","October","November","December"].map((m, i) => (
                                                <SelectItem key={i} value={String(i + 1).padStart(2, "0")}>{m}</SelectItem>
                                            ))}
                                        </SelectContent>
                                    </Select>
                                    <Select value={bdayYear || "none"} onValueChange={v => setBdayYear(v === "none" ? "" : v)}>
                                        <SelectTrigger className="rounded-xl h-9 w-[110px]"><SelectValue placeholder="Year (opt.)" /></SelectTrigger>
                                        <SelectContent>
                                            <SelectItem value="none">Not set</SelectItem>
                                            {Array.from({ length: 80 }, (_, i) => new Date().getFullYear() - 16 - i).map(y => (
                                                <SelectItem key={y} value={String(y)}>{y}</SelectItem>
                                            ))}
                                        </SelectContent>
                                    </Select>
                                </div>
                                <p className="text-[11px] text-muted-foreground">Year is optional — used for birthday reminders only</p>
                            </div>
                            <div className="space-y-1.5 sm:col-span-2">
                                <Label className="text-xs">Joined company</Label>
                                <div className="flex items-center gap-2">
                                    <Input type="date" value={joinedAt} onChange={e => setJoinedAt(e.target.value)} disabled={!canEditOrgFields} className="rounded-xl h-9 flex-1" />
                                    {canEditOrgFields && (
                                        <Button size="sm" variant="outline" className="rounded-xl h-9 shrink-0" onClick={async () => {
                                            if (!joinedAt) return
                                            setSavingJoined(true)
                                            const result = await updateJoinedAt(joinedAt)
                                            setSavingJoined(false)
                                            if (result.success) toast.success("Joined date updated")
                                            else toast.error(result.error ?? "Failed to save")
                                        }} disabled={savingJoined || !joinedAt}>
                                            {savingJoined ? "Saving…" : "Save"}
                                        </Button>
                                    )}
                                </div>
                                <p className="text-[11px] text-muted-foreground">The date you joined the company — shown on your profile</p>
                            </div>
                            <div className="sm:col-span-2 rounded-xl bg-muted/40 px-3 py-2.5 space-y-1">
                                <p className="text-xs text-muted-foreground">Email: <span className="text-foreground font-medium">{profile?.email ?? "—"}</span> <span className="text-muted-foreground">(contact admin to change)</span></p>
                                {employeeId && (
                                    <p className="text-xs text-muted-foreground">Official Employee ID: <span className="font-mono font-bold text-indigo-400">{employeeId}</span></p>
                                )}
                            </div>
                        </div>
                    ) : (
                        <div>
                            <FieldRow
                                label="Employee ID"
                                value={
                                    employeeId ? (
                                        <span className="font-mono font-bold text-indigo-400">{employeeId}</span>
                                    ) : (
                                        <span className="text-muted-foreground">Not assigned yet</span>
                                    )
                                }
                            />
                            <FieldRow label="Email" value={profile?.email ?? "—"} />
                            <FieldRow label="Phone" value={profile?.phone || <span className="text-muted-foreground">Not set</span>} />
                            <FieldRow
                                label="Department"
                                value={deptName !== "—" ? deptName : <span className="text-muted-foreground">Unassigned</span>}
                            />
                            <FieldRow
                                label="Hierarchy Level"
                                value={
                                    <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/30 bg-primary/10 px-2.5 py-0.5 text-xs font-bold text-primary">
                                        {formatHierarchyLevelLabel(hierarchyLevel, isFounder)}
                                    </span>
                                }
                            />
                            <FieldRow
                                label="Reports To"
                                value={
                                    isFounder ? (
                                        <span className="text-muted-foreground">Executive Root (None)</span>
                                    ) : currentApprovers[0] ? (
                                        <span className="inline-flex flex-col items-end gap-0.5">
                                            <span className="inline-flex items-center gap-1.5 font-semibold text-foreground">
                                                {currentApprovers[0].name}
                                                <span className="rounded-md border border-indigo-500/35 bg-indigo-500/10 px-1.5 py-0.2 text-[10px] font-mono font-bold text-indigo-400">
                                                    {formatHierarchyShortBadge(
                                                        currentApprovers[0].hierarchyLevel ?? 0,
                                                        currentApprovers[0].isFounder
                                                    )}
                                                </span>
                                            </span>
                                            <span className="text-[11px] text-muted-foreground">
                                                {currentApprovers[0].job_title || currentApprovers[0].email || ""}
                                            </span>
                                        </span>
                                    ) : (
                                        <span className="text-amber-500 text-xs font-medium">
                                            Not assigned — managed by HR / Department Manager
                                        </span>
                                    )
                                }
                            />
                            <FieldRow
                                label="Assigned HR"
                                value={
                                    assignedHr ? (
                                        <span className="inline-flex flex-col items-end">
                                            <span className="inline-flex items-center gap-1.5">
                                                <span>{assignedHr.name}</span>
                                                <span className="rounded-md border border-emerald-500/35 bg-emerald-500/10 px-1.5 py-0.2 text-[10px] font-mono font-bold text-emerald-400">
                                                    {assignedHr.isFallbackFounder ? "HR (Founder)" : "HR"}
                                                </span>
                                            </span>
                                            <span className="text-[11px] text-muted-foreground">
                                                {assignedHr.email}
                                            </span>
                                        </span>
                                    ) : (
                                        <span className="text-amber-500 text-xs font-medium">
                                            Managed by HR Department
                                        </span>
                                    )
                                }
                            />
                            <FieldRow label="Roles" value={<span className="capitalize">{accessLabel || roles.join(", ") || "Employee"}</span>} />
                            <FieldRow label="Status" value={profile?.is_active ? <span className="text-emerald-600 font-semibold">Active</span> : <span className="text-muted-foreground">Inactive</span>} />
                            {profile?.desk_extension && <FieldRow label="Desk Ext." value={profile.desk_extension} />}
                            {profile?.birthday && (() => {
                                const p = parseBirthday(profile.birthday)
                                const months = ["","Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"]
                                const label = p.year
                                    ? `${parseInt(p.day)} ${months[parseInt(p.month)]} ${p.year}`
                                    : `${parseInt(p.day)} ${months[parseInt(p.month)]}`
                                return <FieldRow label="Birthday" value={`🎂 ${label}`} />
                            })()}
                            {joinedAt && (() => {
                                const d = new Date(joinedAt + "T12:00:00")
                                const months = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"]
                                return <FieldRow label="Joined company" value={`${d.getDate()} ${months[d.getMonth()]} ${d.getFullYear()}`} />
                            })()}
                        </div>
                    )}
                </div>
            </div>

            {/* ── Reporting Line & Leave Approval (Read-Only, Hierarchy-Driven) ── */}
            <div className="rounded-2xl border border-border/60 bg-card shadow-sm px-5 py-5">
                <SectionHeader
                    icon={Users}
                    title="Reporting Line & Leave Approval"
                    description="Your leave and task approvals automatically route to your Direct Reporting Manager set in the Organization Hierarchy."
                />

                {isFounder ? (
                    <div className="rounded-xl border border-border/60 bg-muted/20 px-4 py-3 text-xs text-muted-foreground">
                        As <strong className="text-foreground">Founder / Executive Root</strong>, you sit at the top of the organization hierarchy.
                    </div>
                ) : currentApprovers.length === 0 ? (
                    <div className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 px-4 py-3">
                        <p className="text-sm text-amber-700 dark:text-amber-400 font-medium">
                            ⚠ No reporting manager assigned yet — please contact HR Admin or your Department Manager to configure your reporting line before submitting leave requests.
                        </p>
                    </div>
                ) : (
                    <div className="space-y-2">
                        {currentApprovers.map(a => (
                            <div key={a.id} className="flex items-center justify-between rounded-xl border border-border/60 bg-muted/20 px-3.5 py-3">
                                <div className="flex items-center gap-3">
                                    <span className="h-7 px-2 rounded-lg bg-indigo-500/15 text-indigo-400 text-[11px] font-mono font-bold flex items-center justify-center shrink-0">
                                        {formatHierarchyShortBadge(a.hierarchyLevel ?? 0, a.isFounder)}
                                    </span>
                                    <div>
                                        <p className="text-sm font-semibold text-foreground">{a.name}</p>
                                        <p className="text-[11px] text-muted-foreground">
                                            {[a.job_title, a.email].filter(Boolean).join(" · ") || "Direct Reporting Manager"}
                                        </p>
                                    </div>
                                </div>
                                <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-[10px] font-bold text-emerald-500">
                                    Direct Approver
                                </span>
                            </div>
                        ))}
                    </div>
                )}
            </div>

            {/* ── Work Schedule ── */}
            <div className="rounded-2xl border border-border/60 bg-card shadow-sm px-5 py-5">
                <SectionHeader icon={CalendarClock} title="Work Schedule" description="Set your working days and contracted hours. Used for timesheets and staff summary." />

                {/* Day toggles */}
                <div className="flex gap-2 flex-wrap mb-5">
                    {ALL_DAYS.map(({ code, label }) => (
                        <button
                            key={code}
                            type="button"
                            onClick={() => toggleDay(code)}
                            className={`h-9 w-12 rounded-xl border text-sm font-semibold transition-colors ${
                                workDays.includes(code)
                                    ? "border-primary bg-primary text-primary-foreground"
                                    : "border-border bg-muted/30 text-muted-foreground hover:border-primary/40"
                            }`}
                        >
                            {label}
                        </button>
                    ))}
                </div>

                {/* Per-day hours */}
                {workDays.length > 0 && (
                    <div className="rounded-xl border border-border/60 overflow-hidden mb-4">
                        {ALL_DAYS.filter(d => workDays.includes(d.code)).map(({ code, label }, i, arr) => (
                            <div key={code} className={`flex items-center justify-between px-4 py-2.5 ${i !== arr.length - 1 ? "border-b border-border/40" : ""}`}>
                                <span className="text-sm font-semibold text-foreground w-10">{label}</span>
                                <div className="flex items-center gap-2">
                                    <input
                                        type="number"
                                        min={0.5}
                                        max={24}
                                        step={0.5}
                                        value={hoursByDay[code] ?? 7.5}
                                        onChange={e => setDayHours(code, parseFloat(e.target.value) || 0)}
                                        className="w-20 rounded-lg border border-border bg-background px-3 py-1.5 text-sm font-semibold text-foreground text-center focus:outline-none focus:ring-2 focus:ring-primary/50"
                                    />
                                    <span className="text-sm text-muted-foreground">hrs</span>
                                </div>
                            </div>
                        ))}
                    </div>
                )}

                {/* Weekly total */}
                <div className="flex items-center justify-between rounded-xl bg-muted/30 px-4 py-3 mb-4">
                    <div>
                        <p className="text-sm font-semibold text-foreground">Weekly total</p>
                        <p className="text-[11px] text-muted-foreground mt-0.5">
                            {ALL_DAYS.filter(d => workDays.includes(d.code)).map(d => `${d.label} ${hoursByDay[d.code] ?? 7.5}h`).join(" · ")}
                        </p>
                    </div>
                    <p className="text-2xl font-extrabold text-foreground">{weeklyHours.toFixed(1)}h</p>
                </div>

                <Button size="sm" className="rounded-xl" onClick={handleSaveSchedule} disabled={savingSchedule || workDays.length === 0}>
                    {savingSchedule ? <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" /> : <Check className="h-3.5 w-3.5 mr-1.5" />}
                    Save Schedule
                </Button>

            </div>

            {/* ── Kiosk PIN ── */}
            <div className="rounded-2xl border border-border/60 bg-card shadow-sm px-5 py-5">
                <SectionHeader icon={KeyRound} title="Kiosk PIN" description="4–6 digit PIN to clock in/out at the office kiosk without logging in." />

                {hasPin ? (
                    <div className="flex items-center justify-between rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 px-4 py-3">
                        <div className="flex items-center gap-3">
                            <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                            <div>
                                <p className="text-sm font-semibold text-emerald-700 dark:text-emerald-400">PIN is active</p>
                                <p className="text-[11px] text-emerald-600/70 dark:text-emerald-500">Use it at the kiosk to clock in/out</p>
                            </div>
                        </div>
                        <Button variant="outline" size="sm" className="rounded-xl text-destructive border-destructive/30 hover:bg-destructive/10 h-8" onClick={removePin} disabled={isPending}>
                            Remove
                        </Button>
                    </div>
                ) : (
                    <div className="grid grid-cols-2 gap-3">
                        <div className="space-y-1.5">
                            <Label className="text-xs">New PIN (4–6 digits)</Label>
                            <Input type="password" inputMode="numeric" maxLength={6} value={pin} onChange={e => setPin(e.target.value.replace(/\D/g, ""))} placeholder="••••" className="rounded-xl h-9 font-mono" />
                        </div>
                        <div className="space-y-1.5">
                            <Label className="text-xs">Confirm PIN</Label>
                            <Input type="password" inputMode="numeric" maxLength={6} value={confirmPin} onChange={e => setConfirmPin(e.target.value.replace(/\D/g, ""))} placeholder="••••" className="rounded-xl h-9 font-mono" />
                        </div>
                        <div className="col-span-2">
                            <Button size="sm" className="rounded-xl" onClick={savePin} disabled={isPending || pin.length < 4}>
                                Set PIN
                            </Button>
                        </div>
                    </div>
                )}
            </div>

            {/* ── Profile Page (bio, hobbies, social links) ── */}
            <div className="rounded-2xl border border-border/60 bg-card shadow-sm overflow-hidden">
                <div className="px-5 pt-5 pb-4 flex items-center justify-between border-b border-border/50">
                    <SectionHeader icon={BookUser} title="Profile Page" description="Bio, hobbies, and social links shown on your public staff profile." />
                    <Button size="sm" className="rounded-xl shrink-0" onClick={handleSaveExtras} disabled={savingExtras}>
                        {savingExtras ? <><Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />Saving…</> : <><Check className="h-3.5 w-3.5 mr-1.5" />Save</>}
                    </Button>
                </div>
                <div className="px-5 py-4 space-y-5">
                    {/* Bio */}
                    <div className="space-y-1.5">
                        <Label className="text-xs">About Me</Label>
                        <Textarea
                            value={bio}
                            onChange={e => setBio(e.target.value)}
                            placeholder="Tell your colleagues a bit about yourself — what you do, what you love, anything you want them to know."
                            className="rounded-xl resize-none text-sm"
                            rows={3}
                            maxLength={400}
                        />
                        <p className="text-[10px] text-muted-foreground text-right">{bio.length}/400</p>
                    </div>

                    {/* Hobbies */}
                    <div className="space-y-1.5">
                        <Label className="text-xs">Hobbies & Interests <span className="text-muted-foreground font-normal">(max 10)</span></Label>
                        <div className="flex flex-wrap gap-2 p-3 rounded-xl border border-border bg-background min-h-[46px]">
                            {hobbies.map(h => (
                                <span key={h} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-muted text-xs font-semibold text-foreground border border-border">
                                    {h}
                                    <button type="button" onClick={() => removeHobby(h)} className="hover:text-destructive ml-0.5">
                                        <X className="h-3 w-3" />
                                    </button>
                                </span>
                            ))}
                            {hobbies.length < 10 && (
                                <input
                                    value={hobbyInput}
                                    onChange={e => setHobbyInput(e.target.value)}
                                    onKeyDown={handleHobbyKey}
                                    onBlur={() => addHobby(hobbyInput)}
                                    placeholder={hobbies.length === 0 ? "Type a hobby and press Enter..." : "Add more..."}
                                    className="flex-1 min-w-[120px] bg-transparent outline-none text-xs text-foreground placeholder:text-muted-foreground"
                                />
                            )}
                        </div>
                        <p className="text-[10px] text-muted-foreground">Press Enter or comma after each hobby to add it</p>
                    </div>

                    {/* Social Links */}
                    <div className="space-y-3">
                        <Label className="text-xs">Social & Links</Label>
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                            <div className="flex items-center gap-2">
                                <div className="w-8 h-8 rounded-lg bg-[#0077b5] flex items-center justify-center shrink-0">
                                    <Linkedin className="h-4 w-4 text-white" />
                                </div>
                                <Input value={linkedinUrl} onChange={e => setLinkedinUrl(e.target.value)} placeholder="https://linkedin.com/in/..." className="rounded-xl h-9 text-xs" />
                            </div>
                            <div className="flex items-center gap-2">
                                <div className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0" style={{ background: "linear-gradient(135deg, #f09433, #dc2743, #bc1888)" }}>
                                    <Instagram className="h-4 w-4 text-white" />
                                </div>
                                <Input value={instagramUrl} onChange={e => setInstagramUrl(e.target.value)} placeholder="https://instagram.com/..." className="rounded-xl h-9 text-xs" />
                            </div>
                            <div className="flex items-center gap-2">
                                <div className="w-8 h-8 rounded-lg bg-[#1877F2] flex items-center justify-center shrink-0">
                                    <span className="text-white font-black text-sm leading-none">f</span>
                                </div>
                                <Input value={facebookUrl} onChange={e => setFacebookUrl(e.target.value)} placeholder="https://facebook.com/..." className="rounded-xl h-9 text-xs" />
                            </div>
                            <div className="flex items-center gap-2">
                                <div className="w-8 h-8 rounded-lg bg-black flex items-center justify-center shrink-0">
                                    <Twitter className="h-4 w-4 text-white" />
                                </div>
                                <Input value={twitterUrl} onChange={e => setTwitterUrl(e.target.value)} placeholder="https://x.com/..." className="rounded-xl h-9 text-xs" />
                            </div>
                            <div className="flex items-center gap-2">
                                <div className="w-8 h-8 rounded-lg bg-[#5865F2] flex items-center justify-center shrink-0">
                                    <span className="text-white font-black text-[10px] leading-none">DC</span>
                                </div>
                                <Input value={discordUrl} onChange={e => setDiscordUrl(e.target.value)} placeholder="Discord username or server link" className="rounded-xl h-9 text-xs" />
                            </div>
                            <div className="flex items-center gap-2">
                                <div className="w-8 h-8 rounded-lg bg-[#6264A7] flex items-center justify-center shrink-0">
                                    <span className="text-white font-black text-[10px] leading-none">TM</span>
                                </div>
                                <Input value={teamsUrl} onChange={e => setTeamsUrl(e.target.value)} placeholder="Microsoft Teams link or email" className="rounded-xl h-9 text-xs" />
                            </div>
                            <div className="flex items-center gap-2 sm:col-span-2">
                                <div className="w-8 h-8 rounded-lg bg-muted border border-border flex items-center justify-center shrink-0">
                                    <Globe className="h-4 w-4 text-muted-foreground" />
                                </div>
                                <Input value={websiteUrl} onChange={e => setWebsiteUrl(e.target.value)} placeholder="https://yourwebsite.com" className="rounded-xl h-9 text-xs" />
                            </div>
                        </div>
                    </div>
                </div>
            </div>

            {/* ── Appearance ── */}
            <div className="rounded-2xl border border-border/60 bg-card shadow-sm px-5 py-5">
                <SectionHeader icon={Sun} title="Appearance" description="Choose your preferred colour theme." />
                <div className="flex gap-3">
                    {[
                        { value: "light", icon: Sun, label: "Light" },
                        { value: "dark", icon: Moon, label: "Dark" },
                        { value: "system", icon: Monitor, label: "System" },
                    ].map(({ value, icon: Icon, label }) => (
                        <button
                            key={value}
                            onClick={() => setTheme(value)}
                            className={`flex-1 flex flex-col items-center gap-2 rounded-xl border py-4 text-sm font-semibold transition-colors ${
                                theme === value
                                    ? "border-primary bg-primary/5 text-primary"
                                    : "border-border bg-muted/20 text-muted-foreground hover:border-primary/40 hover:text-foreground"
                            }`}
                        >
                            <Icon className="h-5 w-5" />
                            {label}
                        </button>
                    ))}
                </div>
            </div>

            {/* ── Privacy and data ── */}
            <div className="rounded-2xl border border-border/60 bg-card shadow-sm px-5 py-5">
                <SectionHeader icon={ShieldCheck} title="Privacy and data" description="Download a copy of all the personal data we hold about you." />
                <p className="text-sm text-muted-foreground mb-3">
                    Under your right to data portability we provide a complete export of your profile, attendance,
                    leave, expenses and other records as a single JSON file.
                </p>
                <a
                    href="/api/gdpr/export"
                    className="inline-flex items-center gap-2 rounded-xl border border-border bg-muted/20 px-4 py-2.5 text-sm font-semibold text-foreground transition-colors hover:border-primary/40 hover:text-primary"
                >
                    <ShieldCheck className="h-4 w-4" />
                    Download my data
                </a>
            </div>

        </div>
    )
}
