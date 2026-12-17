// ============================================================
// Zivic Nexus Flexible Work Timings, Daily Cap & Indian Festive Holidays
// Pure isomorphic TypeScript — zero DB imports so unit tests run directly.
// ============================================================

export const DEFAULT_WORK_TIMINGS_DISPLAY =
  'Mon–Sat, 9:00 AM – 6:00 PM IST (Flexible — 9 Hours Daily)'

export const DEFAULT_WORK_TIMINGS_PDF =
  'Mon-Sat, 9:00 AM - 6:00 PM IST (Flexible - 9 Hours Daily)'

export const MAX_CREDITED_DAILY_HOURS = 9
export const MIN_FULL_DAY_HOURS = 8.5

/**
 * Caps raw worked hours at MAX_CREDITED_DAILY_HOURS (9.0h).
 * Even if an employee stays clocked in for > 9 hours, at most 9 hours are counted.
 */
export function capDailyWorkedHours(
  rawHours: number,
  maxHours: number = MAX_CREDITED_DAILY_HOURS
): number {
  if (!Number.isFinite(rawHours) || rawHours <= 0) return 0
  const cap = Number.isFinite(maxHours) && maxHours > 0 ? maxHours : MAX_CREDITED_DAILY_HOURS
  return Math.min(cap, rawHours)
}

/**
 * Returns the minimum hours required to qualify as a Full Day.
 * For the standard 9-hour target, at least 8.5 hours are mandatory (< 8.5h = no full day).
 */
export function getMinFullDayHours(targetHours: number = MAX_CREDITED_DAILY_HOURS): number {
  if (!Number.isFinite(targetHours) || targetHours <= 0) return MIN_FULL_DAY_HOURS
  if (targetHours === 9) return MIN_FULL_DAY_HOURS
  return Math.max(0.5, Math.round((targetHours - 0.5) * 100) / 100)
}

/**
 * Official Indian National & Major Festive Holidays observed by Zivic Nexus.
 * These holidays are separate from an employee's personal/casual/medical leave quota
 * and are NEVER deducted from their leave balance.
 */
export const INDIAN_FESTIVE_HOLIDAYS_BY_YEAR: Record<number, Array<{ date: string; name: string }>> = {
  2025: [
    { date: '2025-01-26', name: 'Republic Day' },
    { date: '2025-03-14', name: 'Holi' },
    { date: '2025-03-31', name: 'Eid-ul-Fitr' },
    { date: '2025-08-09', name: 'Raksha Bandhan' },
    { date: '2025-08-15', name: 'Independence Day' },
    { date: '2025-10-02', name: 'Gandhi Jayanti & Dussehra' },
    { date: '2025-10-20', name: 'Diwali (Deepavali)' },
    { date: '2025-10-21', name: 'Govardhan Puja / Diwali Holiday' },
    { date: '2025-12-25', name: 'Christmas Day' },
  ],
  2026: [
    { date: '2026-01-26', name: 'Republic Day' },
    { date: '2026-03-04', name: 'Holi' },
    { date: '2026-03-21', name: 'Eid-ul-Fitr' },
    { date: '2026-08-15', name: 'Independence Day' },
    { date: '2026-08-28', name: 'Raksha Bandhan' },
    { date: '2026-10-02', name: 'Gandhi Jayanti' },
    { date: '2026-10-20', name: 'Dussehra (Vijayadashami)' },
    { date: '2026-11-08', name: 'Diwali (Deepavali)' },
    { date: '2026-11-09', name: 'Govardhan Puja / Diwali Holiday' },
    { date: '2026-12-25', name: 'Christmas Day' },
  ],
  2027: [
    { date: '2027-01-26', name: 'Republic Day' },
    { date: '2027-03-10', name: 'Eid-ul-Fitr' },
    { date: '2027-03-22', name: 'Holi' },
    { date: '2027-08-15', name: 'Independence Day' },
    { date: '2027-08-17', name: 'Raksha Bandhan' },
    { date: '2027-10-02', name: 'Gandhi Jayanti' },
    { date: '2027-10-09', name: 'Dussehra (Vijayadashami)' },
    { date: '2027-10-29', name: 'Diwali (Deepavali)' },
    { date: '2027-12-25', name: 'Christmas Day' },
  ],
  2028: [
    { date: '2028-01-26', name: 'Republic Day' },
    { date: '2028-02-27', name: 'Eid-ul-Fitr' },
    { date: '2028-03-11', name: 'Holi' },
    { date: '2028-08-05', name: 'Raksha Bandhan' },
    { date: '2028-08-15', name: 'Independence Day' },
    { date: '2028-09-27', name: 'Dussehra (Vijayadashami)' },
    { date: '2028-10-02', name: 'Gandhi Jayanti' },
    { date: '2028-10-17', name: 'Diwali (Deepavali)' },
    { date: '2028-12-25', name: 'Christmas Day' },
  ],
}

export function getIndianFestiveHolidaysSet(years?: number[]): Set<string> {
  const targetYears =
    years && years.length > 0
      ? years
      : Object.keys(INDIAN_FESTIVE_HOLIDAYS_BY_YEAR).map(Number)
  const dates = new Set<string>()
  for (const y of targetYears) {
    // Fixed national holidays always apply for any year
    dates.add(`${y}-01-26`)
    dates.add(`${y}-08-15`)
    dates.add(`${y}-10-02`)
    dates.add(`${y}-12-25`)
    for (const item of INDIAN_FESTIVE_HOLIDAYS_BY_YEAR[y] ?? []) {
      dates.add(item.date)
    }
  }
  return dates
}
