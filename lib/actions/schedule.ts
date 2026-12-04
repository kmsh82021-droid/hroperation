'use server'

import { supabaseAdmin } from '@/lib/supabase/admin'
import { createClient } from '@/lib/supabase/server'
import { revalidatePath } from 'next/cache'
import { getServerAccessContext } from '@/lib/rbac-server'
import { canManageOrg } from '@/lib/rbac'
import type { WorkDayCode, WorkSchedule, HoursByDay } from '@/types/database'

const DAY_COLUMNS: Array<{ code: WorkDayCode; col: string }> = [
  { code: 'mon', col: 'mon_hours' },
  { code: 'tue', col: 'tue_hours' },
  { code: 'wed', col: 'wed_hours' },
  { code: 'thu', col: 'thu_hours' },
  { code: 'fri', col: 'fri_hours' },
  { code: 'sat', col: 'sat_hours' },
  { code: 'sun', col: 'sun_hours' },
]

const DEFAULT_WORK_DAYS: WorkDayCode[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat']
const DEFAULT_DAILY_HOURS = 9

function parseLiveScheduleRow(d: any): WorkSchedule {
  const workDays: WorkDayCode[] = []
  const hoursByDay: HoursByDay = {}

  for (const { code, col } of DAY_COLUMNS) {
    const val = Number(d?.[col] ?? 0)
    if (Number.isFinite(val) && val > 0) {
      workDays.push(code)
      hoursByDay[code] = val
    }
  }

  const finalWorkDays = workDays.length > 0 ? workDays : DEFAULT_WORK_DAYS
  const vals = finalWorkDays.map(day => hoursByDay[day] ?? DEFAULT_DAILY_HOURS)
  const avg = vals.length > 0 ? vals.reduce((s, v) => s + v, 0) / vals.length : DEFAULT_DAILY_HOURS

  return {
    user_id: d.user_id,
    work_days: finalWorkDays,
    daily_hours: Math.round(avg * 100) / 100,
    hours_by_day: Object.keys(hoursByDay).length > 0 ? hoursByDay : null,
    updated_at: d.updated_at ?? '',
  }
}

function toLiveColumns(userId: string, workDays: WorkDayCode[], hoursByDay: HoursByDay) {
  const active = new Set(workDays)
  const payload: Record<string, unknown> = {
    user_id: userId,
    updated_at: new Date().toISOString(),
  }
  for (const { code, col } of DAY_COLUMNS) {
    payload[col] = active.has(code) ? Number(hoursByDay[code] ?? DEFAULT_DAILY_HOURS) : 0
  }
  return payload
}

// ── Get schedule for any user (server-side use) ──────────────
export async function getWorkSchedule(userId: string): Promise<WorkSchedule> {
  const { data } = await (supabaseAdmin as any)
    .from('work_schedules')
    .select('user_id, mon_hours, tue_hours, wed_hours, thu_hours, fri_hours, sat_hours, sun_hours, updated_at')
    .eq('user_id', userId)
    .maybeSingle()

  if (!data) {
    return {
      user_id: userId,
      work_days: DEFAULT_WORK_DAYS,
      daily_hours: DEFAULT_DAILY_HOURS,
      hours_by_day: null,
      updated_at: '',
    }
  }
  return parseLiveScheduleRow(data)
}

// ── Get schedules for all users (analytics / staff summary) ──
export async function getAllWorkSchedules(): Promise<WorkSchedule[]> {
  const { data } = await (supabaseAdmin as any)
    .from('work_schedules')
    .select('user_id, mon_hours, tue_hours, wed_hours, thu_hours, fri_hours, sat_hours, sun_hours, updated_at')
  return (data ?? []).map(parseLiveScheduleRow)
}

// ── Get contracted hours for a specific employee on a date ───
export async function contractedHoursForDate(schedule: WorkSchedule | null, workDate: string): Promise<number> {
  if (!schedule) return DEFAULT_DAILY_HOURS
  if (schedule.hours_by_day) {
    const dow = new Date(workDate + 'T12:00:00').getDay()
    const dayCode = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'][dow] as WorkDayCode
    const perDay = (schedule.hours_by_day as HoursByDay)[dayCode]
    if (perDay !== undefined) return perDay
  }
  return schedule.daily_hours ?? DEFAULT_DAILY_HOURS
}

// ── Save schedule for any user (Founder / Admin / Director / HR Admin) ──
export async function saveWorkScheduleForUser(
  userId: string,
  workDays: WorkDayCode[],
  hoursByDay: HoursByDay,
): Promise<{ success: boolean; error?: string }> {
  const ctx = await getServerAccessContext()
  if (!ctx || !canManageOrg(ctx.access.accessLevel)) {
    return { success: false, error: 'Unauthorized: requires Admin, Director, or HR Admin.' }
  }

  if (workDays.length === 0) return { success: false, error: 'Select at least one working day' }

  const vals = workDays.map(d => hoursByDay[d] ?? DEFAULT_DAILY_HOURS)
  if (vals.some(v => v < 0.5 || v > 24)) return { success: false, error: 'Invalid daily hours' }

  const { error } = await (supabaseAdmin as any)
    .from('work_schedules')
    .upsert(toLiveColumns(userId, workDays, hoursByDay), { onConflict: 'user_id' })

  if (error) return { success: false, error: error.message }

  revalidatePath('/admin/users')
  revalidatePath('/analytics')
  return { success: true }
}

// ── Save own schedule (called from settings) ─────────────────
export async function saveWorkSchedule(
  workDays: WorkDayCode[],
  hoursByDay: HoursByDay,
): Promise<{ success: boolean; error?: string }> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { success: false, error: 'Not authenticated' }

  if (workDays.length === 0) return { success: false, error: 'Select at least one working day' }

  const vals = workDays.map(d => hoursByDay[d] ?? DEFAULT_DAILY_HOURS)
  if (vals.some(v => v < 0.5 || v > 24)) return { success: false, error: 'Invalid daily hours' }

  const { error } = await (supabaseAdmin as any)
    .from('work_schedules')
    .upsert(toLiveColumns(user.id, workDays, hoursByDay), { onConflict: 'user_id' })

  if (error) return { success: false, error: error.message }

  revalidatePath('/settings')
  revalidatePath('/')
  return { success: true }
}
