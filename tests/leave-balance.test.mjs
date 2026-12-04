import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_MAX_CARRY_FORWARD,
  extractCarryConfig,
  extractLeaveYear,
  isValidIsoDate,
  getTodayIsoDate,
  roundDays,
  sumPendingDays,
  computeAnnualCarryForward,
  computeRemainingBalance,
  normalizeAttendanceTimestamp,
  computeAttendanceTotalHours,
} from '../lib/leave-balance.ts'

test('extractCarryConfig parses valid metadata and falls back safely on missing or malformed values', () => {
  assert.deepEqual(extractCarryConfig(null), {
    maxCarryForward: DEFAULT_MAX_CARRY_FORWARD,
    carryForwardDays: 0,
  })
  assert.deepEqual(extractCarryConfig({ max_carry_forward: 8, carry_forward_days: 3.5 }), {
    maxCarryForward: 8,
    carryForwardDays: 3.5,
  })
  assert.deepEqual(extractCarryConfig({ max_carry_forward: '10', carry_forward_days: '2' }), {
    maxCarryForward: 10,
    carryForwardDays: 2,
  })
  assert.deepEqual(extractCarryConfig({ max_carry_forward: -4, carry_forward_days: 'NaN' }), {
    maxCarryForward: DEFAULT_MAX_CARRY_FORWARD,
    carryForwardDays: 0,
  })
  assert.deepEqual(extractCarryConfig({ max_carry_forward: 0, carry_forward_days: 0 }), {
    maxCarryForward: 0,
    carryForwardDays: 0,
  })
})

test('extractLeaveYear parses ISO date strings without timezone off-by-one drift', () => {
  assert.equal(extractLeaveYear('2026-01-01'), 2026)
  assert.equal(extractLeaveYear('2025-12-31T23:30:00.000Z'), 2025)
  assert.equal(extractLeaveYear(''), null)
  assert.equal(extractLeaveYear(null), null)
})

test('sumPendingDays dynamically sums only matching pending leave requests by type and year', () => {
  const rows = [
    { leave_type: 'annual', days_count: 2.5, start_date: '2026-03-10', status: 'pending' },
    { leave_type: 'annual', days_count: 1, start_date: '2026-04-01', status: 'pending' },
    { leave_type: 'annual', days_count: 4, start_date: '2026-05-01', status: 'approved' },
    { leave_type: 'annual', days_count: 3, start_date: '2026-06-01', status: 'rejected' },
    { leave_type: 'annual', days_count: 2, start_date: '2025-12-20', status: 'pending' },
    { leave_type: 'sick', days_count: 0.5, start_date: '2026-02-14', status: 'pending' },
  ]

  assert.equal(sumPendingDays(rows, { leaveType: 'annual', year: 2026 }), 3.5)
  assert.equal(sumPendingDays(rows, { leaveType: 'annual', year: 2025 }), 2)
  assert.equal(sumPendingDays(rows, { leaveType: 'sick', year: 2026 }), 0.5)
  assert.equal(sumPendingDays(rows, { leaveType: 'maternity', year: 2026 }), 0)
  assert.equal(sumPendingDays([], { leaveType: 'annual', year: 2026 }), 0)
  assert.equal(sumPendingDays(null, { leaveType: 'annual', year: 2026 }), 0)
})

test('computeAnnualCarryForward caps auto carry-over by maxCarryForward and falls back to manual when no prior balance', () => {
  // Auto carry capped at maxCarryForward
  assert.equal(
    computeAnnualCarryForward({
      lastYearBalance: { total: 25, used: 15 },
      lastYearPendingDays: 0,
      maxCarryForward: 5,
      manualCarryForwardDays: 9,
    }),
    5
  )

  // Remaining below cap carries in full (accounting for last-year pending days)
  assert.equal(
    computeAnnualCarryForward({
      lastYearBalance: { total: 20, used: 16 },
      lastYearPendingDays: 1.5,
      maxCarryForward: 5,
    }),
    2.5
  )

  // Overspent prior year carries 0 (never negative)
  assert.equal(
    computeAnnualCarryForward({
      lastYearBalance: { total: 10, used: 12 },
      maxCarryForward: 5,
    }),
    0
  )

  // No prior year balance row -> falls back to manual carry_forward_days from user_metadata
  assert.equal(
    computeAnnualCarryForward({
      lastYearBalance: null,
      maxCarryForward: 5,
      manualCarryForwardDays: 3,
    }),
    3
  )
})

