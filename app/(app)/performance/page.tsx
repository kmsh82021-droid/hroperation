"use client"

import { useEffect, useState } from "react"
import {
  Trophy,
  RefreshCw,
  AlertCircle,
  TrendingUp,
  CheckCircle2,
  ListChecks,
  Clock,
} from "lucide-react"
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  LineChart,
  Line,
  Cell,
} from "recharts"

interface LeaderboardRow {
  userId: string
  name: string
  email: string
  hierarchyBadge?: string
  usesDailySubtasks?: boolean
  presentDaysCount?: number
  hasAttendanceToCalculate?: boolean
  assigned: number
  completed: number
  assignedWeight: number
  completedWeight: number
  assignedTaskEfficiency?: number | null
  dailyTasksTotal?: number
  dailyTasksApproved?: number
  dailyTaskEfficiency?: number | null
  pendingReview: number
  inProgress: number
  missed: number
  efficiency: number
  efficiencyStatus?: "calculated" | "no_attendance"
}

interface DailyPoint {
  day: string
  assigned: number
  completed: number
  efficiency: number
}

function getBarColor(e: number): string {
  if (e >= 80) return "#10b981"
  if (e >= 50) return "#f97316"
  return "#ef4444"
}

export default function PerformanceBoardPage() {
  const now = new Date()
  const defaultMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`
  const [month, setMonth] = useState(defaultMonth)
  const [selfOnly, setSelfOnly] = useState(false)
  const [leaderboard, setLeaderboard] = useState<LeaderboardRow[]>([])
  const [dailySeries, setDailySeries] = useState<DailyPoint[]>([])
  const [summary, setSummary] = useState({
    totalAssigned: 0,
    totalCompleted: 0,
    totalAssignedWeight: 0,
    totalCompletedWeight: 0,
    teamEfficiency: 0,
    pendingReview: 0,
  })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  async function fetchBoard(targetMonth: string) {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch(`/api/performance?month=${encodeURIComponent(targetMonth)}`, {
        cache: "no-store",
      })
      const data = await res.json()
      if (!res.ok) {
        setError(data.error || "Could not load performance board.")
      } else {
        setSelfOnly(Boolean(data.selfOnly))
        setLeaderboard(data.leaderboard || [])
        setDailySeries(data.dailySeries || [])
        setSummary(
          data.summary || {
            totalAssigned: 0,
            totalCompleted: 0,
            teamEfficiency: 0,
            pendingReview: 0,
          }
        )
      }
    } catch {
      setError("Network error while loading performance board.")
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    fetchBoard(month)
  }, [month])

  const topThree = leaderboard
    .filter((r) => r.hasAttendanceToCalculate !== false && (r.assigned > 0 || (r.dailyTasksTotal ?? 0) > 0))
    .slice(0, 3)

  return (
    <div className="space-y-6 p-4 sm:p-6 max-w-7xl mx-auto">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight flex items-center gap-2.5">
            <Trophy className="h-7 w-7 text-orange-500" />
            {selfOnly ? "My Monthly Performance" : "Live Monthly Performance Board"}
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Attendance-gated efficiency (requires Clock-In &amp; Clock-Out):{" "}
            <strong>Duration-Scaled Assigned Tasks + Manager-Verified Daily Subtasks (IC / L1 / L2)</strong>
          </p>
        </div>

        <div className="flex items-center gap-2">
          <input
            type="month"
            value={month}
            onChange={(e) => setMonth(e.target.value)}
            className="h-10 rounded-xl border border-border bg-card px-3 text-xs font-bold"
          />
          <button
            type="button"
            onClick={() => fetchBoard(month)}
            disabled={loading}
            className="inline-flex items-center gap-2 h-10 rounded-xl border border-border bg-card px-4 text-xs font-semibold hover:bg-accent cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>
      </div>

      {error && (
        <div className="flex items-start gap-2.5 rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-500">
          <AlertCircle className="h-5 w-5 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {/* Team Summary KPIs */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-2xl border border-border bg-card p-4">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>{selfOnly ? "My Efficiency (E)" : "Team Efficiency (E)"}</span>
            <TrendingUp className="h-4 w-4 text-orange-500" />
          </div>
          <p className="mt-2 text-2xl font-extrabold text-orange-500">{summary.teamEfficiency}%</p>
        </div>
        <div className="rounded-2xl border border-border bg-card p-4">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Tasks Assigned (n)</span>
            <ListChecks className="h-4 w-4 text-blue-500" />
          </div>
          <p className="mt-2 text-2xl font-extrabold">{summary.totalAssigned}</p>
        </div>
        <div className="rounded-2xl border border-border bg-card p-4">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Approved Completed (m)</span>
            <CheckCircle2 className="h-4 w-4 text-emerald-500" />
          </div>
          <p className="mt-2 text-2xl font-extrabold text-emerald-500">{summary.totalCompleted}</p>
        </div>
        <div className="rounded-2xl border border-border bg-card p-4">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Awaiting Approval</span>
            <Clock className="h-4 w-4 text-amber-500" />
          </div>
          <p className="mt-2 text-2xl font-extrabold text-amber-500">{summary.pendingReview}</p>
        </div>
      </div>

      {/* Top 3 Podium (hidden in intern self-only mode) */}
      {!selfOnly && topThree.length > 0 && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          {topThree.map((person, idx) => {
            const medals = ["🥇 #1 Top Performer", "🥈 #2 Runner-Up", "🥉 #3 Performer"]
            return (
              <div
                key={person.userId}
                className={`rounded-2xl border p-5 ${
                  idx === 0
                    ? "border-orange-500/50 bg-gradient-to-br from-orange-500/15 via-card to-red-500/10"
                    : "border-border bg-card"
                }`}
              >
                <span className="text-xs font-extrabold uppercase tracking-wider text-orange-500">
                  {medals[idx]}
                </span>
                <h3 className="mt-2 text-lg font-extrabold text-foreground">{person.name}</h3>
                <p className="text-xs text-muted-foreground">{person.email}</p>
                <div className="mt-4 flex items-end justify-between">
                  <span className="text-3xl font-black text-foreground">{person.efficiency}%</span>
                  <div className="text-right">
                    <div className="text-xs font-bold text-violet-400">
                      {person.completedWeight} / {person.assignedWeight} pts
                    </div>
                    <div className="text-[11px] font-medium text-muted-foreground">
                      {person.completed} / {person.assigned} tasks
                    </div>
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* Charts */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Team Efficiency Bar Chart */}
        <div className="rounded-2xl border border-border bg-card p-5">
          <h2 className="text-sm font-bold mb-4">
            {selfOnly ? "My Monthly Efficiency (%)" : "Employee Monthly Efficiency (%)"}
          </h2>
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={leaderboard} margin={{ top: 10, right: 16, left: -10, bottom: 20 }}>
                <CartesianGrid strokeDasharray="3 3" opacity={0.15} />
                <XAxis dataKey="name" tick={{ fontSize: 11 }} interval={0} angle={-15} textAnchor="end" />
                <YAxis domain={[0, 100]} tick={{ fontSize: 11 }} unit="%" />
                <Tooltip formatter={(val: unknown) => [`${val}%`, "Efficiency (E)"]} />
                <Bar dataKey="efficiency" radius={[8, 8, 0, 0]}>
                  {leaderboard.map((entry) => (
                    <Cell key={entry.userId} fill={getBarColor(entry.efficiency)} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Daily Efficiency Trend Line Chart */}
        <div className="rounded-2xl border border-border bg-card p-5">
          <h2 className="text-sm font-bold mb-4">Cumulative Efficiency Trend ({month})</h2>
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={dailySeries} margin={{ top: 10, right: 16, left: -10, bottom: 10 }}>
                <CartesianGrid strokeDasharray="3 3" opacity={0.15} />
                <XAxis dataKey="day" tick={{ fontSize: 11 }} />
                <YAxis domain={[0, 100]} tick={{ fontSize: 11 }} unit="%" />
                <Tooltip formatter={(val: unknown) => [`${val}%`, "Cumulative Efficiency"]} />
                <Line
                  type="monotone"
                  dataKey="efficiency"
                  stroke="#f97316"
                  strokeWidth={3}
                  dot={{ r: 3 }}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Full Live Ranked Table */}
      <div className="overflow-hidden rounded-2xl border border-border bg-card">
        <div className="border-b border-border px-5 py-3.5 flex items-center justify-between">
          <h2 className="text-sm font-bold">
            {selfOnly ? `My Performance Breakdown — ${month}` : `All Team Members — ${month}`}
          </h2>
          <span className="text-xs text-muted-foreground">
            {selfOnly ? "Private — visible only to you & management" : "Visible to all active staff"}
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-border bg-muted/40 text-xs uppercase text-muted-foreground">
              <tr>
                <th className="px-4 py-3 font-semibold">#</th>
                <th className="px-4 py-3 font-semibold">Employee</th>
                <th className="px-4 py-3 font-semibold text-center">Present Days</th>
                <th className="px-4 py-3 font-semibold text-center">Assigned</th>
                <th className="px-4 py-3 font-semibold text-center">Completed</th>
                <th className="px-4 py-3 font-semibold text-center">Weight Pts</th>
                <th className="px-4 py-3 font-semibold text-center">Daily Subtasks</th>
                <th className="px-4 py-3 font-semibold text-center">Overdue</th>
                <th className="px-4 py-3 font-semibold">Attendance-Gated Efficiency</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {leaderboard.map((r, i) => (
                <tr key={r.userId} className="hover:bg-muted/20">
                  <td className="px-4 py-3 font-bold text-muted-foreground">{i + 1}</td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-1.5">
                      <span className="font-semibold text-foreground">{r.name}</span>
                      {r.hierarchyBadge && (
                        <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-bold text-muted-foreground">
                          {r.hierarchyBadge}
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-muted-foreground">{r.email}</div>
                  </td>
                  <td className="px-4 py-3 text-center font-bold tabular-nums">
                    {r.presentDaysCount ?? 0}d
                  </td>
                  <td className="px-4 py-3 text-center font-bold">{r.assigned}</td>
                  <td className="px-4 py-3 text-center font-bold text-emerald-500">{r.completed}</td>
                  <td className="px-4 py-3 text-center font-bold text-violet-400 tabular-nums">
                    {r.completedWeight} / {r.assignedWeight}
                  </td>
                  <td className="px-4 py-3 text-center text-xs font-semibold tabular-nums">
                    {r.usesDailySubtasks ? (
                      <span className="text-blue-400">
                        {r.dailyTasksApproved ?? 0} / {r.dailyTasksTotal ?? 0}
                      </span>
                    ) : (
                      <span className="text-muted-foreground">Exempt (L3+/Exec)</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-center font-semibold text-red-500">{r.missed}</td>
                  <td className="px-4 py-3 min-w-[210px]">
                    {r.hasAttendanceToCalculate === false ? (
                      <span className="inline-flex items-center rounded-full bg-slate-500/15 px-2.5 py-1 text-xs font-bold text-muted-foreground">
                        N/A (No Attendance)
                      </span>
                    ) : (
                      <div className="flex items-center gap-3">
                        <div className="flex-1 h-2.5 rounded-full bg-muted overflow-hidden">
                          <div
                            className="h-full rounded-full transition-all"
                            style={{
                              width: `${Math.min(100, r.efficiency)}%`,
                              backgroundColor: getBarColor(r.efficiency),
                            }}
                          />
                        </div>
                        <span className="w-12 text-right font-extrabold tabular-nums">
                          {r.assigned > 0 || (r.dailyTasksTotal ?? 0) > 0
                            ? `${r.efficiency}%`
                            : "—"}
                        </span>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
