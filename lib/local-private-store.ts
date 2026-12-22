// ============================================================
// Browser-Only Private Local Storage for Diary & Wellness Hub
// Strictly client-side: ZERO data is ever sent to, collected by,
// or stored in any Zivic Nexus company database or server.
// ============================================================

export interface LocalDiaryEntry {
  id: string
  title: string
  content: string | null
  tags: string[]
  created_at: string
  updated_at?: string
  reminder_at: string | null
  reminder_sent: boolean
}

export interface LocalMoodCheckin {
  id: string
  user_id: string
  date: string // YYYY-MM-DD
  rating: number
  note: string | null
  created_at: string
}

export interface LocalStretchCompletion {
  id: string
  user_id: string
  session_type: string
  stretches_done: number
  duration_secs: number
  completed_at: string
}

export interface LocalBreathingSession {
  id: string
  user_id: string
  technique: string
  duration_secs: number
  completed_at: string
}

export interface LocalWellnessEvent {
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

export interface LocalWellnessPrefs {
  new_event: boolean
  event_joined: boolean
  stretch_reminder: boolean
  stretch_reminder_times: string[]
  weekly_summary: boolean
  event_starting_soon: boolean
}

export interface LocalWellnessBundle {
  moods: LocalMoodCheckin[]
  stretches: LocalStretchCompletion[]
  breathing: LocalBreathingSession[]
  events: LocalWellnessEvent[]
  prefs: LocalWellnessPrefs
}

export const DEFAULT_LOCAL_WELLNESS_PREFS: LocalWellnessPrefs = {
  new_event: false,
  event_joined: false,
  stretch_reminder: true,
  stretch_reminder_times: ['11:00', '15:00'],
  weekly_summary: false,
  event_starting_soon: false,
}

export const PRIVACY_NOTICES = {
  diary: {
    title: 'Privacy Notice — Stored Locally on Your Device',
    message:
      'Your Personal Diary is strictly private. All entries, notes, tags, and reminders are stored exclusively in your browser’s local storage on this device and are never collected, transmitted, or saved in any Zivic Nexus company database. Please note that clearing browser data or switching devices will not carry over local entries.',
  },
  wellness: {
    title: 'Privacy Notice — Your Wellness Is Strictly Personal',
    message:
      'Your personal wellness is a private matter. Mood check-ins, personal reflections, breathing and stretching logs, wellness reminders, and preferences are stored exclusively in your browser’s local storage on this device and are never collected, monitored, or saved in any Zivic Nexus company database.',
  },
} as const

function safeUid(userId?: string | null): string {
  const clean = (userId || '').trim()
  return clean || 'local'
}

function diaryStorageKey(userId?: string | null): string {
  return `zivic_private_diary_v1:${safeUid(userId)}`
}

function wellnessStorageKey(userId?: string | null): string {
  return `zivic_private_wellness_v1:${safeUid(userId)}`
}

function generateLocalId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `loc_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`
}

function readJson<T>(key: string, fallback: T): T {
  if (typeof window === 'undefined') return fallback
  try {
    const raw = window.localStorage.getItem(key)
    if (!raw) return fallback
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

function writeJson(key: string, value: unknown): boolean {
  if (typeof window === 'undefined') return false
  try {
    window.localStorage.setItem(key, JSON.stringify(value))
    return true
  } catch {
    return false
  }
}

// ── Diary (100% Local Browser Storage) ────────────────────────

export function listLocalDiaryEntries(userId?: string | null): LocalDiaryEntry[] {
  const entries = readJson<LocalDiaryEntry[]>(diaryStorageKey(userId), [])
  if (!Array.isArray(entries)) return []
  return [...entries].sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''))
}

export function getLocalDiaryEntry(userId: string | null | undefined, id: string): LocalDiaryEntry | null {
  return listLocalDiaryEntries(userId).find((e) => e.id === id) ?? null
}

export function createLocalDiaryEntry(
  userId: string | null | undefined,
  input: { title: string; content: string | null; tags: string[]; reminder_at: string | null }
): LocalDiaryEntry | null {
  const now = new Date().toISOString()
  const entry: LocalDiaryEntry = {
    id: generateLocalId(),
    title: input.title.trim(),
    content: input.content || null,
    tags: input.tags,
    created_at: now,
    updated_at: now,
    reminder_at: input.reminder_at,
    reminder_sent: false,
  }
  const next = [entry, ...listLocalDiaryEntries(userId)]
  const ok = writeJson(diaryStorageKey(userId), next)
  return ok ? entry : null
}

export function updateLocalDiaryEntry(
  userId: string | null | undefined,
  id: string,
  patch: { title: string; content: string; tags: string[]; reminder_at: string | null }
): LocalDiaryEntry | null {
  const existing = listLocalDiaryEntries(userId)
  let updated: LocalDiaryEntry | null = null
  const next = existing.map((e) => {
    if (e.id !== id) return e
    updated = {
      ...e,
      title: patch.title.trim(),
      content: patch.content || null,
      tags: patch.tags,
      reminder_at: patch.reminder_at,
      updated_at: new Date().toISOString(),
    }
    return updated
  })
  if (!updated) return null
  return writeJson(diaryStorageKey(userId), next) ? updated : null
}

export function deleteLocalDiaryEntry(userId: string | null | undefined, id: string): boolean {
  const existing = listLocalDiaryEntries(userId)
  const next = existing.filter((e) => e.id !== id)
  return writeJson(diaryStorageKey(userId), next)
}

// ── Wellness Hub (100% Local Browser Storage) ─────────────────

