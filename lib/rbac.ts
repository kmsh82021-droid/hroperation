// ============================================================
// Central RBAC Engine — Zivic Nexus Unified HR Portal
// Pure, isomorphic module (safe in Server Components, API Routes,
// Client Components, and Node unit tests).
//
// Legal & Compliance alignment:
// - DPDP Act 2023 §7(i) & §8(4)-(7), DPDP Rules 2025 Rule 6(1)(a)-(e)
// - IT Act §43A & SPDI Rules 2011 Rule 3 (biometrics, passwords, health)
// - Aadhaar Act §29 (masked Aadhaar only after verification)
// - POSH Act 2013 §16-17 (confidential ICC-only access)
// - Code on Wages §50 & OSH Code §33 (registers/attendance/leave)
// - CERT-In 180-day immutable audit log retention
// ============================================================

export const VALID_DB_ROLES = [
  'employee',
  'admin',
  'director',
  'accounts',
  'reception',
  'manager',
  'hr',
] as const

export type DbRole = (typeof VALID_DB_ROLES)[number]

export const ACCESS_LEVELS = [
  'founder',
  'admin',
  'director',
  'hr_admin',
  'hr_executive',
  'accounts',
  'it_admin',
  'reception',
  'manager',
  'employee',
  'intern',
] as const

export type AccessLevel = (typeof ACCESS_LEVELS)[number]

export const GRANULAR_PERMISSIONS = [
  'view_compensation',
  'override_offer_salary',
  'manage_career_roles',
  'send_offers',
  'verify_kyc',
  'posh_icc',
  'export_reports',
] as const

export type GranularPermission = (typeof GRANULAR_PERMISSIONS)[number]

export interface PermissionDefinition {
  key: GranularPermission
  label: string
  description: string
  legalNote?: string
}

export const PERMISSION_DEFINITIONS: Record<GranularPermission, PermissionDefinition> = {
  view_compensation: {
    key: 'view_compensation',
    label: 'View Compensation (₹)',
    description: 'View non-executive monthly salary, stipend, and payroll payout figures.',
    legalNote: 'DPDP §7(i) purpose limitation — Founder/Director compensation remains masked.',
  },
  override_offer_salary: {
    key: 'override_offer_salary',
    label: 'Override Offer Salary',
    description: 'Issue offer letters with custom compensation outside the approved role band.',
  },
  manage_career_roles: {
    key: 'manage_career_roles',
    label: 'Manage Career Roles',
    description: 'Create, edit, pause, or delete open roles published on assessment.zivicnexus.com.',
  },
  send_offers: {
    key: 'send_offers',
    label: 'Send Offer Letters',
    description: 'Generate and dispatch official Offer Cum Appointment Letter packs to candidates.',
  },
  verify_kyc: {
    key: 'verify_kyc',
    label: 'Verify & Purge KYC Docs',
    description: 'Inspect onboarding Aadhaar/PAN uploads and purge raw IDs after verification.',
    legalNote: 'Aadhaar Act §29 & Zivic Nexus Privacy Policy §5(b).',
  },
  posh_icc: {
    key: 'posh_icc',
    label: 'POSH ICC Member',
    description: 'Designated Internal Complaints Committee access to confidential POSH grievances.',
    legalNote: 'POSH Act 2013 §16-17 confidentiality mandate.',
  },
  export_reports: {
    key: 'export_reports',
    label: 'Export Compliance Reports',
    description: 'Export CSV/XLSX/PDF attendance, leave, and payroll reconciliation reports.',
  },
}

export interface AccessTierDefinition {
  level: AccessLevel
  label: string
  shortLabel: string
  rank: number
  badgeClass: string
  description: string
  dbRoles: DbRole[]
  defaultPermissions: GranularPermission[]
  canView: string[]
  restrictedFrom: string[]
}

