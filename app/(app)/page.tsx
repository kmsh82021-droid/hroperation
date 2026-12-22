import { createClient } from "@/lib/supabase/server"
export const dynamic = "force-dynamic"

import { supabaseAdmin } from "@/lib/supabase/admin"
import DashboardClient from "./dashboard-client"
import { getNotifications } from "@/lib/actions/notifications"
import { listAttendanceDaysForUser } from "@/lib/attendance-monthly-mongo"
import { getWorkSchedule } from "@/lib/actions/schedule"
import { calcExpectedHoursThisWeek, scheduledDaysPassedThisWeek, contractedHoursThisWeek } from "@/lib/schedule-helpers"
import { getServerAccessContext } from "@/lib/rbac-server"
import { canManageOrg } from "@/lib/rbac"
import { getUserLeaveBalancesForYear } from "@/lib/leave-balance-server"

export default async function DashboardPage() {
  const caller = await getServerAccessContext()
  if (!caller) return null

  const supabase = await createClient()
  const userId = caller.userId
  const today = new Date().toISOString().split("T")[0]
  const currentYear = new Date().getFullYear()
  const weekStart = new Date()
  weekStart.setDate(weekStart.getDate() - ((weekStart.getDay() + 6) % 7))
  const weekStartStr = weekStart.toISOString().split("T")[0]

  const thirtyDaysAgo = new Date()
  thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30)
  const thirtyDaysAgoStr = thirtyDaysAgo.toISOString()
  const sevenDaysFromNow = new Date()
  sevenDaysFromNow.setDate(sevenDaysFromNow.getDate() + 7)
  const sevenDaysFromNowStr = sevenDaysFromNow.toISOString()

  const userSchedule = await getWorkSchedule(userId)

  const isAdmin = canManageOrg(caller.access.accessLevel)
  const isReception = caller.access.accessLevel === "reception" || caller.dbRoles.includes("reception")
  const displayName = caller.displayName

  const { data: myApproverRows } = await supabaseAdmin
    .from("user_approvers")
    .select("user_id")
    .eq("approver_id", userId)
  const approvedUserIds = (myApproverRows ?? [])
    .map((r: any) => String(r.user_id))
    .filter((id: string) => Boolean(id) && id !== userId)

  const tomorrow = new Date()
  tomorrow.setDate(tomorrow.getDate() + 1)
  const tomorrowStr = tomorrow.toISOString().split("T")[0]
  const attStartStr =
    weekStartStr < thirtyDaysAgoStr.slice(0, 10) ? weekStartStr : thirtyDaysAgoStr.slice(0, 10)

  const [
    allRecentAtt,
    leaveBalancesResult,
    pendingLeave,
    { count: myPendingLeave },
    { data: ownLeave },
    { count: visitorsCount },
    { data: diaryRemindersRaw },
    notifResult,
  ] = await Promise.all([
    listAttendanceDaysForUser(userId, {
      startDate: attStartStr,
      endDate: tomorrowStr,
      order: "asc",
    }),
    getUserLeaveBalancesForYear(userId, currentYear),
    isAdmin
      ? supabaseAdmin
          .from("leave_requests")
          .select("*", { count: "exact", head: true })
          .eq("status", "pending")
          .neq("user_id", userId)
          .then(res => res.count ?? 0)
      : Promise.all([
          supabaseAdmin
            .from("leave_requests")
            .select("id")
            .eq("status", "pending")
            .eq("approver_id", userId)
            .neq("user_id", userId),
          approvedUserIds.length > 0
            ? supabaseAdmin
                .from("leave_requests")
                .select("id")
                .eq("status", "pending")
                .in("user_id", approvedUserIds)
                .neq("user_id", userId)
            : Promise.resolve({ data: [] as Array<{ id: string }> }),
        ]).then(([directRes, reporteeRes]) => {
          const ids = new Set<string>()
          for (const r of directRes.data ?? []) if (r.id) ids.add(r.id)
          for (const r of reporteeRes.data ?? []) if (r.id) ids.add(r.id)
          return ids.size
        }),
    supabaseAdmin
      .from("leave_requests")
      .select("*", { count: "exact", head: true })
      .eq("user_id", userId)
      .eq("status", "pending"),
    supabaseAdmin
      .from("leave_requests")
      .select("id, leave_type, start_date, end_date, days_count, status, created_at, updated_at")
      .eq("user_id", userId)
      .gte("updated_at", thirtyDaysAgoStr)
      .order("updated_at", { ascending: false })
      .limit(6),
    isAdmin || isReception
      ? supabaseAdmin.from("visitors").select("*", { count: "exact", head: true }).eq("visit_date", today)
      : Promise.resolve({ count: 0, data: null, error: null }),
    // Diary entries are strictly stored in browser localStorage (never in company databases)
    Promise.resolve({ data: [] as any[], error: null }),
    Promise.race([
      getNotifications().catch(() => ({ notifications: [], badgeCount: 0 })),
      new Promise<{ notifications: any[]; badgeCount: number }>((resolve) =>
        setTimeout(() => resolve({ notifications: [], badgeCount: 0 }), 2500)
      ),
    ]),
  ])

  const todayAttArr = allRecentAtt.filter((r) => r.work_date === today)
  const weekAtt = allRecentAtt.filter((r) => r.work_date >= weekStartStr && r.work_date <= today)
  const monthlyAttRaw = allRecentAtt.filter(
    (r) => r.work_date >= thirtyDaysAgoStr.slice(0, 10) && r.work_date <= today
  )
  const tomorrowLateRecord =
    allRecentAtt.find((r) => r.work_date === tomorrowStr && r.status === "late") ?? null

  const enrichedBalances = leaveBalancesResult.balances

  const visitorsToday = visitorsCount ?? 0
  const diaryReminders: any[] = diaryRemindersRaw ?? []

  const todayAtt = todayAttArr?.[0] ?? null
  const clockedIn = !!todayAtt?.clock_in && !todayAtt?.clock_out
  const clockInTime = todayAtt?.clock_in
    ? new Date(todayAtt.clock_in).toLocaleTimeString("en-IN", {
        hour: "2-digit",
        minute: "2-digit",
        timeZone: "Asia/Kolkata",
      })
    : null
  const clockOutTime = todayAtt?.clock_out
    ? new Date(todayAtt.clock_out).toLocaleTimeString("en-IN", {
        hour: "2-digit",
        minute: "2-digit",
        timeZone: "Asia/Kolkata",
      })
    : null
  const completedWeekHours = (weekAtt ?? []).reduce(
    (s: number, r: { total_hours: number | null; clock_in?: string | null; clock_out?: string | null }) => {
      const h =
        r.total_hours != null
          ? r.total_hours
          : r.clock_in && r.clock_out
          ? Math.round(Math.max(0, (new Date(r.clock_out).getTime() - new Date(r.clock_in).getTime()) / 36000)) / 100
          : 0
      return s + h
    },
    0
  )
  const clockInIso = todayAtt?.clock_in ?? null
  const clockOutIso = todayAtt?.clock_out ?? null
  const weekHours = completedWeekHours
  const expectedHoursThisWeek = calcExpectedHoursThisWeek(userSchedule)
  const contractedWeeklyHours = contractedHoursThisWeek(userSchedule)
  const { passed: scheduledDaysPassed, total: scheduledDaysTotal } = scheduledDaysPassedThisWeek(userSchedule)

  const notifications = notifResult.notifications

  return (
    <DashboardClient
      userId={userId}
      clockedIn={clockedIn}
      clockInTime={clockInTime}
      clockInIso={clockInIso}
      clockOutTime={clockOutTime}
      clockOutIso={clockOutIso}
      completedWeekHours={completedWeekHours}
      weekHours={weekHours}
      expectedHoursThisWeek={expectedHoursThisWeek}
      contractedWeeklyHours={contractedWeeklyHours}
      scheduledDaysPassed={scheduledDaysPassed}
      scheduledDaysTotal={scheduledDaysTotal}
      leaveBalances={enrichedBalances}
      pendingApprovals={pendingLeave ?? 0}
      myPendingLeave={myPendingLeave ?? 0}
      visitorsToday={visitorsToday}
      notifications={notifications.slice(0, 8)}
      isAdmin={isAdmin}
      isReception={isReception}
      displayName={displayName}
      diaryReminders={diaryReminders}
      leaveRequests={ownLeave ?? []}
      monthlyAttendance={monthlyAttRaw ?? []}
      preLoggedTomorrow={Boolean(tomorrowLateRecord)}
      tomorrowLateReason={(tomorrowLateRecord as any)?.notes ?? null}
    />
  )
}
