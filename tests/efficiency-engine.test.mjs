import test from 'node:test'
import assert from 'node:assert/strict'
import {
  computeUserEfficiency,
  evaluateEmployeeClockOutGate,
  evaluateManagerClockInGate,
  formatNextWorkDayLabel,
  getNextScheduledWorkDate,
  isSubjectToDailyTaskRules,
} from '../lib/efficiency-engine.ts'
import { computeStatutoryCompensation } from '../lib/statutory-india.ts'

test('efficiency never calculates when employee did not both clock in and clock out', () => {
  const res = computeUserEfficiency({
    hierarchyLevel: 0,
    accessLevel: 'employee',
    attendanceRows: [
      { work_date: '2026-12-08', clock_in: '2026-12-08T04:30:00Z', clock_out: null }, // forgot clock-out
    ],
    assignedTasks: [
      { id: 't1', start_date: '2026-12-08', due_date: '2026-12-08', weight: 10, status: 'completed' },
    ],
    dailySubTasks: [
      { id: 's1', target_date: '2026-12-08', plan_approval_status: 'approved', completion_verified: true },
    ],
  })

  assert.equal(res.hasAttendanceToCalculate, false)
  assert.equal(res.overallEfficiency, null)
})

test('month-long assigned task carries proportionally greater weight across present days than a 1-day task, and blends verified daily subtasks for IC/L1/L2', () => {
  const presentDays = ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05'].map((d) => ({
    work_date: d,
    clock_in: `${d}T04:00:00Z`,
    clock_out: `${d}T13:00:00Z`,
  }))

  const res = computeUserEfficiency({
    hierarchyLevel: 1, // L1 manager -> subject to daily tasks
    accessLevel: 'manager',
    attendanceRows: presentDays,
    assignedTasks: [
      // Long 5-day task (weight 6 -> 6*5 = 30 pts) COMPLETED
      { id: 'month-task', start_date: '2026-12-01', due_date: '2026-12-30', weight: 6, status: 'completed' },
      // Minor 1-day task (weight 4 -> 4*1 = 4 pts) NOT completed
      { id: 'day-task', start_date: '2026-12-02', due_date: '2026-12-02', weight: 4, status: 'in_progress' },
    ],
    dailySubTasks: [
      { id: 's1', target_date: '2026-12-01', plan_approval_status: 'approved', completion_verified: true },
      { id: 's2', target_date: '2026-12-01', plan_approval_status: 'approved', completion_verified: false },
    ],
  })

  // Assigned: 30 / 34 = 88.2%, Daily: 1 / 2 = 50% -> Blended: 88.2*0.6 + 50*0.4 = 72.9%
  assert.equal(res.assignedTaskEfficiency, 88.2)
  assert.equal(res.dailyTaskEfficiency, 50)
  assert.equal(res.overallEfficiency, 72.9)
})

test('L3+, Founder, Admin, Director, and HR Admin are exempt from daily subtask rules', () => {
  assert.equal(isSubjectToDailyTaskRules({ hierarchyLevel: 0, accessLevel: 'employee' }), true)
  assert.equal(isSubjectToDailyTaskRules({ hierarchyLevel: 2, accessLevel: 'manager' }), true)
  assert.equal(isSubjectToDailyTaskRules({ hierarchyLevel: 3, accessLevel: 'manager' }), false)
  assert.equal(isSubjectToDailyTaskRules({ hierarchyLevel: 0, accessLevel: 'hr_admin' }), false)
  assert.equal(isSubjectToDailyTaskRules({ hierarchyLevel: 99, accessLevel: 'founder', isFounder: true }), false)
})

test('clock-out and clock-in gates enforce tomorrow daily task approval and manager team review', () => {
  const blockedNoPlan = evaluateEmployeeClockOutGate({
    hierarchyLevel: 0,
    accessLevel: 'employee',
    hasManager: true,
    tomorrowWorkDate: '2026-12-09',
    tomorrowTasks: [],
  })
  assert.equal(blockedNoPlan.allowed, false)

  const blockedRejected = evaluateEmployeeClockOutGate({
    hierarchyLevel: 0,
    accessLevel: 'employee',
    hasManager: true,
    tomorrowWorkDate: '2026-12-09',
    tomorrowTasks: [
      { title: 'Vague task', plan_approval_status: 'rejected', rejection_reason: 'Add specific deliverables' },
    ],
  })
  assert.equal(blockedRejected.allowed, false)
  assert.match(blockedRejected.reason || '', /Add specific deliverables/)

  const allowedOne = evaluateEmployeeClockOutGate({
    hierarchyLevel: 0,
    accessLevel: 'employee',
    hasManager: true,
    tomorrowWorkDate: '2026-12-09',
    tomorrowTasks: [{ title: 'Task 1', plan_approval_status: 'approved' }],
  })
  assert.equal(allowedOne.allowed, true)

  const blockedOverFive = evaluateEmployeeClockOutGate({
    hierarchyLevel: 0,
    accessLevel: 'employee',
    hasManager: true,
    tomorrowWorkDate: '2026-12-09',
    tomorrowTasks: [
      { title: 'Task 1', plan_approval_status: 'approved' },
      { title: 'Task 2', plan_approval_status: 'approved' },
      { title: 'Task 3', plan_approval_status: 'approved' },
      { title: 'Task 4', plan_approval_status: 'approved' },
      { title: 'Task 5', plan_approval_status: 'approved' },
      { title: 'Task 6', plan_approval_status: 'approved' },
    ],
  })
  assert.equal(blockedOverFive.allowed, false)
  assert.match(blockedOverFive.reason || '', /maximum of 5/)

  const mgrBlocked = evaluateManagerClockInGate({
    accessLevel: 'manager',
    unapprovedReporteeTasks: [
      { employeeName: 'Shraddha', targetDate: '2026-12-09', reason: 'pending_plan_approval' },
    ],
  })
  assert.equal(mgrBlocked.allowed, false)
})

