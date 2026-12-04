import { supabaseAdmin } from "@/lib/supabase/admin"
import { redirect } from "next/navigation"
import LeaveClient from "./leave-client"
import { getServerAccessContext } from "@/lib/rbac-server"
import { getUserLeaveBalancesForYear } from "@/lib/leave-balance-server"

export const dynamic = "force-dynamic"

export default async function LeavePage() {
  const caller = await getServerAccessContext()
  if (!caller) redirect("/login")

  const currentYear = new Date().getFullYear()

  const [{ balances: enrichedBalances }, { data: requests }] = await Promise.all([
    getUserLeaveBalancesForYear(caller.userId, currentYear),
    supabaseAdmin
      .from("leave_requests")
      .select("*")
      .eq("user_id", caller.userId)
      .order("created_at", { ascending: false }),
  ])

  return <LeaveClient balances={enrichedBalances} requests={requests ?? []} />
}
