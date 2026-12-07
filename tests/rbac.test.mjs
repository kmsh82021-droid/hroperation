import test from 'node:test'
import assert from 'node:assert/strict'
import {
  ACCESS_LEVELS,
  VALID_DB_ROLES,
  GRANULAR_PERMISSIONS,
  mapAccessLevelToDbRoles,
  resolveUserAccess,
  canGrantAccessLevel,
  getGrantableTiers,
  getGrantablePermissions,
  validateGrantedPermissions,
  canToggleTargetActive,
  canViewTargetCompensation,
  canViewTargetKyc,
  canVerifyAndPurgeKyc,
  canResetTargetFaceId,
  canSendOffers,
  canOverrideOfferSalary,
  canReadCareerRoles,
  canManageCareerRoles,
  canViewAuditLogs,
  canManageSso,
  canManageItTickets,
  canInspectRestrictedTabs,
  canBypassClockInVerification,
  getMissingOnboardingCertificates,
  canReviewLeaveRequest,
  canReviewAttendanceCorrection,
  canResendLeaveNotifications,
  canLogSickLeaveOnBehalf,
  canViewLeaveRecords,
  resolveInitialAccessFromLark,
} from '../lib/rbac.ts'

test('every canonical access tier maps strictly to Postgres CHECK-allowed user_roles values', () => {
  const allowed = new Set(VALID_DB_ROLES)
  assert.equal(ACCESS_LEVELS.length, 11)
  for (const level of ACCESS_LEVELS) {
    const dbRoles = mapAccessLevelToDbRoles(level)
    assert.ok(dbRoles.length >= 1, `${level} must map to at least one db role`)
    assert.ok(dbRoles.includes('employee'), `${level} must include baseline employee role`)
    for (const r of dbRoles) {
      assert.ok(allowed.has(r), `role "${r}" for tier "${level}" violates user_roles_role_check`)
    }
  }
  assert.deepEqual(mapAccessLevelToDbRoles('hr_admin'), ['hr', 'employee'])
  assert.deepEqual(mapAccessLevelToDbRoles('hr_executive'), ['hr', 'employee'])
  assert.deepEqual(mapAccessLevelToDbRoles('it_admin'), ['employee'])
  assert.deepEqual(mapAccessLevelToDbRoles('intern'), ['employee'])
})

test('Founder auto-detection and immutability cannot be bypassed', () => {
  const founder = resolveUserAccess({
    email: 'contact@zivicnexus.com',
    dbRoles: ['employee'],
    appMetadata: { hr_access_level: 'employee' },
  })
  assert.equal(founder.accessLevel, 'founder')
  assert.equal(founder.isFounder, true)
  assert.deepEqual(founder.permissions, [...GRANULAR_PERMISSIONS])

  // Admin cannot demote Founder
  const demoteByAdmin = canGrantAccessLevel({
    actorLevel: 'admin',
    targetCurrentLevel: 'founder',
    desiredLevel: 'employee',
    isSelf: false,
    targetEmail: 'contact@zivicnexus.com',
  })
  assert.equal(demoteByAdmin.allowed, false)

  // Even Founder cannot demote themselves out of Founder
  const selfDemote = canGrantAccessLevel({
    actorLevel: 'founder',
    targetCurrentLevel: 'founder',
    desiredLevel: 'admin',
    isSelf: true,
    targetEmail: 'contact@zivicnexus.com',
  })
  assert.equal(selfDemote.allowed, false)

  // Nobody can deactivate Founder
  assert.equal(
    canToggleTargetActive({
      actorLevel: 'founder',
      targetCurrentLevel: 'founder',
      isSelf: false,
      targetEmail: 'contact@zivicnexus.com',
    }).allowed,
    false
  )
})

