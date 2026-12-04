import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { sanitizeRedirectPath, detectSafeImageMime, escapeHtml } from '../lib/security-utils.ts'

test('sanitizeRedirectPath allows same-origin relative paths and blocks open redirects', () => {
  assert.equal(sanitizeRedirectPath('/'), '/')
  assert.equal(sanitizeRedirectPath('/leave'), '/leave')
  assert.equal(sanitizeRedirectPath('/manager/approvals?tab=leave#top'), '/manager/approvals?tab=leave#top')

  // Open-redirect attack vectors must fall back to '/'
  assert.equal(sanitizeRedirectPath('//evil.com'), '/')
  assert.equal(sanitizeRedirectPath('//evil.com/path'), '/')
  assert.equal(sanitizeRedirectPath('https://evil.com'), '/')
  assert.equal(sanitizeRedirectPath('http://evil.com/login'), '/')
  assert.equal(sanitizeRedirectPath('@evil.com'), '/')
  assert.equal(sanitizeRedirectPath('/\\evil.com'), '/')
  assert.equal(sanitizeRedirectPath('/foo\\bar'), '/')
  assert.equal(sanitizeRedirectPath('javascript:alert(1)'), '/')
  assert.equal(sanitizeRedirectPath('/ok\r\nSet-Cookie: evil=1'), '/')
  assert.equal(sanitizeRedirectPath(''), '/')
  assert.equal(sanitizeRedirectPath(null), '/')
})

test('detectSafeImageMime validates JPEG, PNG, and WebP magic bytes and rejects non-images', () => {
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0])
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])
  const webp = new Uint8Array([
    0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
  ])
  const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')
  const html = new TextEncoder().encode('<!DOCTYPE html><html><body>xss</body></html>')
  const tiny = new Uint8Array([0xff, 0xd8, 0xff])

  assert.equal(detectSafeImageMime(jpeg), 'image/jpeg')
  assert.equal(detectSafeImageMime(png), 'image/png')
  assert.equal(detectSafeImageMime(webp), 'image/webp')
  assert.equal(detectSafeImageMime(svg), null)
  assert.equal(detectSafeImageMime(html), null)
  assert.equal(detectSafeImageMime(tiny), null)
  assert.equal(detectSafeImageMime(new Uint8Array(0)), null)
})

function collectTsFiles(dir) {
  const results = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      results.push(...collectTsFiles(full))
    } else if (entry.isFile() && /\.(ts|tsx)$/.test(entry.name)) {
      results.push(full)
    }
  }
  return results
}

test('escapeHtml neutralizes HTML tags, quotes, and ampersands safely', () => {
  assert.equal(escapeHtml('Sales & Marketing'), 'Sales &amp; Marketing')
  assert.equal(
    escapeHtml('<a href="https://evil.test">Click \'here\'</a>'),
    '&lt;a href=&quot;https://evil.test&quot;&gt;Click &#39;here&#39;&lt;/a&gt;'
  )
  assert.equal(escapeHtml(null), '')
  assert.equal(escapeHtml(undefined), '')
  assert.equal(escapeHtml(42), '42')
})

test('SB1 schema-drift regression guard: no app/, lib/, or components/ query selects/writes dropped columns', () => {
  const root = process.cwd()
  const files = [
    ...collectTsFiles(path.join(root, 'app')),
    ...collectTsFiles(path.join(root, 'lib')),
    ...collectTsFiles(path.join(root, 'components')),
  ]

  const forbiddenPatterns = [
    // Dropped leave_balances columns in PostgREST select/update/upsert/insert calls
    {
      name: 'leave_balances select pending/carried_forward',
      regex: /from\(['"]leave_balances['"]\)[\s\S]{0,220}\.select\(['"][^'"]*\b(pending|carried_forward)\b[^'"]*['"]\)/,
    },
    {
      name: 'leave_balances write pending/carried_forward',
      regex: /from\(['"]leave_balances['"]\)[\s\S]{0,160}\.(update|upsert|insert)\(\s*\{[^}]*\b(pending|carried_forward)\s*:/,
    },
    // Dropped user_profiles columns in PostgREST select/update/insert calls (direct or embedded relation)
    {
      name: 'user_profiles select dropped columns',
      regex: /from\(['"]user_profiles['"]\)[\s\S]{0,220}\.select\(['"][^'"]*\b(max_carry_forward|carry_forward_days|avatar_url|is_email_verified)\b[^'"]*['"]\)/,
    },
    {
      name: 'user_profiles embedded relation select dropped columns',
      regex: /user_profiles(?:![a-zA-Z0-9_]+)?\([^)]*\b(max_carry_forward|carry_forward_days|avatar_url|is_email_verified)\b[^)]*\)/,
    },
    {
      name: 'user_profiles write dropped columns',
      regex: /from\(['"]user_profiles['"]\)[\s\S]{0,160}\.(update|upsert|insert)\(\s*\{[^}]*\b(max_carry_forward|carry_forward_days|avatar_url|is_email_verified)\s*:/,
    },
  ]

  const violations = []
  for (const file of files) {
    const content = fs.readFileSync(file, 'utf8')
    for (const rule of forbiddenPatterns) {
      if (rule.regex.test(content)) {
        violations.push(`${path.relative(root, file)} matched [${rule.name}]`)
      }
    }
  }

  assert.deepEqual(violations, [], `Found SB1 dropped-column DB queries:\n${violations.join('\n')}`)
})
