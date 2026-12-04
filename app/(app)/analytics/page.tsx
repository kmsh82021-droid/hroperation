export const dynamic = "force-dynamic"

import { redirect } from "next/navigation"
import { supabaseAdmin } from "@/lib/supabase/admin"
import { AnalyticsClient } from "./analytics-client"
import { getAllWorkSchedules } from "@/lib/actions/schedule"
import { getServerAccessContext } from "@/lib/rbac-server"
import { canViewAnalytics } from "@/lib/rbac"

export default async function AnalyticsPage() {
  const caller = await getServerAccessContext()
  if (!caller) redirect("/login")
  if (!canViewAnalytics(caller.access.accessLevel)) redirect("/")

  const year = new Date().getFullYear()
  const yearStart = year + "-01-01"
  const yearEnd = year + "-12-31"
  const today = new Date().toISOString().split("T")[0]

  const [
    { data: users },
    { data: attendance },
    { data: wfhRecords },
    { data: leaveRequests },
    { data: visitors },
    complaintsRes,
    feedbackRes,
    schedules,
  ] = await Promise.all([
    supabaseAdmin
      .from("user_profiles")
      .select("id, full_name, display_name")
      .eq("is_active", true)
      .order("full_name"),
    supabaseAdmin
      .from("attendance")
      .select("id, user_id, work_date, clock_in, clock_out, total_hours, status, early_leave, early_leave_reason, notes")
      .gte("work_date", yearStart)
      .lte("work_date", yearEnd)
      .order("work_date"),
    supabaseAdmin
      .from("wfh_records")
      .select("user_id, wfh_date, wfh_type")
      .gte("wfh_date", yearStart)
      .lte("wfh_date", yearEnd),
    supabaseAdmin
      .from("leave_requests")
      .select("user_id, leave_type, start_date, end_date, days_count, status")
      .lte("start_date", yearEnd)
      .gte("end_date", yearStart)
      .eq("status", "approved"),
    supabaseAdmin
      .from("visitors")
      .select("id, visitor_name, company, visit_date, checked_in_at, checked_out_at, status, guest_count")
      .gte("visit_date", yearStart)
      .lte("visit_date", yearEnd)
      .order("visit_date"),
    (supabaseAdmin as any)
      .from("complaints")
      .select("id, user_id, subject, severity, category, status, is_anonymous, created_at")
      .order("created_at", { ascending: false })
      .then((r: any) => r)
      .catch(() => ({ data: [] })),
    (supabaseAdmin as any)
      .from("feedback")
      .select("id, user_id, subject, category, status, created_at")
      .order("created_at", { ascending: false })
      .then((r: any) => r)
      .catch(() => ({ data: [] })),
    getAllWorkSchedules(),
  ])

  const normalizedAttendance = (attendance ?? []).map((a: any) => ({
    ...a,
    running_late: a.status === "late",
    late_reason: a.status === "late" ? a.notes : null,
    expected_arrival_time: null,
  }))

  return (
    <AnalyticsClient
      users={(users ?? []) as any}
      attendance={normalizedAttendance}
      wfhRecords={(wfhRecords ?? []) as any}
      leaveRequests={leaveRequests ?? []}
      visitors={visitors ?? []}
      complaints={complaintsRes?.data ?? []}
      feedbackItems={feedbackRes?.data ?? []}
      schedules={schedules}
      today={today}
    />
  )
}