test('separation of duties: no self-escalation and strict grant ceilings', () => {
  // Admin cannot self-escalate to Founder
  assert.equal(
    canGrantAccessLevel({
      actorLevel: 'admin',
      targetCurrentLevel: 'admin',
      desiredLevel: 'founder',
      isSelf: true,
    }).allowed,
    false
  )

  // Admin can grant up to hr_admin on regular employees, but not admin/director/founder
  const adminGrantable = getGrantableTiers({
    actorLevel: 'admin',
    targetCurrentLevel: 'employee',
    isSelf: false,
  })
  assert.ok(adminGrantable.includes('hr_admin'))
  assert.ok(adminGrantable.includes('accounts'))
  assert.ok(adminGrantable.includes('it_admin'))
  assert.ok(!adminGrantable.includes('founder'))
  assert.ok(!adminGrantable.includes('admin'))
  assert.ok(!adminGrantable.includes('director'))

  // HR Admin can ONLY assign employee or intern to non-privileged staff
  const hrGrantable = getGrantableTiers({
    actorLevel: 'hr_admin',
    targetCurrentLevel: 'employee',
    isSelf: false,
  })
  assert.deepEqual(hrGrantable.sort(), ['employee', 'intern'])

  // HR Admin cannot modify another HR Admin or Accounts user
  assert.equal(
    canGrantAccessLevel({
      actorLevel: 'hr_admin',
      targetCurrentLevel: 'accounts',
      desiredLevel: 'employee',
      isSelf: false,
    }).allowed,
    false
  )

  // Manager / Employee / IT Admin cannot grant any access levels
  for (const level of ['hr_executive', 'accounts', 'it_admin', 'reception', 'manager', 'employee', 'intern']) {
    assert.equal(
      getGrantableTiers({
        actorLevel: level,
        targetCurrentLevel: 'employee',
        isSelf: false,
      }).length,
      0,
      `${level} must not be able to grant access`
    )
  }
})

test('compensation visibility enforces Founder privacy and hides salaries from Managers & unpermitted HR', () => {
  const founder = resolveUserAccess({ email: 'contact@zivicnexus.com' })
  const admin = resolveUserAccess({ email: 'ops@team.zivicnexus.com', appMetadata: { hr_access_level: 'admin' } })
  const accounts = resolveUserAccess({ email: 'acc@team.zivicnexus.com', appMetadata: { hr_access_level: 'accounts' } })
  const hrDefault = resolveUserAccess({ email: 'hr@team.zivicnexus.com', appMetadata: { hr_access_level: 'hr_admin' } })
  const hrWithPay = resolveUserAccess({
    email: 'hr2@team.zivicnexus.com',
    appMetadata: { hr_access_level: 'hr_admin', hr_permissions: ['view_compensation', 'verify_kyc'] },
  })
  const manager = resolveUserAccess({ email: 'mgr@team.zivicnexus.com', appMetadata: { hr_access_level: 'manager' } })

  // Founder salary visible ONLY to Founder (and self)
  assert.equal(canViewTargetCompensation({ actor: founder, targetLevel: 'founder', isSelf: true }), true)
  assert.equal(canViewTargetCompensation({ actor: admin, targetLevel: 'founder', isSelf: false }), false)
  assert.equal(canViewTargetCompensation({ actor: accounts, targetLevel: 'founder', isSelf: false }), false)
  assert.equal(canViewTargetCompensation({ actor: hrWithPay, targetLevel: 'founder', isSelf: false }), false)

  // Employee salary: visible to founder/admin/accounts/hrWithPay; hidden from manager & default hr_admin
  assert.equal(canViewTargetCompensation({ actor: accounts, targetLevel: 'employee', isSelf: false }), true)
  assert.equal(canViewTargetCompensation({ actor: hrDefault, targetLevel: 'employee', isSelf: false }), false)
  assert.equal(canViewTargetCompensation({ actor: hrWithPay, targetLevel: 'employee', isSelf: false }), true)
  assert.equal(canViewTargetCompensation({ actor: manager, targetLevel: 'employee', isSelf: false }), false)
  assert.equal(canViewTargetCompensation({ actor: manager, targetLevel: 'manager', isSelf: true }), true)
})

