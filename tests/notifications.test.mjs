import test from 'node:test'
import assert from 'node:assert/strict'
import {
  canReceiveApplicantNotifications,
  isActionableNotificationKind,
  parseUnreviewedApplicantNotifications,
  readLarkTextField,
} from '../lib/notification-helpers.ts'
import { ACCESS_LEVELS } from '../lib/rbac.ts'

test('canReceiveApplicantNotifications allows only founder, admin, director, hr_admin, and hr_executive', () => {
  const allowed = new Set(['founder', 'admin', 'director', 'hr_admin', 'hr_executive'])
  for (const tier of ACCESS_LEVELS) {
    assert.equal(
      canReceiveApplicantNotifications(tier),
      allowed.has(tier),
      `Unexpected applicant notification visibility for tier ${tier}`
    )
  }
})

test('isActionableNotificationKind counts new_applicant and task events in badge count', () => {
  assert.equal(isActionableNotificationKind('new_applicant'), true)
  assert.equal(isActionableNotificationKind('task_assigned'), true)
  assert.equal(isActionableNotificationKind('task_pending_approval'), true)
  assert.equal(isActionableNotificationKind('task_approved'), true)
  assert.equal(isActionableNotificationKind('team_leave_pending'), true)

  assert.equal(isActionableNotificationKind('leave_pending'), false)
  assert.equal(isActionableNotificationKind('visitor_checkin'), false)
  assert.equal(isActionableNotificationKind('expense_pending'), false)
  assert.equal(isActionableNotificationKind('pr_pending'), false)
})

test('readLarkTextField normalizes strings, rich-text arrays, and empty link objects', () => {
  assert.equal(readLarkTextField('  Aarav Mehta  '), 'Aarav Mehta')
  assert.equal(readLarkTextField([{ text: 'Growth' }, { text: 'Marketing' }]), 'Growth, Marketing')
  assert.equal(
    readLarkTextField([{ record_ids: null, table_id: 'tbl123', text: null, text_arr: [], type: 'text' }]),
    ''
  )
  assert.equal(
    readLarkTextField([{ text: null, text_arr: ['Sales Intern'] }]),
    'Sales Intern'
  )
  assert.equal(readLarkTextField(null), '')
  assert.equal(readLarkTextField(undefined), '')
})

test('parseUnreviewedApplicantNotifications returns only non-empty unreviewed submissions sorted newest first', () => {
  const fallback = '2026-12-04T08:00:00.000Z'
  const items = [
    // Blank placeholder row from Lark Bitable — must be skipped
    {
      record_id: 'recBlank1',
      fields: { 'Candidate Name': null, Email: null, 'Phone Number': null, 'Resume Evaluation': null },
    },
    // Already evaluated & hired — must be excluded
    {
      record_id: 'recHired1',
      created_time: Date.parse('2026-12-04T07:05:47.000Z'),
      fields: {
        'Candidate Name': 'Shraddha',
        Email: 'senshraddha5@gmail.com',
        'Resume Evaluation': 'Passed',
        'Hiring Status': 'Hired',
        'Multiple Options': ['Internship'],
      },
    },
    // Pending evaluation (empty Resume Evaluation) — must be included
    {
      record_id: 'recNew1',
      created_time: Date.parse('2026-12-04T06:00:00.000Z'),
      fields: {
        'Candidate Name': 'Rohan Verma',
        Email: 'rohan@example.com',
        'Phone Number': '9876543210',
        'Resume Evaluation': '',
        'Multiple Options': ['Full-Time'],
        Position: [{ text: null, text_arr: [] }],
      },
    },
    // Pending evaluation ("To be evaluated", newer, seconds timestamp) — must appear first
    {
      record_id: 'recNew2',
      created_time: Math.floor(Date.parse('2026-12-04T07:30:00.000Z') / 1000),
      fields: {
        'Candidate Name': 'Ananya Singh',
        Email: 'ananya@example.com',
        'Resume Evaluation': 'To be evaluated',
        Position: [{ text: 'UI/UX Designer' }],
      },
    },
    // Empty eval but marked Not hired — must be excluded
    {
      record_id: 'recNotHired',
      created_time: Date.parse('2026-12-04T07:45:00.000Z'),
      fields: {
        'Candidate Name': 'Withdrawn Candidate',
        Email: 'withdrawn@example.com',
        'Resume Evaluation': null,
        'Hiring Status': 'Not hired',
      },
    },
    // Email-only submission with missing created_time — uses fallback timestamp & email in sub
    {
      record_id: 'recEmailOnly',
      fields: {
        'Candidate Name': '',
        Email: 'candidate@college.edu',
        'Resume Evaluation': null,
      },
    },
  ]

  const result = parseUnreviewedApplicantNotifications(items, fallback)
  assert.equal(result.length, 3)

  // Newest first: fallback (08:00), recNew2 (07:30), recNew1 (06:00)
  assert.equal(result[0].id, 'app-recEmailOnly')
  assert.equal(result[0].kind, 'new_applicant')
  assert.equal(result[0].label, 'New application: candidate@college.edu')
  assert.equal(result[0].sub, 'candidate@college.edu · Awaiting review')
  assert.equal(result[0].link, '/admin/applicants')
  assert.equal(result[0].timestamp, fallback)

  assert.equal(result[1].id, 'app-recNew2')
  assert.equal(result[1].label, 'New application: Ananya Singh')
  assert.equal(result[1].sub, 'UI/UX Designer · Awaiting review')
  assert.equal(result[1].timestamp, '2026-12-04T07:30:00.000Z')

  assert.equal(result[2].id, 'app-recNew1')
  assert.equal(result[2].label, 'New application: Rohan Verma')
  assert.equal(result[2].sub, 'Full-Time · Awaiting review')
  assert.equal(result[2].timestamp, '2026-12-04T06:00:00.000Z')
})

test('parseUnreviewedApplicantNotifications handles empty, null, and limit edge cases safely', () => {
  assert.deepEqual(parseUnreviewedApplicantNotifications(null), [])
  assert.deepEqual(parseUnreviewedApplicantNotifications(undefined), [])
  assert.deepEqual(parseUnreviewedApplicantNotifications([]), [])

  const many = Array.from({ length: 5 }, (_, i) => ({
    record_id: `r${i}`,
    created_time: Date.parse(`2026-12-04T0${i}:00:00.000Z`),
    fields: { 'Candidate Name': `Person ${i}`, 'Resume Evaluation': null },
  }))
  assert.equal(parseUnreviewedApplicantNotifications(many, '2026-12-04T00:00:00.000Z', 2).length, 2)
  assert.equal(parseUnreviewedApplicantNotifications(many, '2026-12-04T00:00:00.000Z', 0).length, 0)
})
