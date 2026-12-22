import { createClient } from "@/lib/supabase/server"
import { redirect } from "next/navigation"
import AttendanceClient from "./attendance-client"
import { getServerAccessContext } from "@/lib/rbac-server"
import { getSupabase2Admin } from "@/lib/supabase/admin2"
import {
  canBypassClockInVerification,
  getMissingOnboardingCertificates,
} from "@/lib/rbac"
import { getIstDateString } from "@/lib/payroll"
import { addUtcDays } from "@/lib/absconding-engine"
import { listAttendanceDaysForUser } from "@/lib/attendance-monthly-mongo"

export const dynamic = "force-dynamic"

export default async function AttendancePage() {
  const caller = await getServerAccessContext()
  if (!caller) redirect("/login")

  const supabase = await createClient()
  const userId = caller.userId
  const today = getIstDateString()
  const yesterday = addUtcDays(today, -1)

  // Get this week's attendance records for the logged-in user (capped at today — no future pre-logs)
  const weekStart = new Date()
  weekStart.setDate(weekStart.getDate() - weekStart.getDay() + 1) // Monday
  weekStart.setHours(0, 0, 0, 0)
  const queryStart = weekStart.toISOString().split("T")[0] < yesterday ? weekStart.toISOString().split("T")[0] : yesterday

  const [records, { data: wfhRecord }] = await Promise.all([
    listAttendanceDaysForUser(userId, {
      startDate: queryStart,
      endDate: today,
      order: "asc",
    }),
    supabase
      .from("wfh_records")
      .select("wfh_date, notes, wfh_type")
      .eq("user_id", userId)
      .eq("wfh_date", today)
      .maybeSingle(),
  ])

  const nowMs = Date.now()
  const todayRecord =
    records?.find(r => r.work_date === today) ??
    records?.find(
      r =>
        r.work_date === yesterday &&
        r.clock_in &&
        !r.clock_out &&
        nowMs - new Date(r.clock_in).getTime() <= 18 * 3_600_000
    ) ??
    null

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

  const clientRecords = (records ?? []).map((r) => ({
    ...r,
    break_start: r.break_start ?? null,
    break_end: r.break_end ?? null,
    status: r.status ?? "present",
    running_late: r.status === "late",
    late_reason: r.status === "late" ? r.notes : null,
  }))
  const clientTodayRecord = todayRecord
    ? {
        ...todayRecord,
        break_start: todayRecord.break_start ?? null,
        break_end: todayRecord.break_end ?? null,
        status: todayRecord.status ?? "present",
        running_late: todayRecord.status === "late",
        late_reason: todayRecord.status === "late" ? todayRecord.notes : null,
      }
    : null

  return (
    <AttendanceClient
      records={clientRecords}
      todayRecord={clientTodayRecord}
      userId={userId}
      wfhToday={!!wfhRecord}
      wfhReason={wfhRecord?.notes ?? null}
      wfhType={(wfhRecord?.wfh_type as "full" | "half_am" | "half_pm") ?? null}
      canBypassVerification={canBypassVerification}
      missingCerts={missingCerts}
    />
  )
}
