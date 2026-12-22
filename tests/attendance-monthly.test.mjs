import test from 'node:test'
import assert from 'node:assert/strict'
import {
  isoToIstMinutes,
  istMinutesToIso,
  monthsInDateRange,
  expandMonthlyDocToRecords,
  recomputeMonthlySummary,
  parseCompositeAttendanceId,
} from '../lib/attendance-packed-codec.ts'
import { canSelfRegularizeAttendance } from '../lib/rbac.ts'

test('isoToIstMinutes and istMinutesToIso round-trip IST timestamps accurately including overnight shifts', () => {
  // 2026-12-17 09:22 AM IST = 2026-12-17T03:52:00.000Z => 9*60+22 = 562
  const inMin = isoToIstMinutes('2026-12-17', '2026-12-17T03:52:00.000Z')
  assert.equal(inMin, 562)
  assert.equal(istMinutesToIso('2026-12-17', 562), '2026-12-17T03:52:00.000Z')

  // 2026-12-17 06:39 PM IST = 2026-12-17T13:09:00.000Z => 18*60+39 = 1119
  const outMin = isoToIstMinutes('2026-12-17', '2026-12-17T13:09:00.000Z')
  assert.equal(outMin, 1119)
  assert.equal(istMinutesToIso('2026-12-17', 1119), '2026-12-17T13:09:00.000Z')

  // Overnight shift: work_date 2026-12-17, clock_out 2026-12-18 00:30 AM IST = 2026-12-17T19:00:00.000Z => 1470 mins
  const overnightMin = isoToIstMinutes('2026-12-17', '2026-12-17T19:00:00.000Z')
  assert.equal(overnightMin, 1470)
  assert.equal(istMinutesToIso('2026-12-17', 1470), '2026-12-17T19:00:00.000Z')
})

test('recomputeMonthlySummary and expandMonthlyDocToRecords pack an entire month into 1 compact document', () => {
  const punches = {
    '5': [702, 1301], // 11:42 AM -> 09:41 PM IST (9.98h -> capped 9h -> P)
    '18': [540, 1080], // 09:00 AM -> 06:00 PM IST (9h, Regularized -> R)
    '19': [600, null], // 10:00 AM -> no clock-out -> I
  }
  const meta = {
    '18': { s: 'present', h: 9, n: 'Regularized (Full Day) — Approved by Founder' },
  }
  const summary = recomputeMonthlySummary('2026-12', punches, meta)
  assert.equal(summary.bitmap31.length, 31)
  assert.equal(summary.bitmap31[4], 'P') // Day 5
  assert.equal(summary.bitmap31[17], 'R') // Day 18
  assert.equal(summary.bitmap31[18], 'I') // Day 19
  assert.equal(summary.present_days, 1)
  assert.equal(summary.regularized_days, 1)
  assert.equal(summary.incomplete_days, 1)
  assert.equal(summary.total_hours, 18)

  const records = expandMonthlyDocToRecords({
    user_id: '11111111-1111-1111-1111-111111111111',
    month: '2026-12',
    ...summary,
    punches,
    meta,
    updated_at: '2026-12-22T06:00:00.000Z',
  })
  assert.equal(records.length, 3)
  const day5 = records.find((r) => r.work_date === '2026-12-05')
  assert.ok(day5)
  assert.equal(day5.clock_in, '2026-12-05T06:12:00.000Z')
  assert.equal(day5.clock_out, '2026-12-05T16:11:00.000Z')
  assert.equal(day5.total_hours, 9)
})

test('monthsInDateRange and parseCompositeAttendanceId work cleanly', () => {
  assert.deepEqual(monthsInDateRange('2026-11-28', '2027-01-03'), [
    '2026-11',
    '2026-12',
    '2027-01',
  ])
  assert.deepEqual(
    parseCompositeAttendanceId('11111111-2222-3333-4444-555555555555:2026-12-19'),
    {
      userId: '11111111-2222-3333-4444-555555555555',
      workDate: '2026-12-19',
    }
  )
})

test('canSelfRegularizeAttendance blocks L1 and L2 managers while allowing Founder, Admin, Director, HRBP, and L3+', () => {
  // Always allowed for Founder
  assert.equal(canSelfRegularizeAttendance({ accessLevel: 'founder', hierarchyLevel: 99 }), true)
  assert.equal(canSelfRegularizeAttendance({ accessLevel: 'founder', hierarchyLevel: 1 }), true)

  // Portal Admin, Director, HRBP allowed (when not placed at L1/L2)
  assert.equal(canSelfRegularizeAttendance({ accessLevel: 'admin', hierarchyLevel: 0 }), true)
  assert.equal(canSelfRegularizeAttendance({ accessLevel: 'director', hierarchyLevel: null }), true)
  assert.equal(canSelfRegularizeAttendance({ accessLevel: 'hr_admin', hierarchyLevel: 0 }), true)

  // L1 and L2 strictly blocked — even if granted manager or admin/hr_admin
  assert.equal(canSelfRegularizeAttendance({ accessLevel: 'manager', hierarchyLevel: 1 }), false)
  assert.equal(canSelfRegularizeAttendance({ accessLevel: 'manager', hierarchyLevel: 2 }), false)
  assert.equal(canSelfRegularizeAttendance({ accessLevel: 'hr_admin', hierarchyLevel: 1 }), false)
  assert.equal(canSelfRegularizeAttendance({ accessLevel: 'admin', hierarchyLevel: 2 }), false)

  // Manager without L3+ hierarchy level blocked; L3+ allowed
  assert.equal(canSelfRegularizeAttendance({ accessLevel: 'manager', hierarchyLevel: 0 }), false)
  assert.equal(canSelfRegularizeAttendance({ accessLevel: 'manager', hierarchyLevel: null }), false)
  assert.equal(canSelfRegularizeAttendance({ accessLevel: 'manager', hierarchyLevel: 3 }), true)
  assert.equal(canSelfRegularizeAttendance({ accessLevel: 'manager', hierarchyLevel: 4 }), true)

  // Regular employees & interns blocked
  assert.equal(canSelfRegularizeAttendance({ accessLevel: 'employee', hierarchyLevel: 0 }), false)
  assert.equal(canSelfRegularizeAttendance({ accessLevel: 'intern', hierarchyLevel: 0 }), false)
})