test('KYC, Face ID, Career Roles, Offers, Audit Logs & IT Admin boundaries', () => {
  const founder = resolveUserAccess({ email: 'founder@team.zivicnexus.com' })
  const hrAdmin = resolveUserAccess({ email: 'hr@team.zivicnexus.com', appMetadata: { hr_access_level: 'hr_admin' } })
  const hrExec = resolveUserAccess({ email: 'recruiter@team.zivicnexus.com', appMetadata: { hr_access_level: 'hr_executive' } })
  const itAdmin = resolveUserAccess({ email: 'it@team.zivicnexus.com', appMetadata: { hr_access_level: 'it_admin' } })

  // KYC visibility & purge
  assert.equal(canViewTargetKyc({ actor: hrAdmin, targetLevel: 'employee', isSelf: false }), 'full')
  assert.equal(canViewTargetKyc({ actor: hrAdmin, targetLevel: 'founder', isSelf: false }), 'none')
  assert.equal(canViewTargetKyc({ actor: hrExec, targetLevel: 'employee', isSelf: false }), 'status_only')
  assert.equal(canVerifyAndPurgeKyc({ actor: hrAdmin, targetLevel: 'employee' }), true)
  assert.equal(canVerifyAndPurgeKyc({ actor: hrAdmin, targetLevel: 'founder' }), false)
  assert.equal(canResetTargetFaceId({ actor: hrAdmin, targetLevel: 'employee' }), true)
  assert.equal(canResetTargetFaceId({ actor: hrAdmin, targetLevel: 'director' }), false)

  // Career roles & Offers
  assert.equal(canReadCareerRoles('hr_admin'), true)
  assert.equal(canReadCareerRoles('hr_executive'), true)
  assert.equal(canManageCareerRoles(hrAdmin), false)
  assert.equal(canSendOffers(hrAdmin), true)
  assert.equal(canSendOffers(hrExec), false)
  assert.equal(canOverrideOfferSalary(hrAdmin), false)
  assert.equal(canOverrideOfferSalary(founder), true)

  // Audit logs & SSO strictly Founder-only
  assert.equal(canViewAuditLogs('founder'), true)
  assert.equal(canViewAuditLogs('admin'), false)
  assert.equal(canViewAuditLogs('hr_admin'), false)
  assert.equal(canManageSso('founder'), true)
  assert.equal(canManageSso('admin'), false)

  // IT Admin manages IT tickets, NOT HR
  assert.equal(canManageItTickets(itAdmin.accessLevel), true)
  assert.equal(canManageItTickets('hr_admin'), false)
})

test('Lark SSO initial role mapping maps HR to hr_admin/hr_executive, NEVER admin, and interns ALWAYS to intern', () => {
  assert.equal(resolveInitialAccessFromLark('contact@zivicnexus.com', ''), 'founder')
  assert.equal(resolveInitialAccessFromLark('founder@team.zivicnexus.com', 'Founder'), 'founder')
  // Non-founder emails MUST NEVER become founder via free-text Lark job titles
  assert.equal(resolveInitialAccessFromLark('ea@team.zivicnexus.com', 'Executive Assistant to CEO'), 'employee')
  assert.equal(resolveInitialAccessFromLark('intern1@team.zivicnexus.com', "Founder's Office Intern"), 'intern')
  // Intern/Trainee roles with HRBP/HR/Lead/Manager keywords MUST map to intern (not hr_admin/manager!)
  assert.equal(resolveInitialAccessFromLark('intern2@team.zivicnexus.com', 'HRBP & Talent Operations Intern'), 'intern')
  assert.equal(resolveInitialAccessFromLark('intern3@team.zivicnexus.com', 'HR Intern'), 'intern')
  assert.equal(resolveInitialAccessFromLark('intern4@team.zivicnexus.com', 'Lead Generation Trainee'), 'intern')
  assert.equal(resolveInitialAccessFromLark('hr@team.zivicnexus.com', 'HR Head'), 'hr_admin')
  assert.equal(resolveInitialAccessFromLark('priya@team.zivicnexus.com', 'HRBP'), 'hr_admin')
  assert.equal(resolveInitialAccessFromLark('riya@team.zivicnexus.com', 'Talent Acquisition Recruiter'), 'hr_executive')
  assert.equal(resolveInitialAccessFromLark('amit@team.zivicnexus.com', 'Senior Accountant'), 'accounts')
  assert.equal(resolveInitialAccessFromLark('dev@team.zivicnexus.com', 'IT Support Engineer'), 'it_admin')
  assert.equal(resolveInitialAccessFromLark('neha@team.zivicnexus.com', 'Engineering Manager'), 'manager')
  assert.equal(resolveInitialAccessFromLark('rohit@team.zivicnexus.com', 'Marketing Intern'), 'intern')
  assert.equal(resolveInitialAccessFromLark('alex@team.zivicnexus.com', 'Software Engineer'), 'employee')
})

