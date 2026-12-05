import { supabaseAdmin } from "@/lib/supabase/admin"
import { redirect } from "next/navigation"
import SettingsClient from "./settings-client"
import { getCurrentUser } from "@/lib/actions/auth"
import { getWorkSchedule } from "@/lib/actions/schedule"
import { getProfileExtras } from "@/lib/actions/settings"
import { getEmployeeIdForUserInD1 } from "@/lib/offers-d1"
import { ACCESS_TIER_DEFINITIONS, canManageOrg } from "@/lib/rbac"

export const dynamic = "force-dynamic"

export default async function SettingsPage() {
  const _authCtx = await getCurrentUser()
  if (!_authCtx) redirect("/login")
  const user = _authCtx

  const [
    { data: dbProfile },
    { data: bdayRow },
    { data: dept },
    { data: loc },
    { data: approversData },
    { data: allUsers },
    authAdminRes,
    schedule,
    extras,
    employeeId,
  ] = await Promise.all([
    supabaseAdmin
      .from("user_profiles")
      .select("id, email, full_name, display_name, gender, department_id, designation, phone, joining_date, is_active")
      .eq("id", user.id)
      .maybeSingle(),
    (supabaseAdmin as any)
      .from("user_profiles")
      .select("birthday")
      .eq("id", user.id)
      .maybeSingle()
      .then(
        (r: any) => r ?? { data: null },
        () => ({ data: null })
      ),
    supabaseAdmin.from("departments").select("id, name"),
    supabaseAdmin.from("locations").select("id, name"),
    // Current user's approvers with their profile info
    supabaseAdmin
      .from("user_approvers")
      .select("approver_id, priority, approver:user_profiles!user_approvers_approver_id_fkey(id, full_name, display_name, job_title:designation)")
      .eq("user_id", user.id)
      .order("priority"),
    // All active users for the approver picker (excluding self)
    supabaseAdmin
      .from("user_profiles")
      .select("id, full_name, display_name, job_title:designation")
      .eq("is_active", true)
      .neq("id", user.id)
      .order("full_name"),
    supabaseAdmin.auth.admin.getUserById(user.id).catch(() => ({ data: { user: null } })),
    getWorkSchedule(user.id),
    getProfileExtras(user.id),
    getEmployeeIdForUserInD1({ userId: user.id, email: user.email }).catch(() => null),
  ])

  const roles = user.roles ?? []
  const userMeta = (authAdminRes?.data?.user?.user_metadata ?? {}) as Record<string, unknown>
  const accessTier = ACCESS_TIER_DEFINITIONS[user.accessLevel]

  const currentApprovers = (approversData ?? []).map((a: any) => ({
    id: a.approver_id as string,
    name: (a.approver?.display_name || a.approver?.full_name || "Unknown") as string,
    job_title: (a.approver?.job_title ?? null) as string | null,
    priority: a.priority as number,
  }))

  const p: any = dbProfile ?? {}
  const mergedProfile = {
    id: user.id,
    full_name: p.full_name ?? user.full_name ?? "",
    display_name: p.display_name ?? user.display_name ?? null,
    email: p.email ?? user.email ?? "",
    job_title: p.designation ?? user.designation ?? null,
    phone: p.phone ?? (user as any).phone ?? null,
    department_id: p.department_id ?? (user as any).department_id ?? null,
    location_id: p.location_id ?? null,
    kiosk_pin: typeof userMeta.kiosk_pin === "string" ? userMeta.kiosk_pin : null,
    is_active: p.is_active ?? true,
    gender: p.gender ?? (user as any).gender ?? null,
    desk_extension: p.desk_extension ?? null,
    avatar_url: user.avatar_url ?? null,
    birthday: (bdayRow as any)?.birthday ?? null,
    joined_at: p.joining_date ?? (user as any).joining_date ?? null,
    ...extras,
  }

  return (
    <SettingsClient
      profile={mergedProfile}
      roles={roles}
      accessLabel={accessTier?.label ?? "Employee"}
      employeeId={employeeId}
      canEditOrgFields={canManageOrg(user.accessLevel)}
      departments={dept ?? []}
      locations={loc ?? []}
      currentApprovers={currentApprovers}
      allUsers={(allUsers ?? []) as { id: string; full_name: string; display_name: string | null; job_title: string | null }[]}
      schedule={schedule}
    />
  )
}
