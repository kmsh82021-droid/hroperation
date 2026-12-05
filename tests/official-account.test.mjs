import assert from 'node:assert/strict'
import test from 'node:test'
import {
  generateTempPassword,
  isAcceptableTempPassword,
  isOfficialTeamEmail,
  suggestOfficialEmail,
} from '../lib/official-account.ts'
import { canManageOfficialAccounts } from '../lib/rbac.ts'
import { isActionableNotificationKind } from '../lib/notification-helpers.ts'

test('suggestOfficialEmail cleans tracked role & college suffixes', () => {
  assert.equal(
    suggestOfficialEmail('Shraddha [Internship: Marketing Management] (Banaras Hindu University)'),
    'shraddha@team.zivicnexus.com'
  )
  assert.equal(
    suggestOfficialEmail('Aarav Sharma (B.Tech)'),
    'aarav.sharma@team.zivicnexus.com'
  )
  assert.equal(suggestOfficialEmail(''), 'new.member@team.zivicnexus.com')
})

test('isOfficialTeamEmail enforces @team.zivicnexus.com domain strictly', () => {
  assert.equal(isOfficialTeamEmail('shraddha@team.zivicnexus.com'), true)
  assert.equal(isOfficialTeamEmail('Aarav.Sharma-01@TEAM.ZIVICNEXUS.COM '), true)
  assert.equal(isOfficialTeamEmail('shraddha@gmail.com'), false)
  assert.equal(isOfficialTeamEmail('shraddha@zivicnexus.com'), false)
  assert.equal(isOfficialTeamEmail('bad email@team.zivicnexus.com'), false)
  assert.equal(isOfficialTeamEmail('@team.zivicnexus.com'), false)
})

test('generateTempPassword creates >= 14-char strong password covering all 4 classes', () => {
  for (let i = 0; i < 10; i++) {
    const pw = generateTempPassword(14)
    assert.equal(pw.length, 14)
    assert.match(pw, /[A-Z]/)
    assert.match(pw, /[a-z]/)
    assert.match(pw, /[0-9]/)
    assert.match(pw, /[@#$%&*!?]/)
    assert.equal(isAcceptableTempPassword(pw), true)
  }
  assert.equal(isAcceptableTempPassword('short'), false)
  assert.equal(isAcceptableTempPassword('has space123'), false)
})

test('canManageOfficialAccounts restricts credentials creation to Founder/Admin/Director/HR Admin', () => {
  assert.equal(canManageOfficialAccounts('founder'), true)
  assert.equal(canManageOfficialAccounts('admin'), true)
  assert.equal(canManageOfficialAccounts('director'), true)
  assert.equal(canManageOfficialAccounts('hr_admin'), true)
  assert.equal(canManageOfficialAccounts('hr_executive'), false)
  assert.equal(canManageOfficialAccounts('manager'), false)
  assert.equal(canManageOfficialAccounts('employee'), false)
  assert.equal(canManageOfficialAccounts('intern'), false)
})

test('offer_accepted is counted as an actionable notification kind', () => {
  assert.equal(isActionableNotificationKind('offer_accepted'), true)
  assert.equal(isActionableNotificationKind('offer_declined'), true)
})
