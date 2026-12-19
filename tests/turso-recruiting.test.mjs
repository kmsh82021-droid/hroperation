import test from 'node:test'
import assert from 'node:assert/strict'
import {
  createAssessmentSsoToken,
  verifyAssessmentSsoToken,
  mapTursoCandidateRow,
  hashDeletedCandidateEmailKey,
  deletedCandidateFcidKey,
} from '../lib/turso-recruiting.ts'

test('createAssessmentSsoToken and verifyAssessmentSsoToken round-trip cleanly', () => {
  const secret = 'test-shared-sso-secret-64chars-0123456789abcdef0123456789abcdef'
  const token = createAssessmentSsoToken('Founder@ZivicNexus.com', secret, 90)
  assert.ok(token && token.includes('.'))

  const verified = verifyAssessmentSsoToken(token, secret)
  assert.ok(verified)
  assert.equal(verified.role, 'admin')
  assert.equal(verified.email, 'founder@zivicnexus.com')
  assert.ok(verified.exp > Math.floor(Date.now() / 1000))
})

test('verifyAssessmentSsoToken rejects tampered tokens, wrong secrets, and expired tokens', () => {
  const secret = 'correct-secret-1234567890'
  const token = createAssessmentSsoToken('hr@zivicnexus.com', secret, 60)
  assert.ok(token)

  // Wrong secret
  assert.equal(verifyAssessmentSsoToken(token, 'wrong-secret-0987654321'), null)

  // Tampered signature
  const tampered = `${token.slice(0, -4)}AAAA`
  assert.equal(verifyAssessmentSsoToken(tampered, secret), null)

  // Expired token
  const expired = createAssessmentSsoToken('hr@zivicnexus.com', secret, -10)
  assert.ok(expired)
  assert.equal(verifyAssessmentSsoToken(expired, secret), null)
})

test('mapTursoCandidateRow maps recruiting, CV, and assessment columns with safe defaults', () => {
  const mapped = mapTursoCandidateRow({
    id: 'cand-1',
    name: 'Khayti Gube',
    email: 'kmsh82021@gmail.com',
    phone: '9990749770',
    role_id: 'role-smm',
    role_title: 'Social Media Marketing Intern',
    flowmingo_project_id: 'proj-1',
    flowmingo_apply_url: 'https://talent.flowmingo.ai/jobs/smm',
    cv_link: 'https://data.flowmingo.ai/cv.pdf',
    cv_score: 78.5,
    access_code: 'AB12CD',
    mcq_status: 'submitted',
    megaexam_score: 18,
    megaexam_total: 20,
    tab_switches: 1,
    flowmingo_status: 'scored',
    flowmingo_score: 84,
    r1_status: 'scored',
    r1_score: 70,
    r2_status: 'scored',
    r2_score: 84,
    r3_status: 'scored',
    r3_score: 90,
    final_score: 81.6,
    promoted_offer_id: 'offer-99',
    created_at: '2026-12-18T10:00:00Z',
    updated_at: '2026-12-18T12:00:00Z',
  })

  assert.equal(mapped.id, 'cand-1')
  assert.equal(mapped.phone, '9990749770')
  assert.equal(mapped.role_title, 'Social Media Marketing Intern')
  assert.equal(mapped.cv_score, 78.5)
  assert.equal(mapped.megaexam_score, 18)
  assert.equal(mapped.megaexam_total, 20)
  assert.equal(mapped.flowmingo_score, 84)
  assert.equal(mapped.r1_score, 70)
  assert.equal(mapped.r2_score, 84)
  assert.equal(mapped.r3_score, 90)
  assert.equal(mapped.final_score, 81.6)
  assert.equal(mapped.resume_evaluation, 'To be evaluated')
  assert.equal(mapped.promoted_offer_id, 'offer-99')
})

test('hashDeletedCandidateEmailKey and deletedCandidateFcidKey produce deterministic blocklist keys', () => {
  const k1 = hashDeletedCandidateEmailKey('  TestUser@Example.COM ')
  const k2 = hashDeletedCandidateEmailKey('testuser@example.com')
  assert.equal(k1, k2)
  assert.match(k1, /^email:[0-9a-f]{64}$/)
  assert.equal(deletedCandidateFcidKey('  abc-123  '), 'fcid:abc-123')
})
