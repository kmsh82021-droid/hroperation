'use server'

// ============================================================
// Privacy Guard: All Wellness Hub data (mood check-ins, notes,
// stretching & breathing logs, personal wellness reminders, and
// preferences) is stored exclusively in each user's local browser
// storage (localStorage). Zivic Nexus never collects, monitors,
// or stores personal wellness data in any company database.
// ============================================================

export interface MoodCheckin {
  id: string
  user_id: string
  date: string
  rating: number
  note: string | null
  created_at: string
}

export interface WellnessEvent {
  id: string
  user_id: string
  title: string
  description: string | null
  type: string
  event_date: string
  event_time: string | null
  duration_mins: number
  location: string | null
  image_url: string | null
  max_participants: number | null
  recurring: string
  created_at: string
  organiser?: { full_name: string; display_name: string | null }
  rsvp_count?: number
  user_rsvp?: boolean
}

export interface StretchCompletion {
  id: string
  user_id: string
  session_type: string
  stretches_done: number
  duration_secs: number
  completed_at: string
}

export interface BreathingSession {
  id: string
  user_id: string
  technique: string
  duration_secs: number
  completed_at: string
}

export interface WellnessPrefs {
  new_event: boolean
  event_joined: boolean
  stretch_reminder: boolean
  stretch_reminder_times: string[]
  weekly_summary: boolean
  event_starting_soon: boolean
}

const DEFAULT_PREFS: WellnessPrefs = {
  new_event: false,
  event_joined: false,
  stretch_reminder: true,
  stretch_reminder_times: ['11:00', '15:00'],
  weekly_summary: false,
  event_starting_soon: false,
}

export async function getTodayMoodCheckin(): Promise<MoodCheckin | null> {
  return null
}

export async function submitMoodCheckin(): Promise<{ success: boolean; error?: string }> {
  return { success: false, error: 'Wellness data is stored exclusively in browser local storage.' }
}

export async function getMoodHistory(): Promise<MoodCheckin[]> {
  return []
}

export async function getWellnessEvents(): Promise<WellnessEvent[]> {
  return []
}

export async function getPastWellnessEvents(): Promise<WellnessEvent[]> {
  return []
}

export async function createWellnessEvent(): Promise<{ success: boolean; error?: string }> {
  return { success: false, error: 'Wellness data is stored exclusively in browser local storage.' }
}

export async function toggleEventRsvp(): Promise<{ success: boolean; joined?: boolean }> {
  return { success: false }
}

export async function deleteWellnessEvent(): Promise<{ success: boolean }> {
  return { success: false }
}

export async function logStretchSession(): Promise<{ success: boolean }> {
  return { success: false }
}

export async function getStretchHistory(): Promise<StretchCompletion[]> {
  return []
}

export async function logBreathingSession(): Promise<{ success: boolean }> {
  return { success: false }
}

export async function getBreathingHistory(): Promise<BreathingSession[]> {
  return []
}

export async function getWellnessPrefs(): Promise<WellnessPrefs> {
  return DEFAULT_PREFS
}

export async function saveWellnessPrefs(): Promise<{ success: boolean }> {
  return { success: false }
}

export async function adminGetStaffWellnessPrefs(): Promise<
  {
    id: string
    full_name: string
    display_name: string | null
    email: string
    stretch_reminder: boolean
  }[]
> {
  return []
}

export async function adminSetStretchReminder(): Promise<{ success: boolean }> {
  return { success: false }
}

export async function getAdminMoodStats(): Promise<{
  today: { avg: number; count: number }
  week: { avg: number; count: number }
  byUser: { name: string; avg: number; count: number }[]
  trend: { date: string; avg: number; count: number }[]
}> {
  return {
    today: { avg: 0, count: 0 },
    week: { avg: 0, count: 0 },
    byUser: [],
    trend: [],
  }
}
