'use client'

import { useState, useEffect, useCallback } from 'react'
import {
  CalendarDays,
  Plus,
  Trash2,
  Sparkles,
  Mail,
  FileDown,
  Loader2,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react'

interface HolidayRow {
  id: string
  title: string
  event_date: string
  event_end_date?: string | null
  description?: string | null
}

function formatDayName(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number)
  const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1))
  return dt.toLocaleDateString('en-IN', { weekday: 'long', timeZone: 'UTC' })
}

export default function HolidaysAdminClient({
  initialYear,
  adminEmail,
}: {
  initialYear: number
  adminEmail: string
}) {
  const [year, setYear] = useState<number>(initialYear)
  const [holidays, setHolidays] = useState<HolidayRow[]>([])
  const [loading, setLoading] = useState<boolean>(true)
  const [busy, setBusy] = useState<string | null>(null)
  const [message, setMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null)

  const [title, setTitle] = useState('')
  const [eventDate, setEventDate] = useState(`${initialYear}-01-26`)
  const [eventEndDate, setEventEndDate] = useState('')
  const [description, setDescription] = useState('')

  const loadHolidays = useCallback(async (targetYear: number) => {
    setLoading(true)
    setMessage(null)
    try {
      const res = await fetch(`/api/admin/holidays?year=${targetYear}`, {
        cache: 'no-store',
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Failed to load holidays')
      setHolidays(Array.isArray(json.holidays) ? json.holidays : [])
    } catch (err: any) {
      setMessage({ type: 'err', text: err?.message || 'Failed to load holidays' })
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    loadHolidays(year)
    setEventDate(`${year}-01-26`)
    setEventEndDate('')
  }, [year, loadHolidays])

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault()
    if (!title.trim() || !eventDate) return
    setBusy('add')
    setMessage(null)
    try {
      const res = await fetch('/api/admin/holidays', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'add',
          title: title.trim(),
          event_date: eventDate,
          event_end_date: eventEndDate || null,
          description: description.trim() || null,
        }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Failed to add holiday')
      setTitle('')
      setEventEndDate('')
      setDescription('')
      setMessage({ type: 'ok', text: `Added "${json.holiday.title}" to ${year} holiday calendar.` })
      await loadHolidays(year)
    } catch (err: any) {
      setMessage({ type: 'err', text: err?.message || 'Failed to add holiday' })
    } finally {
      setBusy(null)
    }
  }

  async function handleSeedDefaults() {
    setBusy('seed')
    setMessage(null)
    try {
      const res = await fetch('/api/admin/holidays', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'seed_indian_defaults', year }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Failed to load Indian holidays')
      setHolidays(Array.isArray(json.holidays) ? json.holidays : [])
      setMessage({
        type: 'ok',
        text:
          json.inserted > 0
            ? `Loaded ${json.inserted} Indian festive & national holidays for ${year}.`
            : `All standard Indian festive holidays for ${year} are already present.`,
      })
    } catch (err: any) {
      setMessage({ type: 'err', text: err?.message || 'Failed to seed defaults' })
    } finally {
      setBusy(null)
    }
  }

  async function handleDelete(id: string, name: string) {
    setBusy(`del-${id}`)
    setMessage(null)
    try {
      const res = await fetch(`/api/admin/holidays?id=${encodeURIComponent(id)}`, {
        method: 'DELETE',
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Failed to delete holiday')
      setHolidays((prev) => prev.filter((h) => h.id !== id))
      setMessage({ type: 'ok', text: `Removed "${name}".` })
    } catch (err: any) {
      setMessage({ type: 'err', text: err?.message || 'Failed to delete holiday' })
    } finally {
      setBusy(null)
    }
  }

  async function handleSendEmail(testOnly: boolean) {
    if (
      !testOnly &&
      !window.confirm(
        `Send the official ${year} Holiday Calendar email (with PDF attachment) to ALL active employees now?`
      )
    ) {
      return
    }
    setBusy(testOnly ? 'test-mail' : 'all-mail')
    setMessage(null)
    try {
      const res = await fetch('/api/admin/holidays', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'send_annual_email',
          year,
          ...(testOnly ? { testEmail: adminEmail } : {}),
        }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Failed to send calendar email')
      setMessage({
        type: 'ok',
        text: testOnly
          ? `Sent test ${year} Holiday Calendar email (with PDF) to ${adminEmail}.`
          : `Sent ${year} Holiday Calendar email to ${json.sent}/${json.total} active employees.`,
      })
    } catch (err: any) {
      setMessage({ type: 'err', text: err?.message || 'Failed to send email' })
    } finally {
      setBusy(null)
    }
  }

  const years = [2026, 2027, 2028, 2029]

  return (
    <div className="max-w-5xl mx-auto p-4 sm:p-6 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <CalendarDays className="h-6 w-6 text-orange-500" />
            Company Holiday Calendar ({year})
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Configure paid Festive &amp; National Holidays (separate from personal leaves). Automatically emailed with a printable PDF to every employee on <strong>January 1st at 9:00 AM IST</strong>.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {years.map((y) => (
            <button
              key={y}
              type="button"
              onClick={() => setYear(y)}
              className={`px-3 py-1.5 rounded-lg text-sm font-semibold border transition cursor-pointer ${
                year === y
                  ? 'bg-orange-600 text-white border-orange-600'
                  : 'bg-background hover:bg-muted border-border'
              }`}
            >
              {y}
            </button>
          ))}
        </div>
      </div>

      {message && (
        <div
          className={`flex items-center gap-2 rounded-xl border p-3.5 text-sm ${
            message.type === 'ok'
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
              : 'bg-red-500/10 border-red-500/30 text-red-700 dark:text-red-300'
          }`}
        >
          {message.type === 'ok' ? (
            <CheckCircle2 className="h-4 w-4 shrink-0" />
          ) : (
            <AlertCircle className="h-4 w-4 shrink-0" />
          )}
          <span>{message.text}</span>
        </div>
      )}

      {/* Action Toolbar */}
      <div className="flex flex-wrap items-center gap-2.5">
        <button
          type="button"
          onClick={handleSeedDefaults}
          disabled={busy !== null}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs sm:text-sm font-semibold bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30 hover:bg-amber-500/25 transition cursor-pointer disabled:opacity-50"
        >
          {busy === 'seed' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
          Load Standard Indian Festive Holidays ({year})
        </button>

        <a
          href={`/api/admin/holidays?year=${year}&format=pdf`}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs sm:text-sm font-semibold bg-muted hover:bg-muted/80 border border-border transition"
        >
          <FileDown className="h-4 w-4" />
          Preview / Download PDF
        </a>

        <button
          type="button"
          onClick={() => handleSendEmail(true)}
          disabled={busy !== null || holidays.length === 0}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs sm:text-sm font-semibold bg-blue-600/15 text-blue-700 dark:text-blue-300 border border-blue-500/30 hover:bg-blue-600/25 transition cursor-pointer disabled:opacity-50"
        >
          {busy === 'test-mail' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Mail className="h-4 w-4" />}
          Send Test Email to Me
        </button>

        <button
          type="button"
          onClick={() => handleSendEmail(false)}
          disabled={busy !== null || holidays.length === 0}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs sm:text-sm font-semibold bg-orange-600 hover:bg-orange-700 text-white transition cursor-pointer disabled:opacity-50"
        >
          {busy === 'all-mail' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Mail className="h-4 w-4" />}
          Email All Employees ({year} Calendar)
        </button>
      </div>

      {/* Add Holiday Form */}
      <form
        onSubmit={handleAdd}
        className="rounded-xl border border-border bg-card p-4 space-y-3"
      >
        <h2 className="text-sm font-bold">Add Public / Festive Holiday</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label className="block text-xs font-medium text-muted-foreground mb-1">
              Holiday / Festival Name *
            </label>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Holi, Diwali, Republic Day"
              className="w-full px-3 py-2 rounded-lg border border-border bg-background text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-muted-foreground mb-1">
              Date *
            </label>
            <input
              type="date"
              required
              value={eventDate}
              onChange={(e) => setEventDate(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-border bg-background text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-muted-foreground mb-1">
              End Date (Optional, multi-day)
            </label>
            <input
              type="date"
              value={eventEndDate}
              onChange={(e) => setEventEndDate(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-border bg-background text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-muted-foreground mb-1">
              Note (Optional)
            </label>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="e.g. National Holiday"
              className="w-full px-3 py-2 rounded-lg border border-border bg-background text-sm"
            />
          </div>
        </div>
        <button
          type="submit"
          disabled={busy !== null}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-semibold bg-emerald-600 hover:bg-emerald-700 text-white transition cursor-pointer disabled:opacity-50"
        >
          {busy === 'add' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
          Add to {year} Calendar
        </button>
      </form>

      {/* Holidays List */}
      <div className="rounded-xl border border-border bg-card overflow-hidden">
        <div className="px-4 py-3 border-b border-border flex items-center justify-between">
          <h2 className="text-sm font-bold">
            Declared Holidays for {year} ({holidays.length})
          </h2>
          <span className="text-xs text-emerald-600 dark:text-emerald-400 font-medium">
            Not counted in personal leave balance
          </span>
        </div>

        {loading ? (
          <div className="p-8 flex justify-center">
            <Loader2 className="h-6 w-6 animate-spin text-orange-500" />
          </div>
        ) : holidays.length === 0 ? (
          <div className="p-8 text-center text-sm text-muted-foreground">
            No holidays configured for {year} yet. Click <strong>Load Standard Indian Festive Holidays ({year})</strong> above or add one manually.
          </div>
        ) : (
          <div className="divide-y divide-border">
            {holidays.map((h) => (
              <div
                key={h.id}
                className="px-4 py-3 flex items-center justify-between gap-4 hover:bg-muted/30"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <span className="font-mono text-xs px-2 py-0.5 rounded bg-orange-500/15 text-orange-600 dark:text-orange-400 font-bold">
                      {h.event_date}
                      {h.event_end_date && h.event_end_date > h.event_date
                        ? ` → ${h.event_end_date}`
                        : ''}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {formatDayName(h.event_date)}
                    </span>
                    <span className="font-semibold text-sm">{h.title}</span>
                  </div>
                  {h.description && (
                    <p className="text-xs text-muted-foreground mt-1">{h.description}</p>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => handleDelete(h.id, h.title)}
                  disabled={busy !== null}
                  className="p-2 rounded-lg text-red-500 hover:bg-red-500/10 transition cursor-pointer shrink-0 disabled:opacity-50"
                  title="Delete holiday"
                >
                  {busy === `del-${h.id}` ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Trash2 className="h-4 w-4" />
                  )}
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
