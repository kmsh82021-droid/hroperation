import {
  MAX_CREDITED_DAILY_HOURS,
  MIN_FULL_DAY_HOURS,
} from './indian-festive-holidays'

export interface AttendanceNineHourSummary {
  rawHours: number
  cappedHours: number
  hoursLabel: string
  ratioLabel: string
  isPresent: boolean
  statusMark: 'P' | 'A'
}

export function computeAttendanceNineHourSummary(rec: {
  clock_in?: string | null
  clock_out?: string | null
  total_hours?: number | null
}): AttendanceNineHourSummary {
  let rawHours = 0
  if (rec.clock_in && rec.clock_out) {
    rawHours = Math.max(
      0,
      (new Date(rec.clock_out).getTime() - new Date(rec.clock_in).getTime()) / 3600000
    )
  } else if (rec.total_hours != null && Number.isFinite(Number(rec.total_hours))) {
    rawHours = Math.max(0, Number(rec.total_hours))
  }

  const cappedHours = Math.min(MAX_CREDITED_DAILY_HOURS, rawHours)
  const roundedCapped = Math.round(cappedHours * 10) / 10
  const hoursLabel = Number.isInteger(roundedCapped)
    ? String(roundedCapped)
    : roundedCapped.toFixed(1)
  const ratioLabel = `${hoursLabel}/${MAX_CREDITED_DAILY_HOURS}`
  // Minimum 8.5h required for a Full Day (< 8.5h = no full day)
  const isPresent = rawHours >= MIN_FULL_DAY_HOURS
  const statusMark: 'P' | 'A' = isPresent ? 'P' : 'A'

  return {
    rawHours,
    cappedHours: roundedCapped,
    hoursLabel,
    ratioLabel,
    isPresent,
    statusMark,
  }
}

export function formatIstTimeShort(iso: string | null | undefined): string {
  if (!iso) return '—'
  try {
    return new Date(iso).toLocaleTimeString('en-IN', {
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'Asia/Kolkata',
    })
  } catch {
    return '—'
  }
}
