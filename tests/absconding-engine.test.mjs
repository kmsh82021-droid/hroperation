import test from 'node:test'
import assert from 'node:assert/strict'
import { computeConsecutiveAbsences, expandIsoDateRange } from '../lib/absconding-engine.ts'

test('flags employee on Day 8 after 7+ consecutive unapproved absent working days', () => {
  // 2026-12-08 is Tuesday; Mon–Sat workDays (Sundays skipped: 2026-12-06)
  // Employee attended 2026-11-28 (Sat), then missed Nov 30, Dec 1, 2, 3, 4, 5, 7, 8 (8 working days)
  const res = computeConsecutiveAbsences({
    todayIso: '2026-12-08',
    joiningDate: '2026-01-01',
    workDays: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat'],
    attendedDates: new Set(['2026-11-28']),
    leaveDates: new Set(),
    wfhDates: new Set(),
    holidayDates: new Set(),
  })

  assert.equal(res.consecutiveAbsentDays, 8)
  assert.equal(res.isFlaggedForAbsconding, true)
  assert.equal(res.streakStartDate, '2026-11-30')
  assert.equal(res.absentDates.includes('2026-12-06'), false) // Sunday skipped
})

test('does not flag on Day 7 (exactly 7 absent working days) before the 8th day', () => {
  const res = computeConsecutiveAbsences({
    todayIso: '2026-12-08',
    joiningDate: '2026-01-01',
    workDays: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat'],
    attendedDates: new Set(['2026-11-30']),
    leaveDates: new Set(),
    wfhDates: new Set(),
    holidayDates: new Set(),
  })

  assert.equal(res.consecutiveAbsentDays, 7)
  assert.equal(res.isFlaggedForAbsconding, false)
})

test('resets streak immediately when employee applies for leave or resumes attendance', () => {
  const leaveCovered = computeConsecutiveAbsences({
    todayIso: '2026-12-08',
    joiningDate: '2026-01-01',
    workDays: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat'],
    attendedDates: new Set(['2026-11-28']),
    leaveDates: new Set(['2026-12-08']),
    wfhDates: new Set(),
    holidayDates: new Set(),
  })
  assert.equal(leaveCovered.consecutiveAbsentDays, 0)
  assert.equal(leaveCovered.isFlaggedForAbsconding, false)

  const returned = computeConsecutiveAbsences({
    todayIso: '2026-12-08',
    joiningDate: '2026-01-01',
    workDays: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat'],
    attendedDates: new Set(['2026-11-28', '2026-12-08']),
    leaveDates: new Set(),
    wfhDates: new Set(),
    holidayDates: new Set(),
  })
  assert.equal(returned.consecutiveAbsentDays, 0)
  assert.equal(returned.isFlaggedForAbsconding, false)
})

test('respects joining_date and holidayDates without false positives', () => {
  const res = computeConsecutiveAbsences({
    todayIso: '2026-12-08',
    joiningDate: '2026-12-04',
    workDays: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat'],
    attendedDates: new Set(),
    leaveDates: new Set(),
    wfhDates: new Set(),
    holidayDates: new Set(['2026-12-05']),
  })
  // Dec 4, Dec 7, Dec 8 = 3 absent working days (Dec 5 holiday, Dec 6 Sunday)
  assert.equal(res.consecutiveAbsentDays, 3)
  assert.equal(res.isFlaggedForAbsconding, false)
  assert.deepEqual(expandIsoDateRange('2026-12-01', '2026-12-03'), [
    '2026-12-01',
    '2026-12-02',
    '2026-12-03',
  ])
})
