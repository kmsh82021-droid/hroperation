import test from 'node:test'
import assert from 'node:assert/strict'
import {
  buildFlowmingoJobDescription,
  MANDATORY_HIRING_PROCESS_NOTICE,
} from '../lib/flowmingo.ts'

test('MANDATORY_HIRING_PROCESS_NOTICE defines all 4 rounds and non-receipt policy', () => {
  assert.equal(MANDATORY_HIRING_PROCESS_NOTICE.rounds.length, 4)
  assert.match(MANDATORY_HIRING_PROCESS_NOTICE.rounds[0].name, /CV/i)
  assert.match(MANDATORY_HIRING_PROCESS_NOTICE.rounds[1].name, /Technical.*Coding.*MCQ/i)
  assert.match(MANDATORY_HIRING_PROCESS_NOTICE.rounds[2].name, /AI Interview/i)
  assert.match(MANDATORY_HIRING_PROCESS_NOTICE.rounds[3].name, /HR Interview.*Zivic Nexus/i)
  assert.match(
    MANDATORY_HIRING_PROCESS_NOTICE.selectionPolicy,
    /do not receive an email.*not selected/i
  )
})

test('buildFlowmingoJobDescription always attaches the mandatory 4-round notice and R2/R3/R4 schedules', () => {
  const desc = buildFlowmingoJobDescription({
    roleId: 'role-1',
    title: 'Full Stack Developer Intern',
    track: 'Internship',
    workplaceType: 'Hybrid',
    employmentType: 'Internship',
    examInterviewMethod: 'Online Coding Assessment',
    r2ExamDate: '2026-12-22',
    r2ExamTime: '11:00 AM – 11:20 AM IST',
    r3InterviewDate: '2026-12-24',
    r3InterviewTime: '2:00 PM – 2:20 PM IST',
    r4HrDate: '2026-12-26',
    r4HrTime: '4:00 PM – 5:00 PM IST',
  })

  assert.match(desc, /Mandatory 4-Round Hiring Process & Selection Notice/)
  assert.match(desc, /Round 1 — Automated CV & Profile Screening/)
  assert.match(desc, /Round 2 — Online Assessment.*2026-12-22 \| 11:00 AM – 11:20 AM IST/)
  assert.match(desc, /\[Online Coding Assessment\]/)
  assert.match(desc, /Round 3 — AI Interview — Scheduled: 2026-12-24 \| 2:00 PM – 2:20 PM IST/)
  assert.match(desc, /Round 4 — Final HR Interview \(Zivic Nexus\) — Scheduled: 2026-12-26 \| 4:00 PM – 5:00 PM IST/)
  assert.match(desc, /If you do not receive an email invitation for the next round/i)
})