export const ACCESS_TIER_DEFINITIONS: Record<AccessLevel, AccessTierDefinition> = {
  founder: {
    level: 'founder',
    label: 'Founder / Super Admin',
    shortLabel: 'Founder',
    rank: 100,
    badgeClass: 'bg-orange-500/15 text-orange-500 border-orange-500/30',
    description: 'Unrestricted governance over staff access, compensation, SSO, immutable audit logs, and legal compliance.',
    dbRoles: ['admin', 'employee'],
    defaultPermissions: [...GRANULAR_PERMISSIONS],
    canView: [
      'All 11 access tiers & grant/revoke any level',
      'Full executive & staff compensation (₹)',
      'Career roles CRUD, hiring, offers & custom salary',
      'KYC verify & purge, Face ID reset, pending/inactive staff',
      'Immutable audit logs, SSO, system health & hard delete',
    ],
    restrictedFrom: [
      'Other staff private Diary entries (owner-only)',
      'Raw biometric Face ID 128-d templates (SPDI Rules)',
      'Deleting or tampering with CERT-In audit logs',
    ],
  },
  admin: {
    level: 'admin',
    label: 'Portal Admin',
    shortLabel: 'Admin',
    rank: 90,
    badgeClass: 'bg-red-500/15 text-red-500 border-red-500/30',
    description: 'Senior operational administrator. Manages staff up to HR Admin, departments, and day-to-day operations.',
    dbRoles: ['admin', 'employee'],
    defaultPermissions: [
      'view_compensation',
      'manage_career_roles',
      'send_offers',
      'verify_kyc',
      'export_reports',
    ],
    canView: [
      'Grant access tiers up to HR Admin',
      'Non-executive compensation, payroll & leave ops',
      'Hiring, applicants, offers & non-exec career roles',
      'KYC verify/purge, Face ID reset & system status (read)',
    ],
    restrictedFrom: [
      'Modifying Founder access, status, or salary',
      'Immutable Audit Logs, SSO secrets & hard-deleting accounts',
      'Private Diary entries & POSH complaints (unless ICC perm)',
    ],
  },
  director: {
    level: 'director',
    label: 'Director / Executive',
    shortLabel: 'Director',
    rank: 85,
    badgeClass: 'bg-purple-500/15 text-purple-500 border-purple-500/30',
    description: 'Executive oversight across departments, workforce analytics, approvals, and hiring.',
    dbRoles: ['director', 'employee'],
    defaultPermissions: ['view_compensation', 'send_offers', 'verify_kyc', 'export_reports'],
    canView: [
      'Grant access tiers up to HR Admin',
      'Workforce analytics, org hierarchy & staff summaries',
      'Non-executive payroll, leave allowances & hiring pipeline',
      'System status (read-only) & general grievances',
    ],
    restrictedFrom: [
      'Founder salary & Founder account settings',
      'SSO configuration, Audit Logs & account hard-delete',
      'Private Diary entries & POSH cases (unless ICC perm)',
    ],
  },
  hr_admin: {
    level: 'hr_admin',
    label: 'HR Admin / HRBP',
    shortLabel: 'HR Admin',
    rank: 70,
    badgeClass: 'bg-teal-500/15 text-teal-500 border-teal-500/30',
    description: 'Full operational HR: hiring, onboarding KYC verify & purge, attendance, leave ops, and employee/intern provisioning.',
    dbRoles: ['hr', 'employee'],
    defaultPermissions: ['send_offers', 'verify_kyc', 'export_reports'],
    canView: [
      'Full hiring pipeline, applicants & offers within role band',
      'Onboarding KYC verify & purge + Face ID reset (non-exec)',
      'Attendance, leave records, LOP & pending/inactive staff',
      'Provision Employee & Intern access tiers',
    ],
    restrictedFrom: [
      'Granting Admin/Director/HR/Accounts/IT roles',
      'Founder/Executive profiles & ₹ salaries (unless View Compensation granted)',
      'Custom salary overrides above role band, SSO, Audit Logs & IT Portal',
    ],
  },
  hr_executive: {
    level: 'hr_executive',
    label: 'HR Executive / Recruiter',
    shortLabel: 'HR Exec',
    rank: 55,
    badgeClass: 'bg-cyan-500/15 text-cyan-500 border-cyan-500/30',
    description: 'Recruiting & HR coordination: applicant screening, interview stages, and attendance/leave viewing.',
    dbRoles: ['hr', 'employee'],
    defaultPermissions: [],
    canView: [
      'Applicants list & interview stage progression',
      'Open career roles (salary bands masked)',
      'Directory work profiles, leave & attendance view',
      'Onboarding KYC completion status badges (no raw docs)',
    ],
    restrictedFrom: [
      'All ₹ compensation, payroll & offer salary overrides',
      'Purging applicants, raw Aadhaar/PAN docs & Face ID reset',
      'Granting portal access, Audit Logs, SSO & IT Admin',
    ],
  },
  accounts: {
    level: 'accounts',
    label: 'Accounts & Payroll',
    shortLabel: 'Accounts',
    rank: 60,
    badgeClass: 'bg-emerald-500/15 text-emerald-500 border-emerald-500/30',
    description: 'Payroll processing, statutory wage registers, leave allowances, accruals, and financial exports.',
    dbRoles: ['accounts', 'employee'],
    defaultPermissions: ['view_compensation', 'export_reports'],
    canView: [
      'Non-executive payroll, job terms & ₹ payout summaries',
      'Leave allowances, accruals, LOP & staff summary exports',
      'Masked PAN verification status & expense reconciliation',
    ],
    restrictedFrom: [
      'Founder/Director unmasked compensation',
      'Hiring pipeline, raw Aadhaar scans & Face ID resets',
      'Granting portal access, SSO, Audit Logs & IT Portal',
    ],
  },
  it_admin: {
    level: 'it_admin',
    label: 'IT Administrator',
    shortLabel: 'IT Admin',
    rank: 50,
    badgeClass: 'bg-indigo-500/15 text-indigo-500 border-indigo-500/30',
    description: 'Manages IT support tickets, employee device/work profiles, and infrastructure health.',
    dbRoles: ['employee'],
    defaultPermissions: [],
    canView: [
      'IT Support Admin Portal (/admin/it) & all staff tickets',
      'System Status health metrics (read-only)',
      'Directory work profiles & own self-service workspace',
    ],
    restrictedFrom: [
      'Payroll, ₹ salaries, HR hiring, applicants & offers',
      'Onboarding KYC Aadhaar/PAN documents & POSH/Complaints',
      'Granting portal access, SSO secrets & Audit Logs',
    ],
  },
  reception: {
    level: 'reception',
    label: 'Reception / Front Desk',
    shortLabel: 'Reception',
    rank: 40,
    badgeClass: 'bg-amber-500/15 text-amber-500 border-amber-500/30',
    description: 'Visitor management, emergency fire roll call, kiosk settings, and live attendance desk.',
    dbRoles: ['reception', 'employee'],
    defaultPermissions: [],
    canView: [
      'Reception desk, visitor check-in & emergency Roll Call',
      'Live attendance, forgotten clock-outs & Kiosk Settings',
      'Public staff directory & office presence status',
    ],
    restrictedFrom: [
      'Payroll, ₹ salaries, hiring, KYC documents & grievances',
      'Access level management, Analytics, SSO & Audit Logs',
    ],
  },
  manager: {
    level: 'manager',
    label: 'Team Manager / Lead',
    shortLabel: 'Manager',
    rank: 35,
    badgeClass: 'bg-blue-500/15 text-blue-500 border-blue-500/30',
    description: 'Approves direct reports leaves & attendance, monitors team hours, and reviews department applicants.',
    dbRoles: ['manager', 'employee'],
    defaultPermissions: [],
    canView: [
      'Direct reports leave & attendance approvals',
      'Direct reports working hours & task progress (no ₹)',
      'Department-scoped applicants & onboarding status badges',
    ],
    restrictedFrom: [
      'All ₹ salaries, payroll payouts & offer salary edits',
      'Raw KYC documents, other departments & portal access control',
      'Audit Logs, SSO, System Status & IT Admin',
    ],
  },
  employee: {
    level: 'employee',
    label: 'Employee',
    shortLabel: 'Employee',
    rank: 20,
    badgeClass: 'bg-slate-500/15 text-slate-400 border-slate-500/30',
    description: 'Standard staff self-service: attendance, own pay & job terms, leaves, tasks, diary, and peer directory.',
    dbRoles: ['employee'],
    defaultPermissions: [],
    canView: [
      'Own attendance, timesheet, pay & job terms, tasks & leaves',
      'Private personal Diary, expenses, IT tickets & wellness',
      'Active colleagues public work profile & org chart',
    ],
    restrictedFrom: [
      'Other staff pay, attendance details, KYC & inactive staff',
      'Hiring, admin tools, access control, SSO & Audit Logs',
    ],
  },
  intern: {
    level: 'intern',
    label: 'Intern / Trainee',
    shortLabel: 'Intern',
    rank: 10,
    badgeClass: 'bg-zinc-500/15 text-zinc-400 border-zinc-500/30',
    description: 'Trainee/intern self-service access to attendance, stipend terms, tasks, leaves, and peer directory.',
    dbRoles: ['employee'],
    defaultPermissions: [],
    canView: [
      'Own attendance, stipend & internship terms, tasks & leaves',
      'Private personal Diary, IT support & wellness hub',
      'Active colleagues public work profile & org chart',
    ],
    restrictedFrom: [
      'Other staff pay, attendance details, KYC & inactive staff',
      'All HR, Admin, Accounts, IT Admin & governance tools',
    ],
  },
}

