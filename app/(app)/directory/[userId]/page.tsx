import { supabaseAdmin } from "@/lib/supabase/admin"
import { getProfileExtras } from "@/lib/actions/settings"
import { redirect } from "next/navigation"
import { ProfileClient } from "./profile-client"
import { getServerAccessContext } from "@/lib/rbac-server"
import { isPrivilegedDirectoryViewer } from "@/lib/rbac"
import { getEmployeeIdForUserInD1 } from "@/lib/offers-d1"

export const dynamic = "force-dynamic"

export default async function StaffProfilePage({ params }: { params: Promise<{ userId: string }> }) {
  const { userId } = await params
  const caller = await getServerAccessContext()
  if (!caller) redirect("/login")

  const today = new Date().toISOString().split("T")[0]
  const canSeeInactive = isPrivilegedDirectoryViewer(caller.access.accessLevel) || caller.userId === userId

  let profileQuery = supabaseAdmin
    .from("user_profiles")
    .select("id, full_name, display_name, designation, email, phone, gender, department_id, is_active, joining_date, created_at")
    .eq("id", userId)

  if (!canSeeInactive) {
    profileQuery = profileQuery.eq("is_active", true)
  }

  const [
    { data: profile },
    { data: todayAtt },
    { data: todayWfh },
    { data: activeLeave },
    { data: dept },
    authAdminRes,
    extras,
  ] = await Promise.all([
    profileQuery.maybeSingle(),
    supabaseAdmin
      .from("attendance")
      .select("clock_in, clock_out, status")
      .eq("user_id", userId)
      .eq("work_date", today)
      .maybeSingle(),
    supabaseAdmin
      .from("wfh_records")
      .select("wfh_type")
      .eq("user_id", userId)
      .eq("wfh_date", today)
      .maybeSingle(),
    supabaseAdmin
      .from("leave_requests")
      .select("leave_type")
      .eq("user_id", userId)
      .eq("status", "approved")
      .lte("start_date", today)
      .gte("end_date", today)
      .maybeSingle(),
    supabaseAdmin.from("departments").select("id, name"),
    supabaseAdmin.auth.admin.getUserById(userId).catch(() => ({ data: { user: null } })),
    getProfileExtras(userId),
  ])

  if (!profile) redirect("/directory")

  const deptName = (dept ?? []).find((d: any) => d.id === (profile as any).department_id)?.name ?? null

  let statusType: "in_office" | "wfh" | "on_leave" | "running_late" | "clocked_out" | "not_in" = "not_in"
  if (activeLeave) statusType = "on_leave"
  else if (todayWfh) statusType = "wfh"
  else if ((todayAtt as any)?.status === "late" && !(todayAtt as any)?.clock_in) statusType = "running_late"
  else if ((todayAtt as any)?.clock_in && !(todayAtt as any)?.clock_out) statusType = "in_office"
  else if ((todayAtt as any)?.clock_in && (todayAtt as any)?.clock_out) statusType = "clocked_out"

  const joinedRaw = (profile as any).joining_date ?? (profile as any).created_at
  const joinedDate = new Date(
    typeof joinedRaw === "string" && joinedRaw.length === 10 ? joinedRaw + "T12:00:00" : joinedRaw
  )
  const now = new Date()
  const months = (now.getFullYear() - joinedDate.getFullYear()) * 12 + (now.getMonth() - joinedDate.getMonth())
  const years = Math.floor(months / 12)
  const remMonths = months % 12
  const sinceLabel =
    years > 0
      ? `${years} year${years > 1 ? "s" : ""}${remMonths > 0 ? ` ${remMonths}m` : ""}`
      : months > 0
      ? `${months} month${months > 1 ? "s" : ""}`
      : "Just joined"
  const joinedYear = joinedDate.getFullYear()
  const joinedAtISO = (profile as any).joining_date ?? joinedDate.toISOString().split("T")[0]

  const userMeta = (authAdminRes?.data?.user?.user_metadata ?? {}) as Record<string, unknown>
  const avatarUrl = typeof userMeta.avatar_url === "string" ? userMeta.avatar_url : null
  const employeeId = await getEmployeeIdForUserInD1({
    userId,
    email: (profile as any).email,
  }).catch(() => null)

  const mergedProfile = {
    ...profile,
    job_title: (profile as any).designation ?? null,
    desk_extension: null,
    avatar_url: avatarUrl,
    ...extras,
  }

  return (
    <ProfileClient
      profile={mergedProfile as any}
      deptName={deptName}
      statusType={statusType}
      sinceLabel={sinceLabel}
      joinedYear={joinedYear}
      birthdayDisplay={null}
      employeeId={employeeId}
      isOwnProfile={caller.userId === userId}
      joinedAtISO={joinedAtISO}
    />
  )
}
