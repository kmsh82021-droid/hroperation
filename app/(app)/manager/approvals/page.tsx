import { supabaseAdmin } from "@/lib/supabase/admin"
import { redirect } from "next/navigation"
import { getServerAccessContext } from "@/lib/rbac-server"
import { canEditAttendance, canResendLeaveNotifications } from "@/lib/rbac"
import ApprovalsClient from "./approvals-client"

export const dynamic = "force-dynamic"

export default async function ApprovalsPage() {
  const caller = await getServerAccessContext()
  if (!caller) redirect("/login")

  const accessLevel = caller.access.accessLevel
  const canReviewAllLeaves = canResendLeaveNotifications(accessLevel)
  const canReviewCorrections = canEditAttendance(accessLevel)

  // HR Admin / Director / Admin / Founder see all pending leave (except their own — anti-self-approval).
  // Managers / designated approvers see pending requests where they are `approver_id`
  // OR assigned in `user_approvers` (priority 1-3), strictly excluding their own requests.
  let leaveRequests: any[] = []
  const correctionsQuery = supabaseAdmin
    .from("attendance_corrections")
    .select("*, user:user_profiles!attendance_corrections_user_id_fkey(full_name, email), attendance(work_date)")
    .eq("status", "submitted")
    .neq("user_id", caller.userId)
    .order("created_at", { ascending: true })

  if (canReviewAllLeaves) {
    const [{ data: allLeaves }, { data: corrections }] = await Promise.all([
      supabaseAdmin
        .from("leave_requests")
        .select("*, user:user_profiles!leave_requests_user_id_fkey(full_name, email)")
        .eq("status", "pending")
        .neq("user_id", caller.userId)
        .order("created_at", { ascending: true }),
      canReviewCorrections ? correctionsQuery : Promise.resolve({ data: [] }),
    ])
    leaveRequests = allLeaves ?? []
    return (
      <ApprovalsClient
        leaveRequests={leaveRequests}
        corrections={corrections ?? []}
        isAdmin={canReviewAllLeaves}
      />
    )
  }

  const [{ data: approverRows }, { data: directAssigned }, { data: corrections }] = await Promise.all([
    supabaseAdmin
      .from("user_approvers")
      .select("user_id")
      .eq("approver_id", caller.userId),
    supabaseAdmin
      .from("leave_requests")
      .select("*, user:user_profiles!leave_requests_user_id_fkey(full_name, email)")
      .eq("status", "pending")
      .eq("approver_id", caller.userId)
      .neq("user_id", caller.userId)
      .order("created_at", { ascending: true }),
    canReviewCorrections ? correctionsQuery : Promise.resolve({ data: [] }),
  ])

  const approvedUserIds = (approverRows ?? [])
    .map((r: { user_id: string }) => r.user_id)
    .filter((id: string) => Boolean(id) && id !== caller.userId)

  const { data: reporteePending } =
    approvedUserIds.length > 0
      ? await supabaseAdmin
          .from("leave_requests")
          .select("*, user:user_profiles!leave_requests_user_id_fkey(full_name, email)")
          .eq("status", "pending")
          .in("user_id", approvedUserIds)
          .neq("user_id", caller.userId)
          .order("created_at", { ascending: true })
      : { data: [] }

  const seen = new Set<string>()
  leaveRequests = [...(directAssigned ?? []), ...(reporteePending ?? [])]
    .filter((r: any) => {
      if (!r?.id || seen.has(r.id)) return false
      seen.add(r.id)
      return true
    })
    .sort((a: any, b: any) => String(a.created_at ?? "").localeCompare(String(b.created_at ?? "")))

  return (
    <ApprovalsClient
      leaveRequests={leaveRequests}
      corrections={corrections ?? []}
      isAdmin={canReviewAllLeaves}
    />
  )
}
