import { createClient } from "@/lib/supabase/server"
export const dynamic = "force-dynamic"

import { supabaseAdmin } from "@/lib/supabase/admin"
import DashboardClient from "./dashboard-client"
import { getNotifications } from "@/lib/actions/notifications"
import { getWorkSchedule } from "@/lib/actions/schedule"
import { calcExpectedHoursThisWeek, scheduledDaysPassedThisWeek, contractedHoursThisWeek } from "@/lib/schedule-helpers"
import { getServerAccessContext } from "@/lib/rbac-server"
import { canManageOrg } from "@/lib/rbac"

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
  const approvedUserIds = (myApproverRows ?? []).map((r: any) => r.user_id as string)
  const isLeaveApprover = approvedUserIds.length > 0

  const [
    { data: todayAttArr },
    { data: weekAtt },
    { data: balances },
    { data: lastYearAnnualBal },
    { count: pendingLeave },
    { count: myPendingLeave },
    { data: ownLeave },
    { count: visitorsCount },
    { data: diaryRemindersRaw },
    { data: myPendingRows },
    notifResult,
  ] = await Promise.all([
    supabaseAdmin
      .from("attendance")
      .select("clock_in, clock_out, work_date, status")
      .eq("user_id", userId)
      .eq("work_date", today)
      .order("clock_in", { ascending: false })
      .limit(1),
    supabaseAdmin
      .from("attendance")
      .select("total_hours, clock_in, clock_out")
      .eq("user_id", userId)
      .gte("work_date", weekStartStr),
    supabaseAdmin
      .from("leave_balances")
      .select("leave_type, total, used")
      .eq("user_id", userId)
      .eq("year", currentYear),
    supabaseAdmin
      .from("leave_balances")
      .select("total, used")
      .eq("user_id", userId)
      .eq("leave_type", "annual" as any)
      .eq("year", currentYear - 1)
      .maybeSingle(),
    isAdmin
      ? supabaseAdmin
          .from("leave_requests")
          .select("*", { count: "exact", head: true })
          .eq("status", "pending")
          .neq("user_id", userId)
      : isLeaveApprover
      ? supabaseAdmin
          .from("leave_requests")
          .select("*", { count: "exact", head: true })
          .eq("status", "pending")
          .in("user_id", approvedUserIds)
      : Promise.resolve({ count: 0, data: null, error: null }),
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
    supabase
      .from("diary_entries")
      .select("id, title, reminder_at, tags")
      .eq("user_id", userId)
      .not("reminder_at", "is", null)
      .gte("reminder_at", new Date().toISOString())
      .lte("reminder_at", sevenDaysFromNowStr)
      .order("reminder_at", { ascending: true })
      .limit(5),
    supabaseAdmin
      .from("leave_requests")
      .select("leave_type, days_count")
      .eq("user_id", userId)
      .eq("status", "pending"),
    getNotifications().catch(() => ({ notifications: [], badgeCount: 0 })),
  ])

  const pendingByType = new Map<string, number>()
  for (const r of myPendingRows ?? []) {
    pendingByType.set(r.leave_type, (pendingByType.get(r.leave_type) ?? 0) + Number(r.days_count ?? 0))
  }

  const maxCarry = 5
  let annualCarry = 0
  if (lastYearAnnualBal) {
    const remaining = Math.max(0, Number((lastYearAnnualBal as any).total) - Number((lastYearAnnualBal as any).used))
    annualCarry = Math.min(remaining, maxCarry)
  }

  const enrichedBalances = (balances ?? []).map((b: any) => ({
    ...b,
    pending: pendingByType.get(b.leave_type) ?? 0,
    carried_forward: b.leave_type === "annual" ? annualCarry : 0,
  }))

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
  const weekHours = completedWeekHours
  const expectedHoursThisWeek = calcExpectedHoursThisWeek(userSchedule)
  const contractedWeeklyHours = contractedHoursThisWeek(userSchedule)
  const { passed: scheduledDaysPassed, total: scheduledDaysTotal } = scheduledDaysPassedThisWeek(userSchedule)

  const notifications = notifResult.notifications

  const tomorrow = new Date()
  tomorrow.setDate(tomorrow.getDate() + 1)
  const tomorrowStr = tomorrow.toISOString().split("T")[0]
  const { data: tomorrowLateRecord } = await supabaseAdmin
    .from("attendance")
    .select("id, notes, status")
    .eq("user_id", userId)
    .eq("work_date", tomorrowStr)
    .eq("status", "late" as any)
    .maybeSingle()

  return (
    <DashboardClient
      userId={userId}
      clockedIn={clockedIn}
      clockInTime={clockInTime}
      clockInIso={clockInIso}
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
      preLoggedTomorrow={Boolean(tomorrowLateRecord)}
      tomorrowLateReason={(tomorrowLateRecord as any)?.notes ?? null}
    />
  )
}
