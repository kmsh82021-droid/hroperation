// Payroll & Daily Attendance-Based Pay Grade unit tests.
// Verifies 9-hour full pay grade, prorated partial hours (5-6h),
// manager-approved vs pending/rejected leave rules, break deductions,
// half-day leaves, missing clock-outs, and monthly aggregation.

import test from 'node:test'
import assert from 'node:assert/strict'
import {
  computeWorkedHours,
  evaluateDayPay,
  computeMonthlyPayroll,
  parseSalaryFromText,
  getIstDateString,
  deriveWeeklyOffDays,
} from '../lib/payroll.ts'

test('completing 9 hours between clock-in and clock-out completes the full day pay grade', () => {
  const day = evaluateDayPay({
    date: '2026-12-01',
    today: '2026-12-10',
    dailyRate: 900,
    dailyTargetHours: 9,
    attendance: {
      work_date: '2026-12-01',
      clock_in: '2026-12-01T04:30:00Z',
      clock_out: '2026-12-01T13:30:00Z', // exactly 9h
    },
  })
  assert.equal(day.workedHours, 9)
  assert.equal(day.dayStatus, 'full_day')
  assert.equal(day.payFraction, 1)
  assert.equal(day.earnedPay, 900)
})

test('working more than 9 hours is capped strictly at 9.0 counted hours and 100% of that day pay grade', () => {
  const day = evaluateDayPay({
    date: '2026-12-01',
    today: '2026-12-10',
    dailyRate: 900,
    dailyTargetHours: 9,
    attendance: {
      work_date: '2026-12-01',
      clock_in: '2026-12-01T04:00:00Z',
      clock_out: '2026-12-01T15:00:00Z', // 11h raw -> capped at 9h
    },
  })
  assert.equal(day.workedHours, 9)
  assert.equal(day.dayStatus, 'full_day')
  assert.equal(day.payFraction, 1)
  assert.equal(day.earnedPay, 900)
})

test('flexible afternoon-to-midnight shift (3:00 PM IST to 12:00 AM IST) completes 9h full day', () => {
  const day = evaluateDayPay({
    date: '2026-12-01',
    today: '2026-12-10',
    dailyRate: 900,
    dailyTargetHours: 9,
    attendance: {
      work_date: '2026-12-01',
      clock_in: '2026-12-01T09:30:00Z', // 3:00 PM IST
      clock_out: '2026-12-01T18:30:00Z', // 12:00 AM midnight IST
    },
  })
  assert.equal(day.workedHours, 9)
  assert.equal(day.dayStatus, 'full_day')
  assert.equal(day.earnedPay, 900)
})

test('8.5h threshold: >= 8.5h qualifies as full_day while < 8.5h (e.g. 8.4h) is partial_day (no full day)', () => {
  const day85 = evaluateDayPay({
    date: '2026-12-01',
    today: '2026-12-10',
    dailyRate: 900,
    dailyTargetHours: 9,
    attendance: {
      work_date: '2026-12-01',
      clock_in: '2026-12-01T03:30:00Z',
      clock_out: '2026-12-01T12:00:00Z', // 8.5h
    },
  })
  assert.equal(day85.workedHours, 8.5)
  assert.equal(day85.dayStatus, 'full_day')
  assert.equal(day85.payFraction, 1)
  assert.equal(day85.earnedPay, 900)

  const day84 = evaluateDayPay({
    date: '2026-12-02',
    today: '2026-12-10',
    dailyRate: 900,
    dailyTargetHours: 9,
    attendance: {
      work_date: '2026-12-02',
      clock_in: '2026-12-02T03:30:00Z',
      clock_out: '2026-12-02T11:54:00Z', // 8.4h (< 8.5h => no full day)
    },
  })
  assert.equal(day84.workedHours, 8.4)
  assert.equal(day84.dayStatus, 'partial_day')
  assert.equal(day84.earnedPay, 840)
})

test('festive/national holidays grant 100% paid holiday without consuming leave', () => {
  const holiDay = evaluateDayPay({
    date: '2026-03-04', // Holi 2026 (Wednesday)
    today: '2026-03-10',
    dailyRate: 900,
    dailyTargetHours: 9,
    publicHolidays: new Set(['2026-03-04', '2026-01-26', '2026-11-08']),
  })
  assert.equal(holiDay.dayStatus, 'public_holiday')
  assert.equal(holiDay.payFraction, 1)
  assert.equal(holiDay.earnedPay, 900)
})