test('computeRemainingBalance adds annualCarry only to annual leave and supports clamped vs raw values', () => {
  assert.equal(
    computeRemainingBalance({
      total: 20,
      used: 6,
      pendingDays: 2.5,
      annualCarry: 4,
      leaveType: 'annual',
    }),
    15.5
  )

  // Sick leave must NOT add annualCarry
  assert.equal(
    computeRemainingBalance({
      total: 10,
      used: 3,
      pendingDays: 1,
      annualCarry: 5,
      leaveType: 'sick',
    }),
    6
  )

  // Clamped vs raw when overspent
  assert.equal(
    computeRemainingBalance({
      total: 10,
      used: 9,
      pendingDays: 3,
      leaveType: 'annual',
      clampZero: true,
    }),
    0
  )
  assert.equal(
    computeRemainingBalance({
      total: 10,
      used: 9,
      pendingDays: 3,
      leaveType: 'annual',
      clampZero: false,
    }),
    -2
  )
})

test('isValidIsoDate validates calendar dates strictly and rejects rollover/malformed values', () => {
  assert.equal(isValidIsoDate('2026-04-15'), true)
  assert.equal(isValidIsoDate('2024-02-29'), true) // leap year
  assert.equal(isValidIsoDate('2026-02-29'), false) // non-leap year
  assert.equal(isValidIsoDate('2026-02-31'), false) // impossible date
  assert.equal(isValidIsoDate('2026-13-01'), false)
  assert.equal(isValidIsoDate('2026-04-00'), false)
  assert.equal(isValidIsoDate('not-a-date'), false)
  assert.equal(isValidIsoDate(''), false)
  assert.equal(isValidIsoDate(null), false)
})

test('getTodayIsoDate formats YYYY-MM-DD in Asia/Kolkata without UTC off-by-one drift', () => {
  // 2026-04-14 19:00 UTC is already 2026-04-15 00:30 IST
  const utcEvening = new Date('2026-04-14T19:00:00.000Z')
  assert.equal(getTodayIsoDate(utcEvening, 'Asia/Kolkata'), '2026-04-15')
  assert.equal(getTodayIsoDate(utcEvening, 'UTC'), '2026-04-14')
})

test('roundDays eliminates IEEE-754 floating point noise on fractional leave balances', () => {
  assert.equal(roundDays(0.1 + 0.2), 0.3)
  assert.equal(roundDays(1.2 + 0.1), 1.3)
  assert.equal(roundDays(2.5 + 0.5), 3)
  assert.equal(
    sumPendingDays(
      [
        { leave_type: 'annual', days_count: 0.1, start_date: '2026-05-01', status: 'pending' },
        { leave_type: 'annual', days_count: 0.2, start_date: '2026-05-02', status: 'pending' },
      ],
      { leaveType: 'annual', year: 2026 }
    ),
    0.3
  )
})

test('normalizeAttendanceTimestamp converts legacy HH:MM strings using workDate and preserves ISO values', () => {
  assert.equal(normalizeAttendanceTimestamp('09:30', '2026-12-04'), '2026-12-04T09:30:00.000Z')
  assert.equal(normalizeAttendanceTimestamp('9:05:30', '2026-12-04'), '2026-12-04T09:05:30.000Z')
  const iso = '2026-12-04T04:00:00.000Z'
  assert.equal(normalizeAttendanceTimestamp(iso, '2026-12-04'), iso)
  assert.equal(normalizeAttendanceTimestamp('25:99', '2026-12-04'), '25:99')
})

test('computeAttendanceTotalHours subtracts valid break intervals and guards invalid ordering', () => {
  // 09:00 to 18:00 (9h) minus 13:00..14:00 (1h break) = 8.0h
  assert.equal(
    computeAttendanceTotalHours({
      clock_in: '2026-12-04T09:00:00.000Z',
      clock_out: '2026-12-04T18:00:00.000Z',
      break_start: '2026-12-04T13:00:00.000Z',
      break_end: '2026-12-04T14:00:00.000Z',
    }),
    8
  )
  // No break -> full span
  assert.equal(
    computeAttendanceTotalHours({
      clock_in: '2026-12-04T09:00:00.000Z',
      clock_out: '2026-12-04T17:30:00.000Z',
    }),
    8.5
  )
  // clock_out before clock_in -> null
  assert.equal(
    computeAttendanceTotalHours({
      clock_in: '2026-12-04T18:00:00.000Z',
      clock_out: '2026-12-04T09:00:00.000Z',
    }),
    null
  )
})
