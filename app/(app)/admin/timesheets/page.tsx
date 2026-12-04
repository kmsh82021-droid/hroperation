import { supabaseAdmin } from "@/lib/supabase/admin"
import { redirect } from "next/navigation"
import { TimesheetsClient } from "@/app/(app)/timesheets/timesheets-client"
import { DateRangeSelector } from "@/app/(app)/timesheets/date-range-selector"
import { getWorkSchedule } from "@/lib/actions/schedule"
import { getServerAccessContext } from "@/lib/rbac-server"

export const dynamic = "force-dynamic"

function defaultRange() {
  const now = new Date()
  const from = new Date(now.getFullYear(), now.getMonth(), 1).toISOString().split("T")[0]
  const to = new Date(now.getFullYear(), now.getMonth() + 1, 0).toISOString().split("T")[0]
  return { from, to }
}

export default async function AdminMyTimesheetPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string }>
}) {
  const caller = await getServerAccessContext()
  if (!caller) redirect("/login")
  if (!["founder", "admin"].includes(caller.access.accessLevel)) redirect("/")

  const params = await searchParams
  const { from: defaultFrom, to: defaultTo } = defaultRange()
  const from = params.from ?? defaultFrom
  const to = params.to ?? defaultTo
  const userId = caller.userId

  const [{ data: records }, { data: wfhRecords }, scheduleData] = await Promise.all([
    supabaseAdmin
      .from("attendance")
      .select("id, work_date, clock_in, clock_out, total_hours, status, early_leave, early_leave_reason, notes")
      .eq("user_id", userId)
      .gte("work_date", from)
      .lte("work_date", to),
    supabaseAdmin
      .from("wfh_records")
      .select("wfh_date, wfh_type")
      .eq("user_id", userId)
      .gte("wfh_date", from)
      .lte("wfh_date", to),
    getWorkSchedule(userId),
  ])

  const DOW_CODES = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const
  function contractedHours(dateStr: string, wfhType: string): number {
    const dow = new Date(dateStr + "T00:00:00Z").getUTCDay()
    const dayCode = DOW_CODES[dow]
    const full = scheduleData?.hours_by_day?.[dayCode] ?? scheduleData?.daily_hours ?? 9
    return wfhType === "half_am" || wfhType === "half_pm" ? full / 2 : full
  }

  const wfhDateMap = new Map<string, string>(
    (wfhRecords ?? []).map((w: any) => [w.wfh_date as string, w.wfh_type ?? "full"])
  )
  const attendanceDates = new Set((records ?? []).map((r: any) => r.work_date))

  const wfhOnlyRows = (wfhRecords ?? [])
    .filter((w: any) => !attendanceDates.has(w.wfh_date))
    .map((w: any) => ({
      id: `wfh-only-${w.wfh_date}`,
      work_date: w.wfh_date,
      clock_in: null,
      clock_out: null,
      total_hours: contractedHours(w.wfh_date, w.wfh_type ?? "full"),
      status: "wfh",
    }))

  const mergedRecords = (records ?? []).map((r: any) => {
    const wType = wfhDateMap.get(r.work_date)
    if (!wType) return r
    return {
      ...r,
      status: "wfh",
      total_hours: r.total_hours == null || r.total_hours === 0 ? contractedHours(r.work_date, wType) : r.total_hours,
    }
  })

  const allRecords = [...mergedRecords, ...wfhOnlyRows].sort((a, b) => b.work_date.localeCompare(a.work_date))
  const myName = caller.displayName

  return (
    <div className="space-y-6 p-4 md:p-6">
      <div>
        <h1 className="text-2xl font-bold text-foreground">My Timesheet</h1>
        <p className="text-sm text-muted-foreground">
          {myName} · {from} to {to}
        </p>
      </div>

      <DateRangeSelector userId={userId} from={from} to={to} basePath="/admin/timesheets" />

      <TimesheetsClient
        key={`${userId}-${from}-${to}`}
        records={allRecords}
        isAdmin={false}
        viewingName={myName}
        viewingUserId={userId}
        from={from}
        to={to}
        hideExportAll
      />
    </div>
  )
}
