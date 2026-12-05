// ============================================================
// Globally Unique Employee ID Generator & Validator
// Format: ZN<DDMMYYYY><2 digits><1 capital ASCII letter>
// Derivation:
//   D1 = unit digit of current timestamp (0..9)
//   D2 = sum of all digits in date of birth
//   F1 = D2 * (D1 + 1)
//   N  = F1 * 342
//   2-digit number = first 2 digits of N
//   Capital ASCII letter (A-Z, codes 65..90) = String.fromCharCode(65 + (N % 26))
// On collision with an existing Employee ID, offsets rotate D1 and then ASCII letter
// so no two employees can ever share the same Employee ID.
// ============================================================

export interface NormalizedDob {
  ddmmyyyy: string
  isoDate: string
}

export interface ComputedEmployeeIdParts {
  employeeId: string
  ddmmyyyy: string
  isoDate: string
  d1: number
  d2: number
  f1: number
  n: number
  twoDigits: string
  asciiCode: number
  letter: string
}

const DAYS_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false
  if (year < 1920 || year > 2025) return false
  if (month < 1 || month > 12) return false
  const maxDays =
    month === 2
      ? year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
        ? 29
        : 28
      : DAYS_IN_MONTH[month - 1]
  return day >= 1 && day <= maxDays
}

export function normalizeDobToDdmmyyyy(rawDob: string | null | undefined): NormalizedDob | null {
  const raw = String(rawDob || '').trim()
  if (!raw) return null

  let day = 0
  let month = 0
  let year = 0

  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw)
  if (isoMatch) {
    year = Number(isoMatch[1])
    month = Number(isoMatch[2])
    day = Number(isoMatch[3])
  } else {
    const dmyMatch = /^(\d{2})[-/]?(\d{2})[-/]?(\d{4})$/.exec(raw)
    if (!dmyMatch) return null
    day = Number(dmyMatch[1])
    month = Number(dmyMatch[2])
    year = Number(dmyMatch[3])
  }

  if (!isValidCalendarDate(year, month, day)) return null

  const dd = String(day).padStart(2, '0')
  const mm = String(month).padStart(2, '0')
  const yyyy = String(year).padStart(4, '0')
  return {
    ddmmyyyy: `${dd}${mm}${yyyy}`,
    isoDate: `${yyyy}-${mm}-${dd}`,
  }
}

export function isValidEmployeeId(id: string | null | undefined): boolean {
  return /^ZN\d{8}\d{2}[A-Z]$/.test(String(id || '').trim().toUpperCase())
}

export function computeCandidateEmployeeId(params: {
  dob: string
  timestampMs?: number
  collisionOffset?: number
}): ComputedEmployeeIdParts | null {
  const norm = normalizeDobToDdmmyyyy(params.dob)
  if (!norm) return null

  const ts = params.timestampMs != null && Number.isFinite(params.timestampMs)
    ? Math.abs(Math.floor(params.timestampMs))
    : Date.now()
  const offset = Math.max(0, Math.floor(params.collisionOffset ?? 0))

  const baseD1 = ts % 10
  let d2 = 0
  for (let i = 0; i < norm.ddmmyyyy.length; i++) {
    d2 += Number(norm.ddmmyyyy[i])
  }

  let d1: number
  let f1: number
  let n: number
  let twoDigits: string
  let asciiCode: number
  let letter: string

  if (offset < 260) {
    d1 = (baseD1 + offset) % 10
    f1 = d2 * (d1 + 1)
    n = f1 * 342
    twoDigits = String(n).slice(0, 2).padStart(2, '0')
    const letterShift = Math.floor(offset / 10)
    asciiCode = 65 + ((n + letterShift) % 26)
    letter = String.fromCharCode(asciiCode)
  } else {
    // Exhaustive unique fallback over all 100 two-digit prefixes × 26 letters
    const idx = (offset - 260) % 2600
    d1 = baseD1
    f1 = d2 * (d1 + 1)
    n = f1 * 342
    twoDigits = String(Math.floor(idx / 26)).padStart(2, '0')
    asciiCode = 65 + (idx % 26)
    letter = String.fromCharCode(asciiCode)
  }

  return {
    employeeId: `ZN${norm.ddmmyyyy}${twoDigits}${letter}`,
    ddmmyyyy: norm.ddmmyyyy,
    isoDate: norm.isoDate,
    d1,
    d2,
    f1,
    n,
    twoDigits,
    asciiCode,
    letter,
  }
}
