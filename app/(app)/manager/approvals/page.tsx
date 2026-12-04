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
  // Managers / designated approvers see pending requests assigned to them (except their own).
  let leaveQuery = supabaseAdmin
    .from("leave_requests")
    .select("*, user:user_profiles!leave_requests_user_id_fkey(full_name, email)")
    .eq("status", "pending")
    .neq("user_id", caller.userId)
    .order("created_at", { ascending: true })

  if (!canReviewAllLeaves) {
    leaveQuery = leaveQuery.eq("approver_id", caller.userId)
  }

  // Attendance corrections: Founder / Admin / Director / HR Admin / Reception (except their own)
  const correctionsQuery = supabaseAdmin
    .from("attendance_corrections")
    .select("*, user:user_profiles!attendance_corrections_user_id_fkey(full_name, email), attendance(work_date)")
    .eq("status", "submitted")
    .neq("user_id", caller.userId)
    .order("created_at", { ascending: true })

  const [{ data: leaveRequests }, { data: corrections }] = await Promise.all([
    leaveQuery,
    canReviewCorrections ? correctionsQuery : Promise.resolve({ data: [] }),
  ])

  return (
    <ApprovalsClient
      leaveRequests={leaveRequests ?? []}
      corrections={corrections ?? []}
      isAdmin={canReviewAllLeaves}
    />
  )
}