export const FOUNDER_EMAILS = new Set([
  'contact@zivicnexus.com',
  'founder@team.zivicnexus.com',
  'zivicnexus@gmail.com',
])

export function isFounderEmail(email?: string | null): boolean {
  if (!email) return false
  return FOUNDER_EMAILS.has(email.trim().toLowerCase())
}

export function isValidAccessLevel(val: unknown): val is AccessLevel {
  return typeof val === 'string' && (ACCESS_LEVELS as readonly string[]).includes(val)
}

export function isValidGranularPermission(val: unknown): val is GranularPermission {
  return typeof val === 'string' && (GRANULAR_PERMISSIONS as readonly string[]).includes(val)
}

export function sanitizePermissions(perms: unknown): GranularPermission[] {
  if (!Array.isArray(perms)) return []
  const out = new Set<GranularPermission>()
  for (const p of perms) {
    if (isValidGranularPermission(p)) out.add(p)
  }
  return Array.from(out)
}

/**
 * Strictly maps any of the 11 canonical Access Tiers onto the 7 PostgreSQL
 * CHECK-constraint-allowed values of sb1.user_roles (`user_roles_role_check`).
 * Guarantees Postgres 23514 constraint violation NEVER occurs.
 */
export function mapAccessLevelToDbRoles(level: AccessLevel): DbRole[] {
  return [...ACCESS_TIER_DEFINITIONS[level].dbRoles]
}

