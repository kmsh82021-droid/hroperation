import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {
  computeCandidateEmployeeId,
  isValidEmployeeId,
  normalizeDobToDdmmyyyy,
} from '../lib/employee-id.ts'

test('normalizeDobToDdmmyyyy parses ISO & DD-MM-YYYY and rejects invalid calendar dates', () => {
  assert.deepEqual(normalizeDobToDdmmyyyy('2002-08-15'), {
    ddmmyyyy: '15082002',
    isoDate: '2002-08-15',
  })
  assert.deepEqual(normalizeDobToDdmmyyyy('15/08/2002'), {
    ddmmyyyy: '15082002',
    isoDate: '2002-08-15',
  })
  assert.deepEqual(normalizeDobToDdmmyyyy('29-02-2000'), {
    ddmmyyyy: '29022000',
    isoDate: '2000-02-29',
  })
  assert.equal(normalizeDobToDdmmyyyy('2001-02-29'), null)
  assert.equal(normalizeDobToDdmmyyyy('2026-13-01'), null)
  assert.equal(normalizeDobToDdmmyyyy(''), null)
})

test('computeCandidateEmployeeId strictly implements D1, D2, F1, N=F1*342 and ASCII capital letter', () => {
  // DOB: 1999-05-14 -> DDMMYYYY = 14051999
  // D2 = 1+4+0+5+1+9+9+9 = 38
  // timestamp = 1796472007 -> unit digit D1 = 7
  // F1 = 38 * (7 + 1) = 304
  // N = 304 * 342 = 103968
  // first 2 digits of N = "10"
  // 103968 % 26 = 20 -> 65 + 20 = 85 -> ASCII 'U'
  const res = computeCandidateEmployeeId({
    dob: '1999-05-14',
    timestampMs: 1796472007,
    collisionOffset: 0,
  })
  assert.ok(res)
  assert.equal(res.ddmmyyyy, '14051999')
  assert.equal(res.d1, 7)
  assert.equal(res.d2, 38)
  assert.equal(res.f1, 304)
  assert.equal(res.n, 103968)
  assert.equal(res.twoDigits, '10')
  assert.equal(res.asciiCode, 85)
  assert.equal(res.letter, 'U')
  assert.equal(res.employeeId, 'ZN1405199910U')
  assert.equal(isValidEmployeeId(res.employeeId), true)
})

test('collision resolution never produces duplicate Employee IDs even for identical DOB and timestamp', () => {
  const assigned = new Set()
  for (let i = 0; i < 350; i++) {
    let picked = null
    for (let offset = 0; offset < 2860; offset++) {
      const candidate = computeCandidateEmployeeId({
        dob: '2001-01-01',
        timestampMs: 1796472003,
        collisionOffset: offset,
      })
      assert.ok(candidate)
      assert.equal(isValidEmployeeId(candidate.employeeId), true)
      if (!assigned.has(candidate.employeeId)) {
        picked = candidate.employeeId
        break
      }
    }
    assert.ok(picked, `Must allocate unique ID at iteration ${i}`)
    assert.equal(assigned.has(picked), false)
    assigned.add(picked)
  }
  assert.equal(assigned.size, 350)
})

test('Employee ID lifecycle is wired across D1 uniqueness registry, acceptance, credentials email, and portal UI', () => {
  const root = path.resolve(import.meta.dirname, '..')
  const offersD1 = fs.readFileSync(path.join(root, 'lib/offers-d1.ts'), 'utf8')
  const credRoute = fs.readFileSync(path.join(root, 'app/api/admin/offers/credentials/route.ts'), 'utf8')
  const acceptRoute = fs.readFileSync(path.join(root, 'app/api/offers/[token]/route.ts'), 'utf8')
  const offerPage = fs.readFileSync(path.join(root, 'app/offer/[token]/page.tsx'), 'utf8')
  const applicantsPage = fs.readFileSync(path.join(root, 'app/(app)/admin/applicants/page.tsx'), 'utf8')

  assert.ok(offersD1.includes('employee_id  TEXT PRIMARY KEY'), 'D1 employee_identities must enforce PRIMARY KEY uniqueness')
  assert.ok(credRoute.includes('assignUniqueEmployeeIdInD1'), 'Credentials API must assign unique Employee ID in D1')
  assert.ok(credRoute.includes('acceptance_email_verified'), 'Credentials API must gate on contact@zivicnexus.com confirmation')
  assert.ok(credRoute.includes('Employee ID:'), 'Credentials email HTML must include Employee ID')
  assert.ok(acceptRoute.includes('candidate_dob'), 'Offer acceptance API must support candidate_dob')
  assert.ok(offerPage.includes('Date of Birth'), 'Public offer page must collect candidate Date of Birth')
  assert.ok(applicantsPage.includes('Emp ID:'), 'Hiring column UI must display assigned Employee ID')
})
