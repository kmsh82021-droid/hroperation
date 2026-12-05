import { supabaseAdmin } from "@/lib/supabase/admin"
import { redirect } from "next/navigation"
import { UsersManagementClient } from "./users-management-client"
import {
  getDepartmentHeadMap,
  getServerAccessContext,
  listAllStaffAccessMap,
} from "@/lib/rbac-server"
import { ACCESS_TIER_DEFINITIONS, canManageOrg } from "@/lib/rbac"
import { getAllWorkSchedules } from "@/lib/actions/schedule"
import { listEmployeeIdMapInD1 } from "@/lib/offers-d1"

export const dynamic = "force-dynamic"

export const metadata = {
  title: "Access & Users | StaffPortal Admin",
}

export default async function AdminUsersPage() {
  const caller = await getServerAccessContext()
  if (!caller) redirect("/login")
  if (!canManageOrg(caller.access.accessLevel)) redirect("/")

  const [
    { data: profiles },
    { data: departments },
    { data: locations },
    schedules,
    staffAccess,
    deptHeadMap,
    employeeIdMap,
  ] = await Promise.all([
    supabaseAdmin
      .from("user_profiles")
      .select("id, full_name, display_name, email, job_title:designation, phone, department_id, is_active, user_roles!user_roles_user_id_fkey(role)")
      .order("full_name"),
    supabaseAdmin.from("departments").select("id, name, description").order("name"),
    supabaseAdmin.from("locations").select("id, name, address, city").order("name"),
    getAllWorkSchedules(),
    listAllStaffAccessMap(),
    getDepartmentHeadMap(),
    listEmployeeIdMapInD1().catch(() => new Map<string, string>()),
  ])

  const enrichedProfiles = ((profiles ?? []) as any[]).map(p => {
    const emailLower = (p.email ?? "").trim().toLowerCase()
    const resolved =
      staffAccess.accessByUserId.get(p.id) ??
      (emailLower ? staffAccess.accessByEmail.get(emailLower) : undefined)
    const accessLevel = resolved?.accessLevel ?? "employee"
    const tier = ACCESS_TIER_DEFINITIONS[accessLevel]
    const employeeId = employeeIdMap.get(p.id) ?? (emailLower ? employeeIdMap.get(emailLower) : undefined) ?? null
    return {
      ...p,
      employeeId,
      exclude_from_reminders: false,
      accessLevel,
      accessLabel: tier.label,
      accessShortLabel: tier.shortLabel,
      accessBadgeClass: tier.badgeClass,
      permissions: resolved?.permissions ?? [],
    }
  })

  const enrichedDepartments = (departments ?? []).map((d: any) => ({
    ...d,
    head_user_id: deptHeadMap.get(d.id) ?? null,
  }))

  return (
    <UsersManagementClient
      profiles={enrichedProfiles}
      departments={enrichedDepartments}
      locations={locations ?? []}
      schedules={schedules as any}
      currentUserId={caller.userId}
      isFounder={caller.access.isFounder}
    />
  )
}