export interface StoredAccessMetadata {
  hr_access_level?: string | null
  hr_permissions?: string[] | null
  hr_scoped_departments?: string[] | null
  hr_access_customized?: boolean | null
  hr_updated_by?: string | null
  hr_updated_at?: string | null
}

export interface ResolvedAccess {
  accessLevel: AccessLevel
  dbRoles: DbRole[]
  permissions: GranularPermission[]
  scopedDepartments: string[]
  isCustomized: boolean
  isFounder: boolean
  tier: AccessTierDefinition
}

export function deriveAccessLevelFromDbRoles(roles: string[], email?: string | null): AccessLevel {
  if (isFounderEmail(email)) return 'founder'
  const set = new Set(roles.map(r => String(r).toLowerCase()))
  if (set.has('admin')) return 'admin'
  if (set.has('director')) return 'director'
  if (set.has('hr')) return 'hr_admin'
  if (set.has('accounts')) return 'accounts'
  if (set.has('reception')) return 'reception'
  if (set.has('manager')) return 'manager'
  return 'employee'
}

export function resolveUserAccess(input: {
  email?: string | null
  dbRoles?: string[] | null
  appMetadata?: StoredAccessMetadata | Record<string, unknown> | null
  d1Record?: {
    access_level?: string | null
    permissions?: string[] | null
    scoped_departments?: string[] | null
    is_customized?: boolean | number | null
  } | null
}): ResolvedAccess {
  const email = input.email?.trim().toLowerCase() ?? ''
  const meta = (input.appMetadata ?? {}) as StoredAccessMetadata
  const rawDbRoles = (input.dbRoles ?? []).map(r => String(r).toLowerCase())

  // 1. Founder invariant — canonical founder emails or explicit founder tier
  if (isFounderEmail(email) || meta.hr_access_level === 'founder' || input.d1Record?.access_level === 'founder') {
    const tier = ACCESS_TIER_DEFINITIONS.founder
    return {
      accessLevel: 'founder',
      dbRoles: ['admin', 'employee'],
      permissions: [...GRANULAR_PERMISSIONS],
      scopedDepartments: [],
      isCustomized: true,
      isFounder: true,
      tier,
    }
  }

  // 2. Resolve canonical access level: app_metadata -> D1 mirror -> DB roles fallback
  let level: AccessLevel
  if (isValidAccessLevel(meta.hr_access_level)) {
    level = meta.hr_access_level
  } else if (isValidAccessLevel(input.d1Record?.access_level)) {
    level = input.d1Record!.access_level
  } else {
    level = deriveAccessLevelFromDbRoles(rawDbRoles, email)
  }

  const tier = ACCESS_TIER_DEFINITIONS[level]

  // 3. Combine tier default permissions + explicit overrides (or exact custom list if customized)
  const isCustomized = Boolean(meta.hr_access_customized || input.d1Record?.is_customized)
  let permissions: GranularPermission[]
  if (Array.isArray(meta.hr_permissions)) {
    permissions = sanitizePermissions(meta.hr_permissions)
  } else if (Array.isArray(input.d1Record?.permissions)) {
    permissions = sanitizePermissions(input.d1Record!.permissions)
  } else {
    permissions = [...tier.defaultPermissions]
  }

  const scopedDepartments = Array.isArray(meta.hr_scoped_departments)
    ? meta.hr_scoped_departments.filter((d): d is string => typeof d === 'string' && d.length > 0)
    : Array.isArray(input.d1Record?.scoped_departments)
      ? input.d1Record!.scoped_departments.filter((d): d is string => typeof d === 'string' && d.length > 0)
      : []

  const dbRoles = mapAccessLevelToDbRoles(level)

  return {
    accessLevel: level,
    dbRoles,
    permissions,
    scopedDepartments,
    isCustomized,
    isFounder: false,
    tier,
  }
}

export function hasPermission(
  access: Pick<ResolvedAccess, 'accessLevel' | 'permissions'>,
  perm: GranularPermission
): boolean {
  if (access.accessLevel === 'founder') return true
  return access.permissions.includes(perm)
}

export function isExecutiveTier(level: AccessLevel): boolean {
  return level === 'founder' || level === 'director'
}

export function isPrivilegedDirectoryViewer(level: AccessLevel): boolean {
  return ['founder', 'admin', 'director', 'hr_admin'].includes(level)
}

/**
 * Enforces strict separation of duties & Founder immutability when granting access levels.
 */
