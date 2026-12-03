"use client"

import { useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import { CalendarDays, ChevronLeft, ChevronRight, Send } from "lucide-react"
import { toast } from "sonner"

export interface LeaveCalendarRequest {
  id: string
  leave_type: string
  start_date: string
  end_date: string
  day_type: string
  reason: string | null
  status: string
}

const LEAVE_TYPE_OPTIONS = [
  { value: "personal", label: "Casual Leave" },
  { value: "annual", label: "Holiday Leave" },
  { value: "sick", label: "Medical Leave" },
  { value: "unpaid", label: "Unpaid Leave" },
]

function isoDate(year: number, monthIdx: number, day: number): string {
  return `${year}-${String(monthIdx + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`
}

export function LeaveCalendar({ requests }: { requests: LeaveCalendarRequest[] }) {
  const router = useRouter()
  const now = new Date()
  const [viewYear, setViewYear] = useState(now.getFullYear())
  const [viewMonth, setViewMonth] = useState(now.getMonth())

  // Interactive date selection
  const [leaveType, setLeaveType] = useState("personal")
  const [startDate, setStartDate] = useState<string | null>(null)
  const [endDate, setEndDate] = useState<string | null>(null)
  const [dayType, setDayType] = useState<"full" | "half_am" | "half_pm">("full")
  const [reason, setReason] = useState("")
  const [submitting, setSubmitting] = useState(false)

  // Map every calendar date to its strongest status (approved > pending > rejected)
  const statusByDate = useMemo(() => {
    const map = new Map<string, { status: string; leave_type: string }>()
    const rank: Record<string, number> = { approved: 3, pending: 2, rejected: 1 }

    for (const r of requests) {
      if (!["approved", "pending", "rejected"].includes(r.status)) continue
      const start = new Date(`${r.start_date}T00:00:00Z`)
      const end = new Date(`${r.end_date}T00:00:00Z`)
      for (let d = new Date(start); d <= end; d.setUTCDate(d.getUTCDate() + 1)) {
        const key = d.toISOString().slice(0, 10)
        const existing = map.get(key)
        if (!existing || (rank[r.status] || 0) >= (rank[existing.status] || 0)) {
          map.set(key, { status: r.status, leave_type: r.leave_type })
        }
      }
    }
    return map
  }, [requests])

  const firstDayOfWeek = new Date(viewYear, viewMonth, 1).getDay()
  const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate()
  const monthLabel = new Date(viewYear, viewMonth, 1).toLocaleDateString("en-IN", {
    month: "long",
    year: "numeric",
  })

  function handleDayClick(dateStr: string) {
    if (!startDate || (startDate && endDate)) {
      setStartDate(dateStr)
      setEndDate(null)
    } else if (dateStr < startDate) {
      setEndDate(startDate)
      setStartDate(dateStr)
    } else {
      setEndDate(dateStr)
    }
  }

  function isSelected(dateStr: string): boolean {
    if (!startDate) return false
    if (!endDate) return dateStr === startDate
    return dateStr >= startDate && dateStr <= endDate
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!startDate) {
      toast.error("Click a date (or start & end dates) on the calendar first.")
      return
    }
    if (!reason.trim()) {
      toast.error("Please enter a brief reason.")
      return
    }
    setSubmitting(true)
    try {
      const res = await fetch("/api/leave/request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          leave_type: leaveType,
          start_date: startDate,
          end_date: endDate || startDate,
          day_type: !endDate || endDate === startDate ? dayType : "full",
          reason: reason.trim(),
        }),
      })
      const data = await res.json()
      if (!res.ok) {
        toast.error(data.error || "Could not submit leave request.")
        return
      }
      toast.success("Leave request sent to your Direct Manager! Dates will turn GREEN once approved.")
      setStartDate(null)
      setEndDate(null)
      setReason("")
      router.refresh()
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="rounded-2xl border border-border bg-card p-5 shadow-sm space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold flex items-center gap-2">
            <CalendarDays className="h-4 w-4 text-orange-500" />
            Apply Leave on Calendar
          </h2>
          <p className="text-xs text-muted-foreground mt-0.5">
            Choose your leave type and click dates on the calendar. Dates automatically turn{" "}
            <strong className="text-emerald-400">GREEN</strong> when your manager approves.
          </p>
        </div>

        {/* Legend */}
        <div className="flex flex-wrap items-center gap-3 text-[11px] font-semibold">
          <span className="inline-flex items-center gap-1.5 text-emerald-400">
            <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" /> Approved
          </span>
          <span className="inline-flex items-center gap-1.5 text-amber-400">
            <span className="h-2.5 w-2.5 rounded-full bg-amber-500" /> Pending
          </span>
          <span className="inline-flex items-center gap-1.5 text-red-400">
            <span className="h-2.5 w-2.5 rounded-full bg-red-500" /> Rejected
          </span>
          <span className="inline-flex items-center gap-1.5 text-orange-400">
            <span className="h-2.5 w-2.5 rounded-full bg-orange-500" /> Selected
          </span>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
        {/* Interactive Month Grid */}
        <div className="lg:col-span-3 space-y-3">
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={() => {
                if (viewMonth === 0) {
                  setViewMonth(11)
                  setViewYear((y) => y - 1)
                } else {
                  setViewMonth((m) => m - 1)
                }
              }}
              className="rounded-lg border border-border p-1.5 hover:bg-muted cursor-pointer"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span className="text-sm font-bold">{monthLabel}</span>
            <button
              type="button"
              onClick={() => {
                if (viewMonth === 11) {
                  setViewMonth(0)
                  setViewYear((y) => y + 1)
                } else {
                  setViewMonth((m) => m + 1)
                }
              }}
              className="rounded-lg border border-border p-1.5 hover:bg-muted cursor-pointer"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>

          <div className="grid grid-cols-7 gap-1.5 text-center text-[11px] font-semibold text-muted-foreground">
            {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
              <div key={d} className="py-1">
                {d}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-7 gap-1.5">
            {Array.from({ length: firstDayOfWeek }).map((_, i) => (
              <div key={`pad-${i}`} />
            ))}
            {Array.from({ length: daysInMonth }).map((_, idx) => {
              const day = idx + 1
              const dateStr = isoDate(viewYear, viewMonth, day)
              const selected = isSelected(dateStr)
              const existing = statusByDate.get(dateStr)

              let cellCls =
                "border-border/60 bg-background/60 text-foreground hover:border-orange-500/60"
              if (selected) {
                cellCls =
                  "border-orange-500 bg-orange-500/25 text-orange-200 ring-2 ring-orange-500/40 font-bold"
              } else if (existing?.status === "approved") {
                cellCls =
                  "border-emerald-500 bg-emerald-500/25 text-emerald-300 font-bold"
              } else if (existing?.status === "pending") {
                cellCls =
                  "border-amber-500/70 bg-amber-500/20 text-amber-300 font-semibold"
              } else if (existing?.status === "rejected") {
                cellCls =
                  "border-red-500/60 bg-red-500/15 text-red-300"
              }

              return (
                <button
                  key={dateStr}
                  type="button"
                  onClick={() => handleDayClick(dateStr)}
                  title={
                    existing
                      ? `${existing.status.toUpperCase()} (${existing.leave_type})`
                      : `Click to select ${dateStr}`
                  }
                  className={`h-10 rounded-xl border text-xs transition-all cursor-pointer flex flex-col items-center justify-center ${cellCls}`}
                >
                  <span>{day}</span>
                </button>
              )
            })}
          </div>
        </div>

        {/* Quick Apply Form */}
        <form onSubmit={handleSubmit} className="lg:col-span-2 space-y-3.5 rounded-xl border border-border bg-background/50 p-4">
          <div>
            <label className="block text-xs font-semibold text-muted-foreground mb-1">
              Leave Type
            </label>
            <select
              value={leaveType}
              onChange={(e) => setLeaveType(e.target.value)}
              className="w-full h-10 rounded-xl border border-border bg-background px-3 text-sm font-medium"
            >
              {LEAVE_TYPE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="rounded-xl border border-border bg-card px-3.5 py-2.5 text-xs">
            <span className="text-muted-foreground">Selected Dates: </span>
            <strong className="text-foreground">
              {startDate
                ? endDate && endDate !== startDate
                  ? `${startDate} → ${endDate}`
                  : startDate
                : "Click date(s) on calendar"}
            </strong>
          </div>

          {(!endDate || endDate === startDate) && (
            <div>
              <label className="block text-xs font-semibold text-muted-foreground mb-1">
                Day Duration
              </label>
              <select
                value={dayType}
                onChange={(e) => setDayType(e.target.value as "full" | "half_am" | "half_pm")}
                className="w-full h-9 rounded-xl border border-border bg-background px-3 text-xs font-medium"
              >
                <option value="full">Full Day</option>
                <option value="half_am">Half Day (Morning)</option>
                <option value="half_pm">Half Day (Afternoon)</option>
              </select>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-muted-foreground mb-1">
              Reason *
            </label>
            <textarea
              rows={2}
              required
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Brief reason for leave..."
              className="w-full rounded-xl border border-border bg-background p-2.5 text-sm focus:border-orange-500 focus:outline-none"
            />
          </div>

          <button
            type="submit"
            disabled={submitting || !startDate}
            className="w-full h-10 rounded-xl bg-gradient-to-r from-red-600 to-orange-500 hover:opacity-95 text-xs font-bold text-white inline-flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer"
          >
            <Send className="h-3.5 w-3.5" />
            {submitting ? "Submitting..." : "Apply Leave for Selected Dates"}
          </button>
        </form>
      </div>
    </div>
  )
}
