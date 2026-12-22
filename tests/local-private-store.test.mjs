import test from 'node:test'
import assert from 'node:assert/strict'
import {
  PRIVACY_NOTICES,
  DEFAULT_LOCAL_WELLNESS_PREFS,
} from '../lib/local-private-store.ts'

test('Diary and Wellness privacy notices clearly state local browser storage and zero company DB collection', () => {
  assert.match(PRIVACY_NOTICES.diary.message, /local storage/i)
  assert.match(PRIVACY_NOTICES.diary.message, /never collected.*company database/i)

  assert.match(PRIVACY_NOTICES.wellness.message, /private matter/i)
  assert.match(PRIVACY_NOTICES.wellness.message, /local storage/i)
  assert.match(PRIVACY_NOTICES.wellness.message, /never collected.*company database/i)
  assert.equal(DEFAULT_LOCAL_WELLNESS_PREFS.weekly_summary, false)
})