export function canGrantAccessLevel(params: {
  actorLevel: AccessLevel
  targetCurrentLevel: AccessLevel
  desiredLevel: AccessLevel
  isSelf: boolean
  targetEmail?: string | null
}): { allowed: boolean; reason?: string } {
  const { actorLevel, targetCurrentLevel, desiredLevel, isSelf, targetEmail } = params

  // 1. Founder immutability — canonical founder emails can NEVER be demoted;
  //    non-founders can NEVER modify any Founder account.
  if (isFounderEmail(targetEmail)) {
    if (desiredLevel !== 'founder') {
      return { allowed: false, reason: 'Founder access level is immutable and cannot be demoted.' }
    }
    if (actorLevel !== 'founder') {
      return { allowed: false, reason: 'Only the Founder can manage Founder account metadata.' }
    }
  } else if (targetCurrentLevel === 'founder' && actorLevel !== 'founder') {
    return { allowed: false, reason: 'Only the Founder can modify Founder accounts.' }
  }

  // 2. No self-escalation / self-modification of access level
  if (isSelf && desiredLevel !== targetCurrentLevel) {
    return { allowed: false, reason: 'You cannot modify your own portal access level.' }
  }

  // 3. Tier ceiling by actor
  if (actorLevel === 'founder') {
    return { allowed: true }
  }

  if (actorLevel === 'admin' || actorLevel === 'director') {
    if (['founder', 'admin', 'director'].includes(targetCurrentLevel)) {
      return { allowed: false, reason: 'You cannot modify Founder, Admin, or Director accounts.' }
    }
    if (['founder', 'admin', 'director'].includes(desiredLevel)) {
      return { allowed: false, reason: 'Only the Founder can grant Founder, Admin, or Director tiers.' }
    }
    return { allowed: true }
  }

  if (actorLevel === 'hr_admin') {
    if (!['employee', 'intern'].includes(targetCurrentLevel)) {
      return { allowed: false, reason: 'HR Admin can only adjust access for Employee or Intern accounts.' }
    }
    if (!['employee', 'intern'].includes(desiredLevel)) {
      return { allowed: false, reason: 'HR Admin can only assign Employee or Intern access levels.' }
    }
    return { allowed: true }
  }

  return { allowed: false, reason: 'Your access level does not permit changing staff portal permissions.' }
}

/**
 * Returns the list of AccessLevels that `actorLevel` is permitted to assign to `targetCurrentLevel`.
 */
export function getGrantableTiers(params: {
  actorLevel: AccessLevel
  targetCurrentLevel: AccessLevel
  isSelf: boolean
  targetEmail?: string | null
}): AccessLevel[] {
  return ACCESS_LEVELS.filter(
    desiredLevel =>
      canGrantAccessLevel({
        actorLevel: params.actorLevel,
        targetCurrentLevel: params.targetCurrentLevel,
        desiredLevel,
        isSelf: params.isSelf,
        targetEmail: params.targetEmail,
      }).allowed
  )
}

export const FOUNDER_ONLY_PERMISSIONS: ReadonlySet<GranularPermission> = new Set([
  'override_offer_salary',
  'posh_icc',
])

/**
 * Returns the subset of GranularPermissions an actor is legally permitted to grant.
 * Separation-of-duties invariant:
 * - Founder can grant all 7 permissions.
 * - Admin / Director can only grant permissions they themselves hold, excluding Founder-only perms.
 * - HR Admin can only provision baseline Employee/Intern accounts (no elevated granular perms).
 */
export function getGrantablePermissions(
  actor: Pick<ResolvedAccess, 'accessLevel' | 'permissions'>
): GranularPermission[] {
  if (actor.accessLevel === 'founder') {
    return [...GRANULAR_PERMISSIONS]
  }
  if (actor.accessLevel === 'admin' || actor.accessLevel === 'director') {
    return GRANULAR_PERMISSIONS.filter(
      p => !FOUNDER_ONLY_PERMISSIONS.has(p) && actor.permissions.includes(p)
    )
  }
  return []
}

export function validateGrantedPermissions(params: {
  actor: Pick<ResolvedAccess, 'accessLevel' | 'permissions'>
  requested: GranularPermission[]
}): { allowed: boolean; disallowed: GranularPermission[]; reason?: string } {
  const grantable = new Set(getGrantablePermissions(params.actor))
  const disallowed = params.requested.filter(p => !grantable.has(p))
  if (disallowed.length === 0) return { allowed: true, disallowed: [] }
  if (disallowed.some(p => FOUNDER_ONLY_PERMISSIONS.has(p))) {
    return {
      allowed: false,
      disallowed,
      reason: 'Only the Founder can grant Offer Salary Override or POSH ICC permissions.',
    }
  }
  return {
    allowed: false,
    disallowed,
    reason: `Your access tier does not permit granting: ${disallowed.join(', ')}.`,
  }
}

