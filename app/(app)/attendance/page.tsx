import { createClient } from "@/lib/supabase/server"
import { redirect } from "next/navigation"
import AttendanceClient from "./attendance-client"
import { getServerAccessContext } from "@/lib/rbac-server"
import { getSupabase2Admin } from "@/lib/supabase/admin2"
import {
  canBypassClockInVerification,
  getMissingOnboardingCertificates,
} from "@/lib/rbac"

export const dynamic = "force-dynamic"

export default async function AttendancePage() {
  const caller = await getServerAccessContext()
  if (!caller) redirect("/login")

  const supabase = await createClient()
  const userId = caller.userId
  const today = new Date().toISOString().split("T")[0]

  // Get this week's attendance records for the logged-in user (capped at today — no future pre-logs)
  const weekStart = new Date()
  weekStart.setDate(weekStart.getDate() - weekStart.getDay() + 1) // Monday
  weekStart.setHours(0, 0, 0, 0)

  const [{ data: records }, { data: wfhRecord }] = await Promise.all([
    supabase
      .from("attendance")
      .select("*")
      .eq("user_id", userId)
      .gte("work_date", weekStart.toISOString().split("T")[0])
      .lte("work_date", today)
      .order("work_date", { ascending: true }),
    supabase
      .from("wfh_records")
      .select("wfh_date, notes, wfh_type")
      .eq("user_id", userId)
      .eq("wfh_date", today)
      .maybeSingle(),
  ])

  const todayRecord = records?.find(r => r.work_date === today) ?? null

  const canBypassVerification = canBypassClockInVerification(caller.access.accessLevel)
  let missingCerts: string[] = []
  if (caller.access.accessLevel !== "founder") {
    const sb2 = getSupabase2Admin()
    if (sb2) {
      const { data: ob } = await sb2
        .from("employee_onboarding_profiles")
        .select("documents")
        .eq("user_id", userId)
        .maybeSingle()
      missingCerts = getMissingOnboardingCertificates(
        (ob as any)?.documents,
        caller.access.accessLevel
      )
    } else {
      missingCerts = getMissingOnboardingCertificates(null, caller.access.accessLevel)
    }
  }

  return (
    <AttendanceClient
      records={records ?? []}
      todayRecord={todayRecord}
      userId={userId}
      wfhToday={!!wfhRecord}
      wfhReason={wfhRecord?.notes ?? null}
      wfhType={(wfhRecord?.wfh_type as "full" | "half_am" | "half_pm") ?? null}
      canBypassVerification={canBypassVerification}
      missingCerts={missingCerts}
    />
  )
}
