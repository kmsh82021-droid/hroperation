import { supabaseAdmin } from "@/lib/supabase/admin"
import { redirect } from "next/navigation"
import { LeaveRecordsClient } from "./leave-records-client"
import { getServerAccessContext } from "@/lib/rbac-server"

export const dynamic = "force-dynamic"

export default async function LeaveRecordsPage() {
  const caller = await getServerAccessContext()
  if (!caller) redirect("/login")
  if (!["founder", "admin", "director", "hr_admin", "hr_executive", "accounts"].includes(caller.access.accessLevel)) {
    redirect("/")
  }

  const { data: requests } = await supabaseAdmin
    .from("leave_requests")
    .select(`
      id, leave_type, start_date, end_date, days_count, day_type, status, reviewed_at, created_at,
      employee:user_profiles!leave_requests_user_id_fkey(full_name, display_name, email),
      approver:user_profiles!leave_requests_approver_id_fkey(full_name, display_name)
    `)
    .in("status", ["approved", "withdrawn"])
    .order("start_date", { ascending: false })
    .limit(200)

  return <LeaveRecordsClient requests={(requests ?? []) as any} />
}