export function getLocalWellnessBundle(userId?: string | null): LocalWellnessBundle {
  const raw = readJson<Partial<LocalWellnessBundle>>(wellnessStorageKey(userId), {})
  return {
    moods: Array.isArray(raw.moods) ? raw.moods : [],
    stretches: Array.isArray(raw.stretches) ? raw.stretches : [],
    breathing: Array.isArray(raw.breathing) ? raw.breathing : [],
    events: Array.isArray(raw.events) ? raw.events : [],
    prefs: { ...DEFAULT_LOCAL_WELLNESS_PREFS, ...(raw.prefs || {}) },
  }
}

function saveLocalWellnessBundle(userId: string | null | undefined, bundle: LocalWellnessBundle): boolean {
  return writeJson(wellnessStorageKey(userId), bundle)
}

export function getLocalTodayDateStr(): string {
  const d = new Date()
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export function saveLocalMoodCheckin(
  userId: string | null | undefined,
  rating: number,
  note?: string
): LocalWellnessBundle {
  const bundle = getLocalWellnessBundle(userId)
  const today = getLocalTodayDateStr()
  const now = new Date().toISOString()
  const existingIdx = bundle.moods.findIndex((m) => m.date === today)
  const entry: LocalMoodCheckin = {
    id: existingIdx >= 0 ? bundle.moods[existingIdx].id : generateLocalId(),
    user_id: safeUid(userId),
    date: today,
    rating: Math.max(1, Math.min(5, Math.round(rating))),
    note: note?.trim() ? note.trim() : null,
    created_at: now,
  }
  const moods =
    existingIdx >= 0
      ? bundle.moods.map((m, idx) => (idx === existingIdx ? entry : m))
      : [entry, ...bundle.moods]
  moods.sort((a, b) => b.date.localeCompare(a.date))
  const next: LocalWellnessBundle = { ...bundle, moods: moods.slice(0, 365) }
  saveLocalWellnessBundle(userId, next)
  return next
}

export function logLocalStretchSession(
  userId: string | null | undefined,
  params: { session_type: string; stretches_done: number; duration_secs: number }
): LocalWellnessBundle {
  const bundle = getLocalWellnessBundle(userId)
  const item: LocalStretchCompletion = {
    id: generateLocalId(),
    user_id: safeUid(userId),
    session_type: params.session_type,
    stretches_done: params.stretches_done,
    duration_secs: Math.max(1, params.duration_secs),
    completed_at: new Date().toISOString(),
  }
  const next: LocalWellnessBundle = {
    ...bundle,
    stretches: [item, ...bundle.stretches].slice(0, 200),
  }
  saveLocalWellnessBundle(userId, next)
  return next
}

export function logLocalBreathingSession(
  userId: string | null | undefined,
  params: { technique: string; duration_secs: number }
): LocalWellnessBundle {
  const bundle = getLocalWellnessBundle(userId)
  const item: LocalBreathingSession = {
    id: generateLocalId(),
    user_id: safeUid(userId),
    technique: params.technique,
    duration_secs: Math.max(1, params.duration_secs),
    completed_at: new Date().toISOString(),
  }
  const next: LocalWellnessBundle = {
    ...bundle,
    breathing: [item, ...bundle.breathing].slice(0, 200),
  }
  saveLocalWellnessBundle(userId, next)
  return next
}

export function createLocalWellnessEvent(
  userId: string | null | undefined,
  params: {
    title: string
    description?: string
    type: string
    event_date: string
    event_time?: string
    duration_mins: number
    location?: string
    max_participants?: number
  }
): LocalWellnessBundle {
  const bundle = getLocalWellnessBundle(userId)
  const ev: LocalWellnessEvent = {
    id: generateLocalId(),
    user_id: safeUid(userId),
    title: params.title.trim(),
    description: params.description?.trim() || null,
    type: params.type || 'other',
    event_date: params.event_date,
    event_time: params.event_time?.trim() || null,
    duration_mins: Number(params.duration_mins) || 30,
    location: params.location?.trim() || null,
    image_url: null,
    max_participants: params.max_participants ?? null,
    recurring: 'none',
    created_at: new Date().toISOString(),
    organiser: { full_name: 'Personal Reminder', display_name: 'You (Local)' },
    rsvp_count: 1,
    user_rsvp: true,
  }
  const events = [...bundle.events, ev].sort((a, b) => a.event_date.localeCompare(b.event_date))
  const next: LocalWellnessBundle = { ...bundle, events }
  saveLocalWellnessBundle(userId, next)
  return next
}

export function toggleLocalWellnessEventRsvp(
  userId: string | null | undefined,
  eventId: string
): { bundle: LocalWellnessBundle; joined: boolean } {
  const bundle = getLocalWellnessBundle(userId)
  let joined = false
  const events = bundle.events.map((e) => {
    if (e.id !== eventId) return e
    joined = !e.user_rsvp
    return { ...e, user_rsvp: joined, rsvp_count: joined ? 1 : 0 }
  })
  const next: LocalWellnessBundle = { ...bundle, events }
  saveLocalWellnessBundle(userId, next)
  return { bundle: next, joined }
}

export function deleteLocalWellnessEvent(
  userId: string | null | undefined,
  eventId: string
): LocalWellnessBundle {
  const bundle = getLocalWellnessBundle(userId)
  const next: LocalWellnessBundle = {
    ...bundle,
    events: bundle.events.filter((e) => e.id !== eventId),
  }
  saveLocalWellnessBundle(userId, next)
  return next
}

export function saveLocalWellnessPrefs(
  userId: string | null | undefined,
  prefs: Partial<LocalWellnessPrefs>
): LocalWellnessBundle {
  const bundle = getLocalWellnessBundle(userId)
  const next: LocalWellnessBundle = {
    ...bundle,
    prefs: { ...bundle.prefs, ...prefs },
  }
  saveLocalWellnessBundle(userId, next)
  return next
}