export function canToggleTargetActive(params: {
  actorLevel: AccessLevel
  targetCurrentLevel: AccessLevel
  isSelf: boolean
  targetEmail?: string | null
}): { allowed: boolean; reason?: string } {
  if (params.isSelf) {
    return { allowed: false, reason: 'You cannot deactivate your own account.' }
  }
  if (params.targetCurrentLevel === 'founder' || isFounderEmail(params.targetEmail)) {
    return { allowed: false, reason: 'The Founder account cannot be deactivated.' }
  }
  if (params.actorLevel === 'founder') return { allowed: true }
  if (params.actorLevel === 'admin' || params.actorLevel === 'director') {
    if (['admin', 'director'].includes(params.targetCurrentLevel)) {
      return { allowed: false, reason: 'Only the Founder can deactivate Admin or Director accounts.' }
    }
    return { allowed: true }
  }
  if (params.actorLevel === 'hr_admin') {
    if (['employee', 'intern', 'hr_executive', 'reception', 'manager'].includes(params.targetCurrentLevel)) {
      return { allowed: true }
    }
    return { allowed: false, reason: 'HR Admin cannot deactivate leadership or privileged admin accounts.' }
  }
  return { allowed: false, reason: 'Not authorized to change account activation status.' }
}

/**
 * Server-side compensation visibility check.
 * Enforces: Founder/Director salaries hidden/masked from non-Founder; Managers & HR Exec never see ₹;
 * HR Admin sees ₹ only with `view_compensation`.
 */
export function canViewTargetCompensation(params: {
  actor: Pick<ResolvedAccess, 'accessLevel' | 'permissions'>
  targetLevel: AccessLevel
  isSelf: boolean
}): boolean {
  const { actor, targetLevel, isSelf } = params
  if (isSelf) return true
  if (actor.accessLevel === 'founder') return true

  // Founder & Director salaries are strictly restricted to Founder (and self)
  if (targetLevel === 'founder' || targetLevel === 'director') {
    return false
  }

  if (['admin', 'director', 'accounts'].includes(actor.accessLevel)) {
    return true
  }

  if (actor.accessLevel === 'hr_admin') {
    return hasPermission(actor, 'view_compensation')
  }

  return false
}

export function canViewTargetKyc(params: {
  actor: Pick<ResolvedAccess, 'accessLevel' | 'permissions'>
  targetLevel: AccessLevel
  isSelf: boolean
}): 'full' | 'status_only' | 'none' {
  const { actor, targetLevel, isSelf } = params
  if (isSelf) return 'full'
  if (actor.accessLevel === 'founder') return 'full'

  // Non-founders cannot view raw Founder KYC
  if (targetLevel === 'founder') return 'none'

  if (['admin', 'director'].includes(actor.accessLevel)) return 'full'
  if (actor.accessLevel === 'hr_admin') {
    return targetLevel === 'director' ? 'status_only' : 'full'
  }
  if (hasPermission(actor, 'verify_kyc') && !isExecutiveTier(targetLevel)) {
    return 'full'
  }
  if (['hr_executive', 'accounts', 'manager'].includes(actor.accessLevel)) {
    return 'status_only'
  }
  return 'none'
}

export function canVerifyAndPurgeKyc(params: {
  actor: Pick<ResolvedAccess, 'accessLevel' | 'permissions'>
  targetLevel: AccessLevel
}): boolean {
  if (params.actor.accessLevel === 'founder') return true
  if (params.targetLevel === 'founder') return false
  if (['admin', 'director', 'hr_admin'].includes(params.actor.accessLevel)) {
    return params.targetLevel !== 'director' || params.actor.accessLevel === 'admin'
  }
  return hasPermission(params.actor, 'verify_kyc') && !isExecutiveTier(params.targetLevel)
}

export function canResetTargetFaceId(params: {
  actor: Pick<ResolvedAccess, 'accessLevel' | 'permissions'>
  targetLevel: AccessLevel
}): boolean {
  if (params.actor.accessLevel === 'founder') return true
  if (params.targetLevel === 'founder') return false
  if (['admin', 'director'].includes(params.actor.accessLevel)) return true
  if (params.actor.accessLevel === 'hr_admin' && !isExecutiveTier(params.targetLevel)) return true
  return false
}

// ── Module-level capability checks ───────────────────────────

export function canViewApplicants(level: AccessLevel): boolean {
  return ['founder', 'admin', 'director', 'hr_admin', 'hr_executive', 'manager'].includes(level)
}

export function canUpdateApplicantStage(level: AccessLevel): boolean {
  return ['founder', 'admin', 'director', 'hr_admin', 'hr_executive'].includes(level)
}

export function canPurgeApplicants(level: AccessLevel): boolean {
  return ['founder', 'admin', 'director', 'hr_admin'].includes(level)
}

export function canReadCareerRoles(level: AccessLevel): boolean {
  return ['founder', 'admin', 'director', 'hr_admin', 'hr_executive'].includes(level)
}

