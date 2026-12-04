"use client"

import { useState, useTransition, useMemo } from "react"
import { useRouter } from "next/navigation"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { EmptyState } from "@/components/shared/empty-state"
import { Label } from "@/components/ui/label"
import {
  Users,
  UserPlus,
  Trash2,
  Plus,
  X,
  Building2,
  Mail,
  Phone,
  Pencil,
  MessageCircle,
  Shield,
  SlidersHorizontal,
} from "lucide-react"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog"
import { toast } from "sonner"
import { addContact, updateContact, deleteContact } from "@/lib/actions/contacts"
import { UserInspectorDrawer, type InspectorTarget } from "@/components/users/user-inspector-drawer"

interface StaffMember {
  id: string
  full_name: string
  display_name: string | null
  job_title: string | null
  email: string
  phone: string | null
  gender?: string | null
  is_active: boolean
  department_id: string | null
  avatar_url?: string | null
  departments: { name: string } | null
  accessLevel?: string
  accessLabel?: string
  accessBadgeClass?: string
}

interface ExternalContact {
  id: string
  added_by: string
  name: string
  email: string | null
  phone: string | null
  company: string | null
  job_title: string | null
  notes: string | null
  created_at: string
}

interface Props {
  staff: StaffMember[]
  contacts: ExternalContact[]
  currentUserId: string
  canSeeInactive: boolean
  initialStatusFilter: "all" | "active" | "inactive"
  initialTab: string
  initialQ: string
}