test('Saturday clock-out gate skips Sunday weekend and asks for Task for Monday Approval', () => {
  // 2026-12-26 is Saturday; 2026-12-27 is Sunday (weekly off); next working day is Monday 2026-12-28
  assert.equal(getNextScheduledWorkDate('2026-12-26'), '2026-12-28')
  assert.equal(
    getNextScheduledWorkDate('2026-12-26', ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']),
    '2026-12-28'
  )

  const satLabel = formatNextWorkDayLabel('2026-12-28', '2026-12-26')
  assert.equal(satLabel.isWeekendSkip, true)
  assert.equal(satLabel.heading, 'Task for Monday Approval')
  assert.equal(satLabel.shortBadge, 'Monday Plan')

  const satGate = evaluateEmployeeClockOutGate({
    hierarchyLevel: 0,
    accessLevel: 'intern',
    hasManager: true,
    todayWorkDate: '2026-12-26',
    tomorrowWorkDate: '2026-12-28',
    tomorrowTasks: [],
  })
  assert.equal(satGate.allowed, false)
  assert.match(satGate.reason || '', /Monday approval \(2026-12-28\)/)
  assert.doesNotMatch(satGate.reason || '', /tomorrow/i)

  // Normal weekday (Monday -> Tuesday) still says Tomorrow
  const monLabel = formatNextWorkDayLabel('2026-12-29', '2026-12-28')
  assert.equal(monLabel.isWeekendSkip, false)
  assert.equal(monLabel.heading, "Tomorrow's Daily Plan")
})

test('2026 Indian statutory calculator enforces 50% Basic, ₹25k EPF ceiling, contracted-gross ESIC, UP PT=0, and §392 TDS', () => {
  const smallTeam = computeStatutoryCompensation({
    grossMonthlyInr: 18000,
    contractedGrossMonthlyInr: 18000,
    activeCompanyHeadcount: 4,
    tenureYears: 0.5,
    workState: 'Uttar Pradesh',
  })
  assert.equal(smallTeam.basicPlusDaInr, 9000)
  assert.equal(smallTeam.hraInr, 4500)
  assert.equal(smallTeam.specialAllowanceInr, 4500)
  assert.equal(smallTeam.epfApplicable, false)
  assert.equal(smallTeam.esicApplicable, false)
  assert.equal(smallTeam.professionalTaxInr, 0)
  assert.equal(smallTeam.tdsMonthlyInr, 0)

  // Bug-fix regression: ₹45,000 contracted employee with ₹12,000 prorated earned gross MUST NOT trigger ESIC!
  const proratedHighEarner = computeStatutoryCompensation({
    grossMonthlyInr: 12000,
    contractedGrossMonthlyInr: 45000,
    activeCompanyHeadcount: 15,
    tenureYears: 1,
  })
  assert.equal(proratedHighEarner.esicApplicable, false)
  assert.equal(proratedHighEarner.esicEmployeeInr, 0)

  // Scaled team (>=20) with ₹60,000/mo -> EPF capped at ₹25,000 ceiling (12% = ₹3,000)
  const scaledTeam = computeStatutoryCompensation({
    grossMonthlyInr: 60000,
    contractedGrossMonthlyInr: 60000,
    activeCompanyHeadcount: 22,
    tenureYears: 2,
    isFixedTerm: true,
    isRetrenchment: true,
  })
  assert.equal(scaledTeam.epfApplicable, true)
  assert.equal(scaledTeam.epfEmployeeInr, 3000)
  assert.equal(scaledTeam.esicApplicable, false)
  assert.equal(scaledTeam.gratuityEligible, true)
  assert.ok(scaledTeam.retrenchmentCompensationInr > 0)
  assert.match(scaledTeam.netTakeHomeWords, /^Rupees .+ Only$/)
})