test('granular permission grant ceilings prevent privilege escalation by HR Admin and Admin/Director', () => {
  const founder = resolveUserAccess({ email: 'contact@zivicnexus.com' })
  const admin = resolveUserAccess({ email: 'ops@team.zivicnexus.com', appMetadata: { hr_access_level: 'admin' } })
  const director = resolveUserAccess({ email: 'dir@team.zivicnexus.com', appMetadata: { hr_access_level: 'director' } })
  const hrAdmin = resolveUserAccess({ email: 'hr@team.zivicnexus.com', appMetadata: { hr_access_level: 'hr_admin' } })

  // Founder can grant all 7 permissions
  assert.deepEqual(getGrantablePermissions(founder), [...GRANULAR_PERMISSIONS])

  // Admin can grant permissions they hold, NEVER override_offer_salary or posh_icc
  const adminGrantable = getGrantablePermissions(admin)
  assert.ok(adminGrantable.includes('view_compensation'))
  assert.ok(!adminGrantable.includes('override_offer_salary'))
  assert.ok(!adminGrantable.includes('posh_icc'))
  assert.equal(
    validateGrantedPermissions({ actor: admin, requested: ['posh_icc'] }).allowed,
    false
  )

  // Director (does not hold manage_career_roles by default) cannot grant manage_career_roles
  assert.equal(
    validateGrantedPermissions({ actor: director, requested: ['manage_career_roles'] }).allowed,
    false
  )

  // HR Admin cannot grant ANY elevated granular permissions to employees/interns
  assert.deepEqual(getGrantablePermissions(hrAdmin), [])
  assert.equal(
    validateGrantedPermissions({ actor: hrAdmin, requested: ['view_compensation'] }).allowed,
    false
  )
  assert.equal(
    validateGrantedPermissions({ actor: hrAdmin, requested: ['send_offers'] }).allowed,
    false
  )
  assert.equal(
    validateGrantedPermissions({ actor: hrAdmin, requested: [] }).allowed,
    true
  )

  // Founder CAN recover/demote a non-founder email erroneously marked founder,
  // while canonical founder emails remain strictly immutable
  assert.equal(
    canGrantAccessLevel({
      actorLevel: 'founder',
      targetCurrentLevel: 'founder',
      desiredLevel: 'employee',
      isSelf: false,
      targetEmail: 'random@team.zivicnexus.com',
    }).allowed,
    true
  )
})