test('break time is deducted when both break_start and break_end are present', () => {
  const res = computeWorkedHours({
    work_date: '2026-12-01',
    clock_in: '2026-12-01T04:00:00Z',
    clock_out: '2026-12-01T14:00:00Z', // 10h gross
    break_start: '2026-12-01T08:00:00Z',
    break_end: '2026-12-01T09:00:00Z', // 1h break => 9h net
  })
  assert.equal(res.workedHours, 9)
  assert.equal(res.inProgress, false)
  assert.equal(res.missingClockOut, false)
})

test('partial hours (5h or 6h) without leave pays strictly prorated to worked hours', () => {
  const day5h = evaluateDayPay({
    date: '2026-12-02',
    today: '2026-12-10',
    dailyRate: 900,
    dailyTargetHours: 9,
    attendance: {
      work_date: '2026-12-02',
      clock_in: '2026-12-02T05:00:00Z',
      clock_out: '2026-12-02T10:00:00Z', // 5h
    },
  })
  assert.equal(day5h.workedHours, 5)
  assert.equal(day5h.dayStatus, 'partial_day')
  assert.equal(day5h.earnedPay, 500) // 5/9 * 900

  const day6h = evaluateDayPay({
    date: '2026-12-03',
    today: '2026-12-10',
    dailyRate: 900,
    dailyTargetHours: 9,
    attendance: {
      work_date: '2026-12-03',
      clock_in: '2026-12-03T05:00:00Z',
      clock_out: '2026-12-03T11:00:00Z', // 6h
    },
  })
  assert.equal(day6h.workedHours, 6)
  assert.equal(day6h.dayStatus, 'partial_day')
  assert.equal(day6h.earnedPay, 600) // 6/9 * 900
})

test('manager-approved paid leave processes full day pay', () => {
  const day = evaluateDayPay({
    date: '2026-12-04',
    today: '2026-12-10',
    dailyRate: 900,
    dailyTargetHours: 9,
    leaves: [
      {
        start_date: '2026-12-04',
        end_date: '2026-12-04',
        leave_type: 'annual',
        day_type: 'full',
        status: 'approved',
      },
    ],
  })
  assert.equal(day.dayStatus, 'approved_leave_full')
  assert.equal(day.payFraction, 1)
  assert.equal(day.earnedPay, 900)
})

test('pending or rejected leave does NOT process leave pay', () => {
  const pendingDay = evaluateDayPay({
    date: '2026-12-04',
    today: '2026-12-10',
    dailyRate: 900,
    dailyTargetHours: 9,
    leaves: [
      {
        start_date: '2026-12-04',
        end_date: '2026-12-04',
        leave_type: 'annual',
        day_type: 'full',
        status: 'pending',
      },
    ],
  })
  assert.equal(pendingDay.dayStatus, 'leave_pending')
  assert.equal(pendingDay.earnedPay, 0)

  const rejectedDay = evaluateDayPay({
    date: '2026-12-05',
    today: '2026-12-10',
    dailyRate: 900,
    dailyTargetHours: 9,
    leaves: [
      {
        start_date: '2026-12-05',
        end_date: '2026-12-05',
        leave_type: 'sick',
        day_type: 'full',
        status: 'rejected',
      },
    ],
  })
  assert.equal(rejectedDay.dayStatus, 'leave_rejected')
  assert.equal(rejectedDay.earnedPay, 0)
})

test('approved unpaid leave (LOP) yields 0 leave pay', () => {
  const day = evaluateDayPay({
    date: '2026-12-04',
    today: '2026-12-10',
    dailyRate: 900,
    dailyTargetHours: 9,
    leaves: [
      {
        start_date: '2026-12-04',
        end_date: '2026-12-04',
        leave_type: 'unpaid',
        day_type: 'full',
        status: 'approved',
      },
    ],
  })
  assert.equal(day.dayStatus, 'unpaid_leave')
  assert.equal(day.earnedPay, 0)
})

test('approved half-day leave combines with worked hours up to 100%', () => {
  const halfPlusWork = evaluateDayPay({
    date: '2026-12-04',
    today: '2026-12-10',
    dailyRate: 900,
    dailyTargetHours: 9,
    attendance: {
      work_date: '2026-12-04',
      clock_in: '2026-12-04T04:30:00Z',
      clock_out: '2026-12-04T09:00:00Z', // 4.5h = 50%
    },
    leaves: [
      {
        start_date: '2026-12-04',
        end_date: '2026-12-04',
        leave_type: 'annual',
        day_type: 'half_pm',
        status: 'approved',
      },
    ],
  })
  assert.equal(halfPlusWork.dayStatus, 'approved_leave_full')
  assert.equal(halfPlusWork.payFraction, 1)
  assert.equal(halfPlusWork.earnedPay, 900)

  const halfOnly = evaluateDayPay({
    date: '2026-12-04',
    today: '2026-12-10',
    dailyRate: 900,
    dailyTargetHours: 9,
    leaves: [
      {
        start_date: '2026-12-04',
        end_date: '2026-12-04',
        leave_type: 'annual',
        day_type: 'half_am',
        status: 'approved',
      },
    ],
  })
  assert.equal(halfOnly.dayStatus, 'approved_leave_half')
  assert.equal(halfOnly.payFraction, 0.5)
  assert.equal(halfOnly.earnedPay, 450)
})

