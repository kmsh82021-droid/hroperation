import test from 'node:test'
import assert from 'node:assert/strict'
import {
  encodeMonthlyAttendanceBitmap,
  decodeMonthlyAttendanceBitmap,
} from '../lib/attendance-bitmap.ts'

test('encodeMonthlyAttendanceBitmap packs a full month into exactly 31 bytes and decodes accurately', () => {
  const encoded = encodeMonthlyAttendanceBitmap(2026, 2, [
    { work_date: '2026-02-01', clock_in: '2026-02-01T04:30:00Z', clock_out: '2026-02-01T13:30:00Z', total_hours: 9, status: 'present' },
    { work_date: '2026-02-02', clock_in: '2026-02-02T04:30:00Z', clock_out: '2026-02-02T09:00:00Z', total_hours: 4.5, status: 'present' },
    { work_date: '2026-02-03', clock_in: '2026-02-03T04:30:00Z', clock_out: null, total_hours: 0, status: 'present' },
    { work_date: '2026-02-04', clock_in: '2026-02-04T04:30:00Z', clock_out: '2026-02-04T13:30:00Z', total_hours: 9, status: 'present', notes: 'Regularized (Full Day)' },
    { work_date: '2026-02-05', status: 'leave' },
  ])

  assert.equal(encoded.month_key, '2026-02')
  assert.equal(encoded.days_in_month, 28)
  assert.equal(encoded.bitmap31.length, 31)
  assert.equal(encoded.bitmap31.slice(0, 5), 'PHIRL')
  assert.equal(encoded.bitmap31.slice(28, 31), '---') // Feb 29, 30, 31 don't exist in 2026
  assert.equal(encoded.present_days, 1)
  assert.equal(encoded.half_days, 1)
  assert.equal(encoded.incomplete_days, 1)
  assert.equal(encoded.regularized_days, 1)
  assert.equal(encoded.leave_days, 1)
  assert.equal(encoded.total_hours, 22.5)

  const decoded = decodeMonthlyAttendanceBitmap(2026, 2, encoded.bitmap31, encoded.packed_hours)
  assert.equal(decoded.length, 28)
  assert.equal(decoded[0].code, 'P')
  assert.equal(decoded[0].hours, 9)
  assert.equal(decoded[1].code, 'H')
  assert.equal(decoded[1].hours, 4.5)
  assert.equal(decoded[3].code, 'R')
})

test('classifyAttendanceRow caps >9h at 9h and treats <8.5h (e.g. 8.0h) as Half/Partial Day H instead of Full Day P', () => {
  const encoded = encodeMonthlyAttendanceBitmap(2026, 2, [
    { work_date: '2026-02-01', clock_in: '2026-02-01T03:30:00Z', clock_out: '2026-02-01T15:30:00Z', total_hours: 12, status: 'present' },
    { work_date: '2026-02-02', clock_in: '2026-02-02T03:30:00Z', clock_out: '2026-02-02T12:00:00Z', total_hours: 8.5, status: 'present' },
    { work_date: '2026-02-03', clock_in: '2026-02-03T03:30:00Z', clock_out: '2026-02-03T11:30:00Z', total_hours: 8.0, status: 'present' },
  ])
  assert.equal(encoded.bitmap31.slice(0, 3), 'PPH')
  assert.equal(encoded.packed_hours[0], 9) // capped at 9h
  assert.equal(encoded.packed_hours[1], 8.5) // >= 8.5h = P
  assert.equal(encoded.packed_hours[2], 8) // < 8.5h = H (no full day)
})
