import { supabaseAdmin } from "@/lib/supabase/admin"
import { redirect } from "next/navigation"
import DirectoryClient from "./directory-client"
import {
  getServerAccessContext,
  listAllStaffAccessMap,
  listExternalContactsFromD1,
} from "@/lib/rbac-server"
import { ACCESS_TIER_DEFINITIONS, isPrivilegedDirectoryViewer } from "@/lib/rbac"

export const dynamic = "force-dynamic"

export default async function DirectoryPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; tab?: string; status?: string }>
}) {
  const caller = await getServerAccessContext()
  if (!caller) redirect("/login")
  if (caller.access.accessLevel === "intern") redirect("/")

  const { q, tab, status } = await searchParams
  const canSeeInactive = isPrivilegedDirectoryViewer(caller.access.accessLevel)

  const [staffRes, deptsRes, staffAccess, contacts] = await Promise.all([
    supabaseAdmin
      .from("user_profiles")
      .select("id, full_name, display_name, designation, email, phone, gender, is_active, department_id, joining_date")
      .order("full_name"),
    supabaseAdmin.from("departments").select("id, name"),
    listAllStaffAccessMap(),
    listExternalContactsFromD1(tab === "external" ? q : undefined),
  ])

  const deptMap = new Map<string, string>((deptsRes.data ?? []).map((d: any) => [d.id, d.name]))

  const searchLower = (q ?? "").trim().toLowerCase()
  const allStaff = ((staffRes.data ?? []) as any[])
    .filter(p => (canSeeInactive ? true : Boolean(p.is_active)))
    .map(p => {
      const emailLower = (p.email ?? "").trim().toLowerCase()
      const resolved =
        staffAccess.accessByUserId.get(p.id) ??
        (emailLower ? staffAccess.accessByEmail.get(emailLower) : undefined)
      const accessLevel = resolved?.accessLevel ?? "employee"
      const tier = ACCESS_TIER_DEFINITIONS[accessLevel]
      const deptName = p.department_id ? deptMap.get(p.department_id) ?? null : null
      return {
        id: p.id,
        full_name: p.full_name,
        display_name: p.display_name,
        job_title: p.designation ?? null,
        email: p.email,
        phone: p.phone,
        gender: p.gender ?? null,
        is_active: Boolean(p.is_active),
        department_id: p.department_id,
        avatar_url: staffAccess.avatarByUserId.get(p.id) ?? null,
        departments: deptName ? { name: deptName } : null,
        accessLevel,
        accessLabel: tier.shortLabel,
        accessBadgeClass: tier.badgeClass,
      }
    })
    .filter(p => {
      if (!searchLower || tab === "external") return true
      return (
        (p.full_name ?? "").toLowerCase().includes(searchLower) ||
        (p.display_name ?? "").toLowerCase().includes(searchLower) ||
        (p.email ?? "").toLowerCase().includes(searchLower) ||
        (p.job_title ?? "").toLowerCase().includes(searchLower) ||
        (p.departments?.name ?? "").toLowerCase().includes(searchLower) ||
        p.accessLabel.toLowerCase().includes(searchLower)
      )
    })

  return (
    <DirectoryClient
      staff={allStaff}
      contacts={contacts}
      currentUserId={caller.userId}
      canSeeInactive={canSeeInactive}
      initialStatusFilter={
        canSeeInactive && (status === "active" || status === "inactive" || status === "all")
          ? status
          : canSeeInactive
          ? "all"
          : "active"
      }
      initialTab={tab ?? "staff"}
      initialQ={q ?? ""}
    />
  )
}