export function canManageCareerRoles(access: Pick<ResolvedAccess, 'accessLevel' | 'permissions'>): boolean {
  if (['founder', 'admin', 'director'].includes(access.accessLevel)) return true
  return hasPermission(access, 'manage_career_roles')
}

export function canSendOffers(access: Pick<ResolvedAccess, 'accessLevel' | 'permissions'>): boolean {
  if (['founder', 'admin', 'director', 'hr_admin'].includes(access.accessLevel)) return true
  if (access.accessLevel === 'hr_executive' && hasPermission(access, 'send_offers')) return true
  return hasPermission(access, 'send_offers')
}

export function canOverrideOfferSalary(access: Pick<ResolvedAccess, 'accessLevel' | 'permissions'>): boolean {
  if (access.accessLevel === 'founder') return true
  return hasPermission(access, 'override_offer_salary')
}

export function canManageJobAssignments(level: AccessLevel): boolean {
  return ['founder', 'admin', 'director', 'hr_admin', 'accounts'].includes(level)
}

export function canWriteJobAssignments(level: AccessLevel): boolean {
  return ['founder', 'admin', 'director', 'hr_admin'].includes(level)
}

export function canDeleteJobAssignments(level: AccessLevel): boolean {
  return ['founder', 'admin', 'director'].includes(level)
}

export function canManageOrg(level: AccessLevel): boolean {
  return ['founder', 'admin', 'director', 'hr_admin'].includes(level)
}

export function canInspectRestrictedTabs(level: AccessLevel): boolean {
  return ['founder', 'admin', 'director', 'hr_admin'].includes(level)
}

export function canBypassClockInVerification(level: AccessLevel): boolean {
  return ['founder', 'admin', 'director', 'hr_admin'].includes(level)
}

export const REQUIRED_ONBOARDING_CERTIFICATES: ReadonlyArray<{ key: string; label: string }> = [
  { key: 'tenth', label: '10th Certificate / Marksheet' },
  { key: 'twelfth', label: '12th Certificate / Marksheet' },
  { key: 'graduation', label: 'Graduation / Final Year Certificate' },
  { key: 'aadhaar', label: 'Aadhaar Card (Proof of ID)' },
  { key: 'pan', label: 'PAN Card' },
  { key: 'character', label: 'Character Certificate' },
]

export function getMissingOnboardingCertificates(
  documents: Record<string, any> | null | undefined,
  accessLevel: AccessLevel
): string[] {
  // Only Founder / Super Admin is exempt from mandatory certificate uploads
  if (accessLevel === 'founder') return []
  const docs = documents && typeof documents === 'object' ? documents : {}
  const missing: string[] = []
  for (const slot of REQUIRED_ONBOARDING_CERTIFICATES) {
    const entry = docs[slot.key]
    const hasDoc = Boolean(
      entry &&
        typeof entry === 'object' &&
        (entry.url || entry.verified || entry.purged_at)
    )
    if (!hasDoc) missing.push(slot.label)
  }
  return missing
}

export function canManageLeaveAllowances(level: AccessLevel): boolean {
  return ['founder', 'admin', 'director', 'accounts', 'hr_admin'].includes(level)
}

export function canViewLeaveRecords(level: AccessLevel): boolean {
  return ['founder', 'admin', 'director', 'hr_admin', 'hr_executive', 'accounts'].includes(level)
}

export function canViewStaffSummary(level: AccessLevel): boolean {
  return ['founder', 'admin', 'director', 'accounts', 'hr_admin'].includes(level)
}

export function canEditAttendance(level: AccessLevel): boolean {
  return ['founder', 'admin', 'director', 'hr_admin', 'reception'].includes(level)
}

export function canLogSickLeaveOnBehalf(level: AccessLevel): boolean {
  return ['founder', 'admin', 'director', 'hr_admin', 'reception'].includes(level)
}

export function canResendLeaveNotifications(level: AccessLevel): boolean {
  return ['founder', 'admin', 'director', 'hr_admin'].includes(level)
}

/**
 * Enforces leave approval/rejection authorization with strict anti-self-approval (actor !== target).
 * Designated approvers may review requests assigned to them; HR Admin / Director / Admin / Founder
 * may review any other staff member's request.
 */
export function canReviewLeaveRequest(params: {
  actorLevel: AccessLevel
  actorId: string
  targetUserId: string
  designatedApproverId?: string | null
  isAssignedApprover?: boolean
}): { allowed: boolean; reason?: string } {
  const { actorLevel, actorId, targetUserId, designatedApproverId, isAssignedApprover } = params
  if (!actorId || !targetUserId) {
    return { allowed: false, reason: 'Invalid actor or target user.' }
  }
  if (actorId === targetUserId) {
    return { allowed: false, reason: 'You cannot approve or reject your own leave request.' }
  }
  if ((designatedApproverId && designatedApproverId === actorId) || isAssignedApprover) {
    return { allowed: true }
  }
  if (['founder', 'admin', 'director', 'hr_admin'].includes(actorLevel)) {
    return { allowed: true }
  }
  return { allowed: false, reason: 'Not authorised to review this leave request.' }
}

