import { supabaseAdmin } from "@/lib/supabase/admin"
import { redirect } from "next/navigation"
import ForgottenClockowutsClient from "./forgotten-clockouts-client"
import { getServerAccessContext } from "@/lib/rbac-server"

export const dynamic = "force-dynamic"

export default async function ForgottenClockoutsPage() {
  const caller = await getServerAccessContext()
  if (!caller) redirect("/login")
  if (!["founder", "admin", "director", "hr_admin", "reception"].includes(caller.access.accessLevel)) {
    redirect("/")
  }

  const db = supabaseAdmin as any
  const { data: alertsRaw } = await db
    .from("forgotten_clockout_alerts")
    .select("id, work_date, notified_at, user_id, user:user_profiles!forgotten_clockout_alerts_user_id_fkey(full_name, email, department_id)")
    .order("work_date", { ascending: false })
    .limit(500)

  const rawList: any[] = alertsRaw ?? []
  const deptIds = [...new Set(rawList.map((a: any) => a.user?.department_id).filter(Boolean))] as string[]
  const { data: depts } =
    deptIds.length > 0
      ? await supabaseAdmin.from("departments").select("id, name").in("id", deptIds)
      : { data: [] as { id: string; name: string }[] }
  const deptMap: Record<string, string> = Object.fromEntries((depts ?? []).map(d => [d.id, d.name]))

  const alerts = rawList.map((a: any) => ({
    ...a,
    user: a.user ? { ...a.user, departments: { name: deptMap[a.user.department_id] ?? null } } : null,
  }))

  return <ForgottenClockowutsClient alerts={alerts} />
}