export default function DirectoryClient({
  staff,
  contacts,
  currentUserId,
  canSeeInactive,
  initialStatusFilter,
  initialTab,
  initialQ,
}: Props) {
  const router = useRouter()
  const [tab, setTab] = useState<"staff" | "external">(initialTab === "external" ? "external" : "staff")
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "inactive">(initialStatusFilter)
  const [q, setQ] = useState(initialQ)
  const [showAddForm, setShowAddForm] = useState(false)
  const [editContact, setEditContact] = useState<ExternalContact | null>(null)
  const [inspectTarget, setInspectTarget] = useState<InspectorTarget | null>(null)
  const [isPending, startTransition] = useTransition()

  const activeCount = useMemo(() => staff.filter(s => s.is_active).length, [staff])
  const inactiveCount = useMemo(() => staff.filter(s => !s.is_active).length, [staff])

  const filteredStaff = useMemo(() => {
    return staff.filter(s => {
      if (statusFilter === "active") return s.is_active
      if (statusFilter === "inactive") return !s.is_active
      return true
    })
  }, [staff, statusFilter])

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault()
    const params = new URLSearchParams()
    if (q) params.set("q", q)
    if (tab === "external") params.set("tab", "external")
    if (canSeeInactive && statusFilter !== "all") params.set("status", statusFilter)
    router.push(`/directory?${params.toString()}`)
  }

  const handleTabChange = (newTab: "staff" | "external") => {
    setTab(newTab)
    setQ("")
    const params = new URLSearchParams()
    if (newTab === "external") params.set("tab", "external")
    router.push(`/directory?${params.toString()}`)
  }

  const handleAdd = (formData: FormData) => {
    startTransition(async () => {
      const result = await addContact({
        name: formData.get("name") as string,
        company: (formData.get("company") as string) || undefined,
        email: (formData.get("email") as string) || undefined,
        phone: (formData.get("phone") as string) || undefined,
        job_title: (formData.get("job_title") as string) || undefined,
        notes: (formData.get("notes") as string) || undefined,
      })
      if (result.success) {
        toast.success("Contact added")
        setShowAddForm(false)
        router.refresh()
      } else {
        toast.error(result.error ?? "Failed to add contact")
      }
    })
  }

  const handleEditSubmit = (formData: FormData) => {
    if (!editContact) return
    startTransition(async () => {
      const result = await updateContact(editContact.id, {
        name: formData.get("name") as string,
        company: (formData.get("company") as string) || undefined,
        email: (formData.get("email") as string) || undefined,
        phone: (formData.get("phone") as string) || undefined,
        job_title: (formData.get("job_title") as string) || undefined,
        notes: (formData.get("notes") as string) || undefined,
      })
      if (result.success) {
        toast.success("Contact updated")
        setEditContact(null)
        router.refresh()
      } else {
        toast.error(result.error ?? "Failed to update contact")
      }
    })
  }

  const handleDelete = (id: string, name: string) => {
    if (!confirm(`Remove ${name} from contacts?`)) return
    startTransition(async () => {
      await deleteContact(id)
      toast.success("Contact removed")
      router.refresh()
    })
  }

  return (
    <div className="space-y-6 p-4 md:p-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-foreground">Directory</h1>
          <p className="text-sm text-muted-foreground">
            Click any team member card to expand full profile, reporting line, KYC &amp; portal access controls
          </p>
        </div>
        {tab === "external" && !showAddForm && (
          <Button className="rounded-xl gap-2" onClick={() => setShowAddForm(true)}>
            <Plus className="h-4 w-4" />Add Contact
          </Button>
        )}
      </div>

      {/* Tabs */}
      <div className="flex gap-2 border-b border-border">
        <button
          onClick={() => handleTabChange("staff")}
          className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors ${
            tab === "staff"
              ? "border-brand-taupe text-foreground"
              : "border-transparent text-muted-foreground hover:text-foreground"
          }`}
        >
          <span className="flex items-center gap-2">
            <Users className="h-4 w-4" />Staff ({staff.length})
          </span>
        </button>
        <button
          onClick={() => handleTabChange("external")}
          className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors ${
            tab === "external"
              ? "border-brand-taupe text-foreground"
              : "border-transparent text-muted-foreground hover:text-foreground"
          }`}
        >
          <span className="flex items-center gap-2">
            <UserPlus className="h-4 w-4" />External ({contacts.length})
          </span>
        </button>
      </div>

      {/* Search + Status Filter Pills */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <form onSubmit={handleSearch} className="flex gap-2 max-w-md flex-1">
          <Input
            value={q}
            onChange={e => setQ(e.target.value)}
            placeholder={
              tab === "staff" ? "Search by name, email, role, or access tier…" : "Search by name, email, or company…"
            }
            className="rounded-xl"
          />
          <Button type="submit" variant="outline" className="rounded-xl shrink-0">
            Search
          </Button>
        </form>

        {tab === "staff" && canSeeInactive && (
          <div className="flex items-center gap-1.5 flex-wrap">
            {(
              [
                { id: "all" as const, label: `All Staff (${staff.length})` },
                { id: "active" as const, label: `Active (${activeCount})` },
                { id: "inactive" as const, label: `Pending / Inactive (${inactiveCount})` },
              ] as const
            ).map(pill => (
              <button
                key={pill.id}
                type="button"
                onClick={() => setStatusFilter(pill.id)}
                className={`rounded-full px-3 py-1.5 text-xs font-semibold border transition-colors ${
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

      {/* Add External Contact Form */}
      {tab === "external" && showAddForm && (
        <Card className="rounded-2xl border-border shadow-sm">
          <CardContent className="p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-semibold text-foreground">Add External Contact</h3>
              <Button variant="ghost" size="icon" className="h-7 w-7 rounded-lg" onClick={() => setShowAddForm(false)}>
                <X className="h-4 w-4" />
              </Button>
            </div>
            <form action={handleAdd} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label className="text-xs">Full Name *</Label>
                <Input name="name" required placeholder="Jane Smith" className="rounded-xl h-9" />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Company</Label>
                <Input name="company" placeholder="Acme Ltd" className="rounded-xl h-9" />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Email</Label>
                <Input name="email" type="email" placeholder="jane@acme.com" className="rounded-xl h-9" />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Phone</Label>
                <Input name="phone" placeholder="+91 98765 43210" className="rounded-xl h-9" />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Job Title</Label>
                <Input name="job_title" placeholder="Account Manager" className="rounded-xl h-9" />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Notes</Label>
                <Input name="notes" placeholder="Optional notes" className="rounded-xl h-9" />
              </div>
              <div className="sm:col-span-2 flex gap-2 pt-1">
                <Button type="submit" className="rounded-xl" disabled={isPending}>
                  {isPending ? "Saving…" : "Save Contact"}
                </Button>
                <Button type="button" variant="outline" className="rounded-xl" onClick={() => setShowAddForm(false)}>
                  Cancel
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      {/* Staff Grid */}
      {tab === "staff" &&
        (filteredStaff.length === 0 ? (
          <EmptyState
            icon={<Users className="h-7 w-7 text-muted-foreground" />}
            title="No people found"
            description={
              initialQ
                ? "Try a different search term."
                : statusFilter === "inactive"
                ? "No pending or inactive accounts."
                : "No users match this filter."
            }
          />
        ) : (
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {filteredStaff.map(p => {
              const name = p.display_name || p.full_name || "—"
              const initials = name
                .split(" ")
                .map((n: string) => n[0])
                .join("")
                .toUpperCase()
                .slice(0, 2)
              const dept = p.departments?.name
              const rawPhone = p.phone ?? ""
              const waDigits = rawPhone.replace(/\D/g, "")
              const waLink = waDigits ? `https://wa.me/${waDigits}` : null

              return (
                <div
                  key={p.id}
                  className={`group rounded-3xl border bg-card shadow-sm hover:shadow-xl hover:border-primary/40 transition-all duration-300 overflow-hidden flex flex-col ${
                    !p.is_active ? "border-amber-500/40 opacity-85" : "border-border"
                  }`}
                >
                  {/* Clickable Portrait Header -> Opens Expandable User Inspector Card */}
                  <button
                    type="button"
                    onClick={() => setInspectTarget({ userId: p.id, email: p.email, name })}
                    className="relative aspect-[4/4.2] w-full overflow-hidden bg-muted shrink-0 block text-left cursor-pointer"
                  >
                    {p.avatar_url ? (
                      <img
                        src={p.avatar_url}
                        alt={name}
                        className="h-full w-full object-cover object-center group-hover:scale-105 transition-transform duration-500"
                      />
                    ) : (
                      <div className="h-full w-full flex items-center justify-center bg-gradient-to-br from-muted to-muted-foreground/10">
                        <span className="text-5xl font-black text-muted-foreground/40 select-none">{initials}</span>
                      </div>
                    )}
                    <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/15 to-transparent" />

                    {/* Top badges: Access Tier + Pending/Inactive + Dept */}
                    <div className="absolute top-3 left-3 right-3 flex items-start justify-between gap-1.5 flex-wrap">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {p.accessLabel && (
                          <span
                            className={`inline-flex items-center gap-1 rounded-full border backdrop-blur-md px-2 py-0.5 text-[10px] font-bold bg-black/50 text-white border-white/20`}
                          >
                            <Shield className="h-2.5 w-2.5" />
                            {p.accessLabel}
                          </span>
                        )}
                        {!p.is_active && (
                          <span className="inline-flex items-center rounded-full bg-amber-500/90 text-black text-[10px] font-bold px-2 py-0.5">
                            Pending / Inactive
                          </span>
                        )}
                      </div>
                      {dept && (
                        <span className="bg-white/20 backdrop-blur-md text-white text-[10px] font-semibold px-2.5 py-0.5 rounded-full border border-white/20">
                          {dept}
                        </span>
                      )}
                    </div>

                    {/* Name + title overlaid at bottom */}
                    <div className="absolute bottom-0 left-0 right-0 px-4 pb-3.5">
                      <p className="text-[15px] font-black text-white leading-tight drop-shadow">{name}</p>
                      {p.job_title && <p className="text-[11px] text-white/80 font-medium mt-0.5">{p.job_title}</p>}
                    </div>
                  </button>

                  {/* Info strip */}
                  <div
                    onClick={() => setInspectTarget({ userId: p.id, email: p.email, name })}
                    className="px-4 py-3 flex flex-col gap-1 flex-1 border-b border-border cursor-pointer hover:bg-muted/20 transition-colors"
                  >
                    {p.email && <p className="text-[11px] text-muted-foreground truncate">{p.email}</p>}
                    {rawPhone && <p className="text-[11px] text-muted-foreground">{rawPhone}</p>}
                    <div className="pt-1 flex items-center gap-1.5 text-[11px] font-semibold text-primary">
                      <SlidersHorizontal className="h-3 w-3" />
                      <span>Click to inspect &amp; manage access</span>
                    </div>
                  </div>

                  {/* Action buttons */}
                  <div className="grid grid-cols-3 divide-x divide-border">
                    <a
                      href={`mailto:${p.email}`}
                      className="flex flex-col items-center gap-1 py-2.5 text-[10px] font-semibold text-blue-500 hover:bg-blue-50 dark:hover:bg-blue-950/30 transition-colors"
                      title={`Email ${name}`}
                    >
                      <Mail className="h-3.5 w-3.5" />
                      <span>Email</span>
                    </a>
                    <a
                      href={rawPhone ? `tel:${rawPhone}` : undefined}
                      className={`flex flex-col items-center gap-1 py-2.5 text-[10px] font-semibold transition-colors ${
                        rawPhone
                          ? "text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 cursor-pointer"
                          : "text-muted-foreground/30 cursor-default pointer-events-none"
                      }`}
                    >
                      <Phone className="h-3.5 w-3.5" />
                      <span>Call</span>
                    </a>
                    <a
                      href={waLink ?? undefined}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={`flex flex-col items-center gap-1 py-2.5 text-[10px] font-semibold transition-colors ${
                        waLink
                          ? "text-[#25D366] hover:bg-green-50 dark:hover:bg-green-950/30 cursor-pointer"
                          : "text-muted-foreground/30 cursor-default pointer-events-none"
                      }`}
                    >
                      <MessageCircle className="h-3.5 w-3.5" />
                      <span>WhatsApp</span>
                    </a>
                  </div>
                </div>
              )
            })}
          </div>
        ))}

      {/* External Contacts List */}
      {tab === "external" &&
        !showAddForm &&
        (contacts.length === 0 ? (
          <EmptyState
            icon={<UserPlus className="h-7 w-7 text-muted-foreground" />}
            title="No external contacts"
            description="Add clients, suppliers, and other external contacts to the shared directory."
            action={
              <Button className="rounded-xl gap-2" onClick={() => setShowAddForm(true)}>
                <Plus className="h-4 w-4" />Add First Contact
              </Button>
            }
          />
        ) : (
          <div className="space-y-3">
            {contacts.map(c => (
              <Card key={c.id} className="rounded-2xl border-border shadow-sm">
                <CardContent className="flex items-center justify-between gap-4 p-4">
                  <div className="flex items-center gap-4 min-w-0">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground font-semibold text-sm">
                      {c.name
                        .split(" ")
                        .map(n => n[0])
                        .join("")
                        .toUpperCase()
                        .slice(0, 2)}
                    </div>
                    <div className="min-w-0 space-y-0.5">
                      <p className="text-sm font-semibold text-foreground">{c.name}</p>
                      {c.job_title && <p className="text-xs text-muted-foreground">{c.job_title}</p>}
                      {c.company && (
                        <p className="text-xs text-muted-foreground flex items-center gap-1">
                          <Building2 className="h-3 w-3" />
                          {c.company}
                        </p>
                      )}
                      <div className="flex flex-wrap gap-3 mt-1">
                        {c.email && (
                          <a href={`mailto:${c.email}`} className="text-xs text-brand-taupe hover:underline flex items-center gap-1">
                            <Mail className="h-3 w-3" />
                            {c.email}
                          </a>
                        )}
                        {c.phone && (
                          <a href={`tel:${c.phone}`} className="text-xs text-muted-foreground flex items-center gap-1">
                            <Phone className="h-3 w-3" />
                            {c.phone}
                          </a>
                        )}
                      </div>
                      {c.notes && <p className="text-xs text-muted-foreground italic mt-0.5">{c.notes}</p>}
                    </div>
                  </div>
                  {(c.added_by === currentUserId || canSeeInactive) && (
                    <div className="flex gap-1 shrink-0">
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8 rounded-xl text-muted-foreground hover:text-foreground"
                        onClick={() => setEditContact(c)}
                        disabled={isPending}
                      >
                        <Pencil className="h-4 w-4" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8 rounded-xl text-muted-foreground hover:text-destructive"
                        onClick={() => handleDelete(c.id, c.name)}
                        disabled={isPending}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  )}
                </CardContent>
              </Card>
            ))}
          </div>
        ))}

      {/* Edit Contact Dialog */}
      <Dialog open={!!editContact} onOpenChange={open => { if (!open) setEditContact(null) }}>
        <DialogContent className="rounded-2xl sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Edit Contact</DialogTitle>
          </DialogHeader>
          {editContact && (
            <form action={handleEditSubmit} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label className="text-xs">Full Name *</Label>
                <Input name="name" required defaultValue={editContact.name} className="rounded-xl h-9" />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Company</Label>
                <Input name="company" defaultValue={editContact.company ?? ""} className="rounded-xl h-9" />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Email</Label>
                <Input name="email" type="email" defaultValue={editContact.email ?? ""} className="rounded-xl h-9" />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Phone</Label>
                <Input name="phone" defaultValue={editContact.phone ?? ""} className="rounded-xl h-9" />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Job Title</Label>
                <Input name="job_title" defaultValue={editContact.job_title ?? ""} className="rounded-xl h-9" />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Notes</Label>
                <Input name="notes" defaultValue={editContact.notes ?? ""} className="rounded-xl h-9" />
              </div>
              <DialogFooter className="sm:col-span-2 pt-1">
                <Button type="button" variant="outline" className="rounded-xl" onClick={() => setEditContact(null)}>
                  Cancel
                </Button>
                <Button type="submit" className="rounded-xl" disabled={isPending}>
                  {isPending ? "Saving…" : "Save Changes"}
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>

      {/* Expandable User Inspector & Access Control Drawer */}
      <UserInspectorDrawer
        target={inspectTarget}
        onClose={() => setInspectTarget(null)}
        onUpdated={() => router.refresh()}
      />
    </div>
  )
}