/**
 * Enforces attendance correction approval/rejection authorization with strict anti-self-approval (actor !== target).
 */
export function canReviewAttendanceCorrection(params: {
  actorLevel: AccessLevel
  actorId: string
  targetUserId: string
}): { allowed: boolean; reason?: string } {
  const { actorLevel, actorId, targetUserId } = params
  if (!actorId || !targetUserId) {
    return { allowed: false, reason: 'Invalid actor or target user.' }
  }
  if (actorId === targetUserId) {
    return { allowed: false, reason: 'You cannot approve or reject your own attendance correction.' }
  }
  if (canEditAttendance(actorLevel)) {
    return { allowed: true }
  }
  return { allowed: false, reason: 'Not authorised to review attendance corrections.' }
}

export function canManageItTickets(level: AccessLevel): boolean {
  return ['founder', 'admin', 'it_admin'].includes(level)
}

export function canViewSystemStatus(level: AccessLevel): boolean {
  return ['founder', 'admin', 'director', 'it_admin'].includes(level)
}

export function canViewAuditLogs(level: AccessLevel): boolean {
  return level === 'founder'
}

export function canManageSso(level: AccessLevel): boolean {
  return level === 'founder'
}

export function canViewAnalytics(level: AccessLevel): boolean {
  return ['founder', 'admin', 'director', 'hr_admin'].includes(level)
}

/**
 * Resolves initial access tier when a brand-new user signs in via Lark SSO for the FIRST time.
 * CRITICAL: HR titles map to `hr_admin` / `hr_executive` (DB role `hr`), NEVER `admin`!
 * Never called to overwrite users whose `hr_access_customized` is already true.
 */
export function resolveInitialAccessFromLark(email: string, jobTitle?: string | null): AccessLevel {
  const e = email.trim().toLowerCase()
  const title = (jobTitle || '').trim().toLowerCase()

  // SECURITY: Only canonical Founder emails auto-receive Founder tier; NEVER grant Founder from free-text job titles.
  if (isFounderEmail(e)) {
    return 'founder'
  }
  // SECURITY: Match interns/trainees BEFORE leadership/HR/manager keywords so roles like
  // "HRBP & Talent Operations Intern" or "Founder's Office Intern" always receive 'intern'.
  if (/\b(intern|trainee|apprentice)\b/.test(title)) {
    return 'intern'
  }
  if (/\b(director|cto|coo|cfo|vp|vice president)\b/.test(title)) {
    return 'director'
  }
  if (
    e === 'hr@team.zivicnexus.com' ||
    /\b(hr head|head of hr|hr manager|hr admin|hrbp|human resources manager|people lead)\b/.test(title)
  ) {
    return 'hr_admin'
  }
  if (/\b(hr|human resources|recruiter|talent acquisition|people ops)\b/.test(title)) {
    return 'hr_executive'
  }
  if (/\b(accountant|accounts|finance|payroll|bookkeeper)\b/.test(title)) {
    return 'accounts'
  }
  if (/\b(it admin|system admin|sysadmin|it support|devops)\b/.test(title)) {
    return 'it_admin'
  }
  if (/\b(reception|receptionist|front desk|office manager)\b/.test(title)) {
    return 'reception'
  }
  if (/\b(manager|lead|head|supervisor|team lead)\b/.test(title)) {
    return 'manager'
  }
  return 'employee'
}

/**
 * Creating/sending official @team.zivicnexus.com credentials is a privileged
 * onboarding action: Founder, Admin, Director and HR Admin only.
 */
export function canManageOfficialAccounts(level: AccessLevel): boolean {
  return level === 'founder' || level === 'admin' || level === 'director' || level === 'hr_admin'
}

/**
 * Attendance self-regularization policy:
 * - Founder is always allowed to self-regularize.
 * - L1 and L2 managers (hierarchyLevel === 1 or 2) are NEVER allowed to self-regularize;
 *   their requests must be reviewed by their direct reporting manager / HR.
 * - Portal leadership & HRBP (`admin`, `director`, `hr_admin`) can self-regularize
 *   unless explicitly placed at L1 or L2.
 * - Departmental managers (`manager`) can only self-regularize at L3 or above (`hierarchyLevel >= 3`).
 */
export function canSelfRegularizeAttendance(params: {
  accessLevel: AccessLevel
  hierarchyLevel?: number | null
}): boolean {
  const { accessLevel, hierarchyLevel } = params
  if (accessLevel === 'founder') return true
  if (hierarchyLevel === 1 || hierarchyLevel === 2) return false
  if (accessLevel === 'admin' || accessLevel === 'director' || accessLevel === 'hr_admin') {
    return true
  }
  if (accessLevel === 'manager' && typeof hierarchyLevel === 'number' && hierarchyLevel >= 3) {
    return true
  }
  return false
}