test('clocked-in today shows in_progress (0 finalized pay until clock-out); past missing clock-out shows 0', () => {
  const todayInProgress = evaluateDayPay({
    date: '2026-12-10',
    today: '2026-12-10',
    nowIso: '2026-12-10T09:30:00Z',
    dailyRate: 900,
    dailyTargetHours: 9,
    attendance: {
      work_date: '2026-12-10',
      clock_in: '2026-12-10T04:30:00Z',
      clock_out: null,
    },
  })
  assert.equal(todayInProgress.dayStatus, 'in_progress')
  assert.equal(todayInProgress.elapsedHours, 5)
  assert.equal(todayInProgress.earnedPay, 0)

  const pastMissingOut = evaluateDayPay({
    date: '2026-12-08',
    today: '2026-12-10',
    dailyRate: 900,
    dailyTargetHours: 9,
    attendance: {
      work_date: '2026-12-08',
      clock_in: '2026-12-08T04:30:00Z',
      clock_out: null,
    },
  })
  assert.equal(pastMissingOut.dayStatus, 'missing_clock_out')
  assert.equal(pastMissingOut.earnedPay, 0)
})

test('computeMonthlyPayroll aggregates full days, partial days, approved leaves, pending leaves, Sundays, and upcoming days', () => {
  // 26 working days * 900/day = 23,400 monthly salary
  // Dec 2026: Dec 1 = Tue, Dec 2 = Wed, Dec 3 = Thu, Dec 4 = Fri, Dec 5 = Sat, Dec 6 = Sun
  const result = computeMonthlyPayroll({
    year: 2026,
    month: 12,
    today: '2026-12-07', // Mon
    monthlySalary: 23400,
    dailyTargetHours: 9,
    workingDaysPerMonth: 26,
    attendanceRecords: [
      {
        work_date: '2026-12-01', // 9h full day => 900
        clock_in: '2026-12-01T04:30:00Z',
        clock_out: '2026-12-01T13:30:00Z',
      },
      {
        work_date: '2026-12-02', // 6h partial => 600
        clock_in: '2026-12-02T04:30:00Z',
        clock_out: '2026-12-02T10:30:00Z',
      },
      {
        work_date: '2026-12-03', // 5h partial => 500
        clock_in: '2026-12-03T04:30:00Z',
        clock_out: '2026-12-03T09:30:00Z',
      },
    ],
    leaveRequests: [
      {
        start_date: '2026-12-04', // approved paid leave => 900
        end_date: '2026-12-04',
        leave_type: 'annual',
        day_type: 'full',
        status: 'approved',
      },
      {
        start_date: '2026-12-05', // pending leave => 0
        end_date: '2026-12-05',
        leave_type: 'sick',
        day_type: 'full',
        status: 'pending',
      },
    ],
  })

  assert.equal(result.summary.dailyRate, 900)
  assert.equal(result.summary.hourlyRate, 100)
  assert.equal(result.summary.fullDaysCompleted, 1)
  assert.equal(result.summary.partialDaysCount, 2)
  assert.equal(result.summary.approvedPaidLeaveDays, 1)
  assert.equal(result.summary.pendingLeaveDays, 1)
  assert.equal(result.summary.absentDays, 1) // Dec 7 Mon has no attendance
  assert.equal(result.summary.totalWorkedHours, 20)
  // 900 + 600 + 500 + 900 = 2900
  assert.equal(result.summary.totalEarnedPay, 2900)

  const dec6 = result.days.find((d) => d.date === '2026-12-06')
  assert.equal(dec6?.dayStatus, 'weekly_off')
  const dec8 = result.days.find((d) => d.date === '2026-12-08')
  assert.equal(dec8?.dayStatus, 'upcoming')
})

