// ============================================================
// Visitor Reference Code Generator
// Format: MEM-YYYY-NNNN (e.g. MEM-2026-0421)
// Unique per day, sequential per day based on count.
// ============================================================

import { supabaseAdmin } from '@/lib/supabase/admin'
import {
    MAX_CREDITED_DAILY_HOURS,
    getIndianFestiveHolidaysSet,
} from '@/lib/indian-festive-holidays'

export async function generateVisitorReferenceCode(visitDate: string): Promise<string> {
    const year = new Date(visitDate).getFullYear()

    // Count existing bookings for this date to make the sequence number
    const { count } = await supabaseAdmin
        .from('visitors')
        .select('*', { count: 'exact', head: true })
        .gte('visit_date', `${year}-01-01`)
        .lt('visit_date', `${year + 1}-01-01`)

    const seq = ((count ?? 0) + 1).toString().padStart(4, '0')
    return `MEM-${year}-${seq}`
}

// ── Date utilities ───────────────────────────────────────────

export function formatDate(date: string | Date): string {
    return new Intl.DateTimeFormat('en-GB', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
    }).format(typeof date === 'string' ? new Date(date) : date)
}

export function formatDateTime(date: string | Date): string {
    return new Intl.DateTimeFormat('en-GB', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
    }).format(typeof date === 'string' ? new Date(date) : date)
}

// Fetch Zivic Nexus Indian Festive & National Holidays + any company-wide holiday calendar_events.
// Festive holidays (Holi, Diwali, Republic Day, Independence Day, etc.) are NEVER counted/deducted in leaves.
export async function fetchBankHolidays(): Promise<Set<string>> {
    const holidays = getIndianFestiveHolidaysSet()
    try {
        const { data } = await (supabaseAdmin as any)
            .from('calendar_events')
            .select('event_date, event_end_date')
            .eq('event_type', 'holiday')
            .eq('is_company_wide', true)

        for (const ev of (data ?? []) as Array<{ event_date?: string; event_end_date?: string | null }>) {
            if (!ev.event_date) continue
            const start = new Date(ev.event_date)
            const end = ev.event_end_date ? new Date(ev.event_end_date) : start
            if (Number.isNaN(start.getTime())) continue
            const cursor = new Date(start)
            let guard = 0
            while (cursor <= end && guard < 60) {
                holidays.add(cursor.toISOString().slice(0, 10))
                cursor.setUTCDate(cursor.getUTCDate() + 1)
                guard++
            }
        }
    } catch {
        // Fallback to built-in Indian festive holidays if DB query fails
    }
    return holidays
}

const DOW_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const

// Fetch the employee's contracted days from work_schedules.
// Falls back to Zivic Nexus standard Mon–Sat (6-day week) if no custom schedule exists.
async function fetchWorkedDays(userId: string): Promise<Set<string>> {
    const { data } = await (supabaseAdmin as any)
        .from('work_schedules')
        .select('work_days, hours_by_day')
        .eq('user_id', userId)
        .maybeSingle()

    if (Array.isArray(data?.work_days) && data.work_days.length > 0) {
        return new Set(data.work_days.map((d: string) => String(d).toLowerCase()))
    }

    if (data?.hours_by_day) {
        const hbd = data.hours_by_day as Record<string, number>
        const active = DOW_KEYS.filter(d => (hbd[d] ?? 0) > 0)
        if (active.length > 0) return new Set(active)
    }

    return new Set(['mon', 'tue', 'wed', 'thu', 'fri', 'sat'])
}

export async function calcWorkingDays(
    start: string,
    end: string,
    dayType: 'full' | 'half_am' | 'half_pm',
    userId?: string,
): Promise<number> {
    if (dayType !== 'full') return 0.5

    const [bankHolidays, workedDays] = await Promise.all([
        fetchBankHolidays(),
        userId ? fetchWorkedDays(userId) : Promise.resolve(new Set(['mon', 'tue', 'wed', 'thu', 'fri', 'sat'])),
    ])

    const startDate = new Date(start)
    const endDate = new Date(end)
    let days = 0
    const current = new Date(startDate)

    while (current <= endDate) {
        const dayKey = DOW_KEYS[current.getDay()]
        const iso = current.toISOString().slice(0, 10)
        // Only count contracted working days, excluding festive & national holidays
        if (workedDays.has(dayKey) && !bankHolidays.has(iso)) days++
        current.setDate(current.getDate() + 1)
    }

    return days
}

export function calcHoursWorked(
    clockIn: string | null,
    clockOut: string | null,
    breakStart: string | null,
    breakEnd: string | null
): number {
    if (!clockIn || !clockOut) return 0

    const inMs = new Date(clockIn).getTime()
    const outMs = new Date(clockOut).getTime()
    let worked = outMs - inMs

    if (breakStart && breakEnd) {
        const bsMs = new Date(breakStart).getTime()
        const beMs = new Date(breakEnd).getTime()
        worked -= (beMs - bsMs)
    }

    return Math.min(MAX_CREDITED_DAILY_HOURS, Math.max(0, worked / (1000 * 60 * 60)))
}
