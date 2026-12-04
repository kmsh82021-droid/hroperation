import { supabaseAdmin } from "@/lib/supabase/admin"
import { redirect } from "next/navigation"
import LeaveClient from "./leave-client"
import { getServerAccessContext } from "@/lib/rbac-server"

export const dynamic = "force-dynamic"

export default async function LeavePage() {
  const caller = await getServerAccessContext()
  if (!caller) redirect("/login")

  const currentYear = new Date().getFullYear()
  const lastYear = currentYear - 1

  const [{ data: balances }, { data: requests }, { data: lastYearBal }] = await Promise.all([
    supabaseAdmin
      .from("leave_balances")
      .select("id, user_id, year, leave_type, total, used, created_at")
      .eq("user_id", caller.userId)
      .eq("year", currentYear)
      .order("leave_type"),
    supabaseAdmin
      .from("leave_requests")
      .select("*")
      .eq("user_id", caller.userId)
      .order("created_at", { ascending: false }),
    supabaseAdmin
      .from("leave_balances")
      .select("total, used")
      .eq("user_id", caller.userId)
      .eq("leave_type", "annual" as any)
      .eq("year", lastYear)
      .maybeSingle(),
  ])

  const pendingByType = new Map<string, number>()
  for (const r of requests ?? []) {
    if (r.status === "pending") {
      pendingByType.set(r.leave_type, (pendingByType.get(r.leave_type) ?? 0) + Number(r.days_count ?? 0))
    }
  }

  const maxCarry = 5
  let annualCarry = 0
  if (lastYearBal) {
    const remaining = Math.max(0, Number((lastYearBal as any).total) - Number((lastYearBal as any).used))
    annualCarry = Math.min(remaining, maxCarry)
  }

  const enrichedBalances = (balances ?? []).map((b: any) => ({
    ...b,
    pending: pendingByType.get(b.leave_type) ?? 0,
    carried_forward: b.leave_type === "annual" ? annualCarry : 0,
  }))

  return <LeaveClient balances={enrichedBalances} requests={requests ?? []} />
}