test('handles zero/negative salary and parses compensation text cleanly', () => {
  const zeroRes = computeMonthlyPayroll({
    year: 2026,
    month: 12,
    today: '2026-12-05',
    monthlySalary: 0,
    attendanceRecords: [],
    leaveRequests: [],
  })
  assert.equal(zeroRes.summary.totalEarnedPay, 0)
  assert.equal(zeroRes.summary.dailyRate, 0)

  assert.equal(parseSalaryFromText('₹15,000 / month + PPO'), 15000)
  assert.equal(parseSalaryFromText('INR 25000 fixed'), 25000)
  assert.equal(parseSalaryFromText('2026 Stipend: ₹12,000 / month'), 12000)
  assert.equal(parseSalaryFromText('₹15k / month'), 15000)
  assert.equal(parseSalaryFromText('Rs. 22,500'), 22500)
  assert.equal(parseSalaryFromText('Performance-based Stipend'), 0)
  assert.equal(parseSalaryFromText(null), 0)
})

test('multi-day approved or pending leave spanning a Sunday weekly off does NOT pay Sunday or inflate leave count', () => {
  // Dec 2026: Dec 4 = Fri, Dec 5 = Sat, Dec 6 = Sun (weekly off), Dec 7 = Mon
  const res = computeMonthlyPayroll({
    year: 2026,
    month: 12,
    today: '2026-12-07',
    monthlySalary: 23400, // 900/day across 26 days
    dailyTargetHours: 9,
    workingDaysPerMonth: 26,
    attendanceRecords: [],
    leaveRequests: [
      {
        start_date: '2026-12-04',
        end_date: '2026-12-07',
        leave_type: 'annual',
        day_type: 'full',
        days_count: 3,
        status: 'approved',
      },
    ],
  })

  const dec6 = res.days.find((d) => d.date === '2026-12-06')
  assert.equal(dec6?.dayStatus, 'weekly_off')
  assert.equal(dec6?.earnedPay, 0)
  assert.equal(res.summary.approvedPaidLeaveDays, 3) // Fri, Sat, Mon only — NOT Sunday
  assert.equal(res.summary.totalEarnedPay, 2700) // 3 * 900, NOT 3600
})

test('working full 9h or partial 6h after a rejected/pending leave credits actual worked hours properly', () => {
  const fullAfterRejected = evaluateDayPay({
    date: '2026-12-05',
    today: '2026-12-10',
    dailyRate: 900,
    dailyTargetHours: 9,
    attendance: {
      work_date: '2026-12-05',
      clock_in: '2026-12-05T04:30:00Z',
      clock_out: '2026-12-05T13:30:00Z', // 9h
    },
    leaves: [
      {
        start_date: '2026-12-05',
        end_date: '2026-12-05',
        leave_type: 'annual',
        day_type: 'full',
        status: 'rejected',
      },
    ],
  })
  assert.equal(fullAfterRejected.dayStatus, 'full_day')
  assert.equal(fullAfterRejected.payFraction, 1)
  assert.equal(fullAfterRejected.earnedPay, 900)

  const partialAfterPending = evaluateDayPay({
    date: '2026-12-05',
    today: '2026-12-10',
    dailyRate: 900,
    dailyTargetHours: 9,
    attendance: {
      work_date: '2026-12-05',
      clock_in: '2026-12-05T04:30:00Z',
      clock_out: '2026-12-05T10:30:00Z', // 6h
    },
    leaves: [
      {
        start_date: '2026-12-05',
        end_date: '2026-12-05',
        leave_type: 'annual',
        day_type: 'full',
        status: 'pending',
      },
    ],
  })
  assert.equal(partialAfterPending.dayStatus, 'partial_day')
  assert.equal(partialAfterPending.earnedPay, 600)
})

test('half-day WFH combines with office worked hours up to 100%', () => {
  const halfWfhPlusOffice = evaluateDayPay({
    date: '2026-12-04',
    today: '2026-12-10',
    dailyRate: 900,
    dailyTargetHours: 9,
    attendance: {
      work_date: '2026-12-04',
      clock_in: '2026-12-04T07:30:00Z',
      clock_out: '2026-12-04T12:00:00Z', // 4.5h = 50%
    },
    wfh: {
      wfh_date: '2026-12-04',
      wfh_type: 'half_am',
    },
  })
  assert.equal(halfWfhPlusOffice.dayStatus, 'wfh_day')
  assert.equal(halfWfhPlusOffice.payFraction, 1)
  assert.equal(halfWfhPlusOffice.earnedPay, 900)
})

test('deriveWeeklyOffDays supports 5-day Mon-Fri schedules and getIstDateString respects IST midnight', () => {
  assert.deepEqual(deriveWeeklyOffDays(22, 'Mon–Fri, 9:30 AM – 6:30 PM IST'), [0, 6])
  assert.deepEqual(deriveWeeklyOffDays(26, 'Mon–Sat, 10:00 AM – 6:30 PM IST'), [0])

  // 2026-11-30T19:30:00Z is 2026-12-01 01:00:00 IST
  assert.equal(getIstDateString(new Date('2026-11-30T19:30:00Z')), '2026-12-01')
})