test('leave and correction approval RBAC enforces hr_admin/director/admin/founder access and strict anti-self-approval', () => {
  // Anti-self-approval: NEVER allowed, even for Founder, Admin, HR Admin, or self-designated approver
  for (const level of ['founder', 'admin', 'director', 'hr_admin', 'manager', 'reception', 'employee']) {
    assert.equal(
      canReviewLeaveRequest({
        actorLevel: level,
        actorId: 'user-1',
        targetUserId: 'user-1',
        designatedApproverId: 'user-1',
      }).allowed,
      false,
      `${level} must NEVER self-approve leave`
    )
    assert.equal(
      canReviewAttendanceCorrection({
        actorLevel: level,
        actorId: 'user-1',
        targetUserId: 'user-1',
      }).allowed,
      false,
      `${level} must NEVER self-approve attendance correction`
    )
  }

  // Founder / Admin / Director / HR Admin can review any other employee's leave request even if not designatedApproverId
  for (const level of ['founder', 'admin', 'director', 'hr_admin']) {
    assert.equal(
      canReviewLeaveRequest({
        actorLevel: level,
        actorId: 'actor-1',
        targetUserId: 'emp-1',
        designatedApproverId: 'mgr-9',
      }).allowed,
      true,
      `${level} must be able to review another staff member's leave request`
    )
    assert.equal(canResendLeaveNotifications(level), true)
    assert.equal(canLogSickLeaveOnBehalf(level), true)
    assert.equal(canViewLeaveRecords(level), true)
  }

  // Manager can review if designatedApproverId matches OR if listed in user_approvers (priority 1-3)
  assert.equal(
    canReviewLeaveRequest({
      actorLevel: 'manager',
      actorId: 'mgr-1',
      targetUserId: 'emp-1',
      designatedApproverId: 'mgr-1',
    }).allowed,
    true
  )
  assert.equal(
    canReviewLeaveRequest({
      actorLevel: 'manager',
      actorId: 'mgr-2',
      targetUserId: 'emp-1',
      designatedApproverId: 'mgr-1',
      isAssignedApprover: true,
    }).allowed,
    true
  )
  // Even with isAssignedApprover=true, anti-self-approval MUST still block self-review
  assert.equal(
    canReviewLeaveRequest({
      actorLevel: 'manager',
      actorId: 'emp-1',
      targetUserId: 'emp-1',
      designatedApproverId: 'emp-1',
      isAssignedApprover: true,
    }).allowed,
    false
  )
  assert.equal(
    canReviewLeaveRequest({
      actorLevel: 'manager',
      actorId: 'mgr-1',
      targetUserId: 'emp-1',
      designatedApproverId: 'mgr-2',
    }).allowed,
    false
  )

  // Unprivileged tiers cannot review others' leave requests (unless explicitly designated approver)
  for (const level of ['hr_executive', 'accounts', 'it_admin', 'reception', 'employee', 'intern']) {
    assert.equal(
      canReviewLeaveRequest({
        actorLevel: level,
        actorId: 'actor-2',
        targetUserId: 'emp-1',
        designatedApproverId: 'mgr-1',
      }).allowed,
      false,
      `${level} must not review unassigned leave requests`
    )
    assert.equal(canResendLeaveNotifications(level), false)
  }

  // Attendance corrections & sick leave on behalf: Founder / Admin / Director / HR Admin / Reception
  for (const level of ['founder', 'admin', 'director', 'hr_admin', 'reception']) {
    assert.equal(
      canReviewAttendanceCorrection({
        actorLevel: level,
        actorId: 'actor-1',
        targetUserId: 'emp-1',
      }).allowed,
      true
    )
    assert.equal(canLogSickLeaveOnBehalf(level), true)
  }
  for (const level of ['hr_executive', 'accounts', 'it_admin', 'manager', 'employee', 'intern']) {
    assert.equal(
      canReviewAttendanceCorrection({
        actorLevel: level,
        actorId: 'actor-1',
        targetUserId: 'emp-1',
      }).allowed,
      false
    )
    assert.equal(canLogSickLeaveOnBehalf(level), false)
  }

  // Empty actor/target IDs rejected
  assert.equal(
    canReviewLeaveRequest({ actorLevel: 'founder', actorId: '', targetUserId: 'emp-1' }).allowed,
    false
  )
  assert.equal(
    canReviewAttendanceCorrection({ actorLevel: 'founder', actorId: 'a', targetUserId: '' }).allowed,
    false
  )
})

test('only founder, admin, director, and hr_admin can inspect Onboarding & KYC and Portal Access & Roles tabs', () => {
  for (const allowed of ['founder', 'admin', 'director', 'hr_admin']) {
    assert.equal(canInspectRestrictedTabs(allowed), true)
    assert.equal(canBypassClockInVerification(allowed), true)
  }
  for (const denied of ['hr_executive', 'accounts', 'it_admin', 'reception', 'manager', 'employee', 'intern']) {
    assert.equal(canInspectRestrictedTabs(denied), false)
    assert.equal(canBypassClockInVerification(denied), false)
  }
})

test('only founder is exempt from mandatory onboarding certificates to clock in', () => {
  assert.deepEqual(getMissingOnboardingCertificates(null, 'founder'), [])
  assert.equal(getMissingOnboardingCertificates(null, 'admin').length, 6)
  assert.equal(getMissingOnboardingCertificates(null, 'employee').length, 6)
  const fullDocs = {
    tenth: { url: 'https://cdn.example/10.pdf' },
    twelfth: { url: 'https://cdn.example/12.pdf' },
    graduation: { url: 'https://cdn.example/grad.pdf' },
    aadhaar: { purged_at: '2026-12-01T00:00:00Z' },
    pan: { verified: true },
    character: { url: 'https://cdn.example/char.pdf' },
  }
  assert.deepEqual(getMissingOnboardingCertificates(fullDocs, 'employee'), [])
})
