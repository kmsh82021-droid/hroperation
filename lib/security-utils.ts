// ============================================================
// Pure Security Helpers (Redirect Sanitization & Image Magic Bytes)
// Isomorphic — safe in API routes, Server Actions, and unit tests.
// ============================================================

/**
 * Ensures an auth redirect path stays strictly same-origin.
 * Blocks protocol-relative (`//evil.com`), full URLs (`https://evil.com`),
 * authority confusion (`/@evil.com` / `@evil.com`), backslashes, and control chars.
 */
export function sanitizeRedirectPath(
  raw: string | null | undefined,
  fallback: string = '/'
): string {
  if (!raw || typeof raw !== 'string') return fallback
  const trimmed = raw.trim()
  if (!trimmed.startsWith('/')) return fallback
  if (trimmed.startsWith('//') || trimmed.startsWith('/\\')) return fallback
  if (trimmed.includes('\\') || /[\u0000-\u001f\u007f]/.test(trimmed)) return fallback
  try {
    const parsed = new URL(trimmed, 'https://portal.internal')
    if (parsed.origin !== 'https://portal.internal') return fallback
    return `${parsed.pathname}${parsed.search}${parsed.hash}`
  } catch {
    return fallback
  }
}

export type SafePhotoMimeType = 'image/jpeg' | 'image/png' | 'image/webp'

/**
 * Inspects file magic bytes to verify an uploaded profile photo is genuinely
 * JPEG, PNG, or WebP — preventing Content-Type spoofing or SVG/HTML uploads.
 */
export function detectSafeImageMime(bytes: Uint8Array): SafePhotoMimeType | null {
  if (!bytes || bytes.length < 12) return null

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg'
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png'
  }

  // WebP: "RIFF" .... "WEBP"
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp'
  }

  return null
}

/**
 * Escapes untrusted or dynamic strings for safe HTML interpolation
 * (e.g. transactional HTML emails).
 */
export function escapeHtml(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return ''
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/**
 * Validates that a meeting / external URL uses http:// or https:// only.
 * Rejects javascript:, data:, or malformed strings.
 */
export function sanitizeHttpUrl(raw: string | null | undefined): string | null {
  const trimmed = String(raw || '').trim()
  if (!trimmed) return null
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString()
    }
    return null
  } catch {
    return null
  }
}
