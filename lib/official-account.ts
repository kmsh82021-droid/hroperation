// ============================================================
// Official @team.zivicnexus.com account helpers (pure, isomorphic).
// The generated temporary password is NEVER stored or logged.
// ============================================================

export const OFFICIAL_EMAIL_DOMAIN = 'team.zivicnexus.com'

/** Suggest firstname.lastname@team.zivicnexus.com from a candidate's name. */
export function suggestOfficialEmail(fullName: string | null | undefined): string {
  const cleaned = String(fullName || '')
    // drop "[Internship: Role] (College)" style suffixes the careers form appends
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\([^)]*\)/g, ' ')
    .toLowerCase()
    .replace(/[^a-z\s]/g, ' ')
    .trim()
  const parts = cleaned.split(/\s+/).filter(Boolean)
  const local =
    parts.length >= 2
      ? `${parts[0]}.${parts[parts.length - 1]}`
      : parts[0] || 'new.member'
  return `${local}@${OFFICIAL_EMAIL_DOMAIN}`
}

/** Only well-formed addresses on the official team domain are accepted. */
export function isOfficialTeamEmail(email: string | null | undefined): boolean {
  const value = String(email || '').trim().toLowerCase()
  return new RegExp(`^[a-z0-9][a-z0-9._-]{0,62}@${OFFICIAL_EMAIL_DOMAIN.replace(/\./g, '\\.')}$`).test(value)
}

const UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ'
const LOWER = 'abcdefghijkmnpqrstuvwxyz'
const DIGITS = '23456789'
const SYMBOLS = '@#$%&*!?'

function randomIndex(max: number, bytes: Uint8Array, cursor: { i: number }): number {
  // rejection sampling to avoid modulo bias
  const limit = 256 - (256 % max)
  while (true) {
    if (cursor.i >= bytes.length) {
      globalThis.crypto.getRandomValues(bytes)
      cursor.i = 0
    }
    const v = bytes[cursor.i++]
    if (v < limit) return v % max
  }
}

/** Strong temporary password (>= 14 chars, all four character classes). */
export function generateTempPassword(length = 14): string {
  const size = Math.max(14, length)
  const bytes = new Uint8Array(64)
  globalThis.crypto.getRandomValues(bytes)
  const cursor = { i: 0 }
  const pools = [UPPER, LOWER, DIGITS, SYMBOLS]
  const all = pools.join('')
  const chars: string[] = pools.map((p) => p[randomIndex(p.length, bytes, cursor)])
  while (chars.length < size) chars.push(all[randomIndex(all.length, bytes, cursor)])
  // Fisher-Yates shuffle
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomIndex(i + 1, bytes, cursor)
    ;[chars[i], chars[j]] = [chars[j], chars[i]]
  }
  return chars.join('')
}

/** Basic server-side acceptance rules for a password the founder typed. */
export function isAcceptableTempPassword(password: string | null | undefined): boolean {
  const p = String(password || '')
  return p.length >= 8 && p.length <= 128 && !/\s/.test(p)
}
