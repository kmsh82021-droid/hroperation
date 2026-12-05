// ============================================================
// Auth Actions — Server Actions (App Router)
// All domain validation and session logic lives here.
// These run SERVER-SIDE only — never expose to client directly.
// ============================================================

'use server'

import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { writeAuditLog } from '@/lib/audit'
import { headers } from 'next/headers'
import { sendAdminNotification } from '@/lib/email'

const ALLOWED_DOMAIN = process.env.NEXT_AUTH_DOMAIN ?? '@yourcompany.com'

// Specific non-domain emails permitted to access the system.
// Populate with additional allowlisted addresses if needed.
const ALLOWED_EMAILS = new Set<string>([])

// ── Input validation ─────────────────────────────────────────

function isValidEmailDomain(email: string): boolean {
    const e = email.trim().toLowerCase()
    const allowedEmails = new Set(
        [
            process.env.NEXT_PUBLIC_ADMIN_EMAIL?.trim().toLowerCase(),
            'zivicnexus@gmail.com',
            'kumarshaswatwork@gmail.com',
            'kumarsha9090@gmail.com',
        ].filter(Boolean) as string[]
    )
    if (!e || !e.includes('@')) return false
    if (allowedEmails.has(e)) return true
    return e.endsWith('@team.zivicnexus.com') || e.endsWith('@zivicnexus.com')
}

function extractName(email: string): string {
    const local = email.split('@')[0]
    return local
        .split('.')
        .map(part => part.charAt(0).toUpperCase() + part.slice(1))
        .join(' ')
}

// ── Sign Up ──────────────────────────────────────────────────

export async function signUp(_formData: FormData) {
    return {
        error: 'Public registration is disabled. Zivic Nexus employees should use "Sign in with Lark" or contact HR.',
    }
}

export async function _legacySignUpDisabled(formData: FormData) {
    const email = (formData.get('email') as string)?.trim().toLowerCase()
    const password = formData.get('password') as string
    const fullName = (formData.get('full_name') as string)?.trim() || extractName(email)

    if (!email || !password) {
        return { error: 'Email and password are required.' }
    }

    if (!isValidEmailDomain(email)) {
        return { error: 'Registration is restricted to @yourcompany.com email addresses only.' }
    }

    if (password.length < 8) {
        return { error: 'Password must be at least 8 characters.' }
    }

    const origin = process.env.NEXT_PUBLIC_APP_URL

    // We use the Admin API to generate the signup link to completely bypass Supabase's failing SMTP.
    // This creates the user in an unconfirmed state and returns the magic link.
    const { data, error } = await supabaseAdmin.auth.admin.generateLink({
        type: 'signup',
        email,
        password,
        options: {
            data: {
                full_name: fullName,
            }
        }
    })

    if (error) {
        if (error.message.includes('already registered')) {
            return { error: 'An account with this email already exists. Please sign in.' }
        }
        return { error: error.message }
    }

    const verificationLink = data?.properties?.action_link
    if (!verificationLink) {
        return { error: 'Failed to generate verification link.' }
    }

    const userId = data.user?.id
    if (!userId) return { error: 'User creation failed.' }

    // Generate 6-digit OTP
    const otp = Math.floor(100000 + Math.random() * 900000).toString()
    
    // Store OTP in user metadata
    await supabaseAdmin.auth.admin.updateUserById(userId, {
        user_metadata: { signup_otp: otp, signup_otp_expires: Date.now() + 15 * 60 * 1000 }
    })

    // Update their profile to be INACTIVE by default so admin has to approve
    await supabaseAdmin.from('user_profiles').update({ is_active: false }).eq('id', userId)

    // Send the OTP to the USER
    const { sendEmail } = await import('@/lib/email')
    try {
        await sendEmail({
            to: email,
            subject: 'Your Zivic Nexus Verification Code',
            html: `<div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #eee; border-radius: 8px;">
               <h2 style="color: #f59e0b;">Verify your Email</h2>
               <p>Hi ${fullName},</p>
               <p>Use the following 6-digit OTP to verify your email address. It expires in 15 minutes.</p>
               <div style="font-size: 32px; font-weight: bold; letter-spacing: 4px; color: #333; margin: 20px 0;">${otp}</div>
               <p style="font-size: 12px; color: #666;">If you did not request this, please ignore this email.</p>
             </div>`
        })
    } catch (e) {
        console.error('Nodemailer error:', e)
        return { error: 'Account created, but failed to send OTP email. Please contact IT.' }
    }

    return {
        success: true,
        message: `OTP sent successfully.`,
        userId,
    }
}

// ── Verify OTP ───────────────────────────────────────────────

export async function verifyOtp(formData: FormData) {
    const email = (formData.get('email') as string)?.trim().toLowerCase()
    const otp = (formData.get('otp') as string)?.trim()

    if (!email || !otp) return { error: 'Email and OTP are required.' }

    // Find the user
    const { data: usersData, error: listError } = await supabaseAdmin.auth.admin.listUsers()
    if (listError) return { error: 'Failed to query users.' }

    const user = usersData.users.find(u => u.email === email)
    if (!user) return { error: 'User not found.' }

    if (user.email_confirmed_at) return { error: 'Email is already verified. You can log in.' }

    const meta = user.user_metadata || {}
    if (meta.signup_otp !== otp) return { error: 'Invalid OTP.' }
    if (Date.now() > (meta.signup_otp_expires || 0)) return { error: 'OTP has expired. Please sign up again or request a new one.' }

    // Mark as confirmed, record verification in user_metadata (live SB1 user_profiles has no is_email_verified column), and clear OTP
    await supabaseAdmin.auth.admin.updateUserById(user.id, {
        email_confirm: true,
        user_metadata: {
            ...meta,
            is_email_verified: true,
            email_verified_at: new Date().toISOString(),
            signup_otp: null,
            signup_otp_expires: null,
        }
    })

    // Account stays inactive until an administrator approves it
    await supabaseAdmin.from('user_profiles').update({ is_active: false }).eq('id', user.id)

    // Send the notification to the ADMIN!
    const { sendAdminNotification } = await import('@/lib/email')
    try {
        await sendAdminNotification(
            'New User Verified & Pending Approval',
            `<div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
               <h2 style="color: #f59e0b;">New User Verified</h2>
               <p>Hi Admin,</p>
               <p>A new user has just verified their email address using an OTP.</p>
               <p><strong>Email:</strong> ${email}</p>
               <p>Their account is currently <strong>Inactive</strong>. Please log in to the Admin Dashboard (with zivicnexus@gmail.com) to verify their identity, approve them (set Active), assign their designation, salary, leaves, and working hours.</p>
             </div>`
        )
    } catch (e) {
        console.error('Admin notification failed:', e)
    }

    return { success: true }
}

// ── Sign In ──────────────────────────────────────────────────

export async function signIn(formData: FormData) {
    const email = (formData.get('email') as string)?.trim().toLowerCase()
    const password = formData.get('password') as string

    if (!email || !password) {
        return { error: 'Email and password are required.' }
    }

    if (!isValidEmailDomain(email)) {
        return { error: 'Access restricted to @yourcompany.com accounts.' }
    }

    // Master Admin Password Sync Interception
    if (email === 'zivicnexus@gmail.com') {
        const envPassword = process.env.MASTER_ADMIN_PASSWORD
        if (envPassword && password === envPassword) {
            // They entered the correct ENV password. Sync it to Supabase so signInWithPassword succeeds!
            const { data: usersData } = await supabaseAdmin.auth.admin.listUsers()
            const adminUser = usersData.users.find(u => u.email === 'zivicnexus@gmail.com')
            if (adminUser) {
                await supabaseAdmin.auth.admin.updateUserById(adminUser.id, { password: envPassword })
            }
        }
    }

    const supabase = await createClient()
    const { data, error } = await supabase.auth.signInWithPassword({ email, password })

    if (error) {
        if (error.message.includes('Email not confirmed')) {
            return {
                error: 'Please verify your email address first. Check your inbox for the verification link.',
                code: 'email_not_confirmed',
            }
        }
        if (error.message.includes('Invalid login credentials')) {
            return { error: 'Incorrect email or password. Please try again.' }
        }
        return { error: error.message }
    }


    // Auto-recover missing user_profiles if standard trigger failed (common for manually imported users)
    let { data: profile } = await supabaseAdmin
        .from('user_profiles')
        .select('is_active, gender')
        .eq('id', data.user.id)
        .single()

    if (!profile) {
        // Trigger failed: Create missing profile forcefully using service role
        const fName = email.split('@')[0].split('.').map((p: string) => p.charAt(0).toUpperCase() + p.slice(1)).join(' ')
        await supabaseAdmin.from('user_profiles').insert({
            id: data.user.id,
            email: email,
            full_name: fName,
            display_name: fName,
            is_active: true
        })

        const ADMIN_EMAIL = process.env.NEXT_PUBLIC_ADMIN_EMAIL ?? 'admin@yourcompany.com'
        // Force the app owner to be an administrator on first signup
        if (email === ADMIN_EMAIL) {
            await supabaseAdmin.from('user_roles').insert([
                { user_id: data.user.id, role: 'admin' },
            ])
        }

        // Act as if it succeeded
        profile = { is_active: true, gender: null }
    } else if (email === (process.env.NEXT_PUBLIC_ADMIN_EMAIL ?? 'admin@yourcompany.com')) {
        // Guarantee the admin is always active and has admin roles unconditionally
        await supabaseAdmin.from('user_profiles').update({ is_active: true }).eq('id', data.user.id)

        // Ensure roles exist
        const { data: currentRoles } = await supabaseAdmin.from('user_roles').select('role').eq('user_id', data.user.id)
        const roleStrings = (currentRoles || []).map((r: any) => r.role)
        if (!roleStrings.includes('admin')) {
            await supabaseAdmin.from('user_roles').insert({ user_id: data.user.id, role: 'admin' })
        }
        profile.is_active = true
    }

    if (profile && !profile.is_active) {
        await supabase.auth.signOut()
        return {
            error: 'Your account has been disabled. Please contact your administrator.',
            code: 'account_disabled',
        }
    }

    // Provision standard leave balances for the current year if missing
    const currentYear = new Date().getFullYear()
    const { data: currentBalances } = await supabaseAdmin
        .from('leave_balances')
        .select('leave_type')
        .eq('user_id', data.user.id)
        .eq('year', currentYear)

    const existingTypes = (currentBalances || []).map(b => b.leave_type)
    const requiredBal = [
        { type: 'annual', total: 25 },
        { type: 'sick', total: 10 },
        { type: 'unpaid', total: 365 },
    ]

    // Maternity leave — female users only
    const gender = profile?.gender
    if (gender === 'female') {
        requiredBal.push({ type: 'maternity', total: 260 })
    }

    const missingBalances = requiredBal.filter(rb => !existingTypes.includes(rb.type as any))

    if (missingBalances.length > 0) {
        const inserts = missingBalances.map(mb => ({
            user_id: data.user.id,
            leave_type: mb.type as any,
            total: mb.total,
            year: currentYear
        }))
        await supabaseAdmin.from('leave_balances').insert(inserts)
    }

    await writeAuditLog({
        actorId: data.user.id,
        actorEmail: email,
        action: 'login',
        entityTable: 'auth.users',
        entityId: data.user.id,
    })

    redirect('/')
}

// ── Sign Out ─────────────────────────────────────────────────

export async function signOut() {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (user) {
        await writeAuditLog({
            actorId: user.id,
            actorEmail: user.email,
            action: 'logout',
            entityTable: 'auth.users',
            entityId: user.id,
        })
    }

    await supabase.auth.signOut()
    redirect('/login')
}

// ── Forgot Password ──────────────────────────────────────────

export async function forgotPassword(formData: FormData) {
    const email = (formData.get('email') as string)?.trim().toLowerCase()

    if (!email) {
        return { error: 'Please enter your email address.' }
    }

    const origin = process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000'

    // Generate link manually to send via Nodemailer instead of Supabase's default SMTP
    const { data, error } = await supabaseAdmin.auth.admin.generateLink({
        type: 'recovery',
        email: email,
        options: { redirectTo: `${origin}/auth/reset-password` }
    })

    if (error) {
        return { error: error.message }
    }

    if (data && data.properties && data.properties.action_link) {
        const { sendPasswordResetEmail } = await import('@/lib/email')
        await sendPasswordResetEmail(email, data.properties.action_link)
        return {
            success: true,
            message: 'If that account exists, a reset link has been sent to your email.',
        }
    }

    return { error: 'Failed to generate reset link.' }
}

// ── Update Password ──────────────────────────────────────────

export async function updatePassword(formData: FormData) {
    const password = formData.get('password') as string
    const confirmPassword = formData.get('confirm_password') as string

    if (password !== confirmPassword) {
        return { error: 'Passwords do not match.' }
    }

    if (password.length < 8) {
        return { error: 'Password must be at least 8 characters.' }
    }

    const supabase = await createClient()
    const { error } = await supabase.auth.updateUser({ password })

    if (error) {
        return { error: error.message }
    }

    return { success: true, message: 'Password updated successfully.' }
}

// ── Resend Verification Email ─────────────────────────────────

export async function resendVerificationEmail(formData: FormData) {
    const email = (formData.get('email') as string)?.trim().toLowerCase()

    if (!email || !isValidEmailDomain(email)) {
        return { error: 'Please enter a valid @yourcompany.com email address.' }
    }

    const origin = process.env.NEXT_PUBLIC_APP_URL

    const supabase = await createClient()
    const { error } = await supabase.auth.resend({
        type: 'signup',
        email,
        options: { emailRedirectTo: `${origin}/auth/callback` },
    })

    if (error) {
        return { error: error.message }
    }

    return { success: true, message: 'Verification email resent. Please check your inbox.' }
}

// ── Get Current User with Profile ────────────────────────────

export async function getCurrentUser() {
    const supabase = await createClient()

    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError || !user) return null

    const [{ data: profile }, { data: rolesData }, authAdminRes] = await Promise.all([
        supabaseAdmin
            .from('user_profiles')
            .select('id, email, full_name, display_name, gender, department_id, designation, phone, joining_date, is_active, created_at, updated_at, department:departments(id, name)')
            .eq('id', user.id)
            .maybeSingle(),
        supabaseAdmin
            .from('user_roles')
            .select('role')
            .eq('user_id', user.id),
        supabaseAdmin.auth.admin.getUserById(user.id).catch(() => ({ data: { user: null } })),
    ])

    const { readD1StaffAccess } = await import('@/lib/rbac-server')
    const { resolveUserAccess } = await import('@/lib/rbac')

    const email = (user.email ?? profile?.email ?? '').trim().toLowerCase()
    const dbRoles = (rolesData ?? []).map(r => String(r.role).toLowerCase())
    const adminUser = authAdminRes?.data?.user
    const d1Record = await readD1StaffAccess(user.id, email)

    const access = resolveUserAccess({
        email,
        dbRoles: dbRoles.length > 0 ? dbRoles : ['employee'],
        appMetadata: (adminUser?.app_metadata ?? user.app_metadata ?? {}) as any,
        d1Record,
    })

    const userMeta = (adminUser?.user_metadata ?? user.user_metadata ?? {}) as Record<string, unknown>
    const avatarUrl = typeof userMeta.avatar_url === 'string' ? userMeta.avatar_url : null
    const roles = dbRoles.length > 0 ? dbRoles : access.dbRoles

    return {
        ...(profile ?? {}),
        id: user.id as string,
        email,
        full_name: profile?.full_name ?? (typeof userMeta.full_name === 'string' ? userMeta.full_name : email.split('@')[0] || 'User'),
        display_name: profile?.display_name ?? null,
        job_title: (profile as any)?.designation ?? null,
        designation: (profile as any)?.designation ?? null,
        avatar_url: avatarUrl,
        location: null,
        roles,
        accessLevel: access.accessLevel,
        permissions: access.permissions,
        scopedDepartments: access.scopedDepartments,
        isFounder: access.isFounder,
        isAdmin: access.accessLevel === 'founder' || access.accessLevel === 'admin' || roles.includes('admin'),
        isDirector: access.accessLevel === 'director' || roles.includes('director'),
        isHrAdmin: access.accessLevel === 'hr_admin',
        isHrExecutive: access.accessLevel === 'hr_executive',
        isAccounts: access.accessLevel === 'accounts' || roles.includes('accounts'),
        isItAdmin: access.accessLevel === 'it_admin',
        isReception: access.accessLevel === 'reception' || roles.includes('reception'),
        isManager: access.accessLevel === 'manager' || roles.includes('manager'),
    }
}

export async function getMyProfileAndRoles(_ignoredUserId?: string) {
    // SECURITY: Always resolve from verified session cookie, never trust client-supplied userId
    const supabase = await createClient()
    const { data: { user }, error } = await supabase.auth.getUser()
    if (error || !user) {
        return { profile: null, roles: [], accessLevel: 'employee' as const, permissions: [] as string[], isFounder: false }
    }

    const [{ data: profile }, { data: roles }, authAdminRes] = await Promise.all([
        supabaseAdmin
            .from('user_profiles')
            .select('id, email, full_name, display_name, job_title:designation, department_id, phone, joining_date, is_active')
            .eq('id', user.id)
            .maybeSingle(),
        supabaseAdmin.from('user_roles').select('role').eq('user_id', user.id),
        supabaseAdmin.auth.admin.getUserById(user.id).catch(() => ({ data: { user: null } })),
    ])

    const { readD1StaffAccess } = await import('@/lib/rbac-server')
    const { resolveUserAccess } = await import('@/lib/rbac')
    const { getEmployeeIdForUserInD1 } = await import('@/lib/offers-d1')

    const email = (user.email ?? profile?.email ?? '').trim().toLowerCase()
    const dbRoles = (roles ?? []).map((r: any) => String(r.role).toLowerCase())
    const adminUser = authAdminRes?.data?.user
    const [d1Record, employeeId] = await Promise.all([
        readD1StaffAccess(user.id, email),
        getEmployeeIdForUserInD1({ userId: user.id, email }).catch(() => null),
    ])
    const access = resolveUserAccess({
        email,
        dbRoles: dbRoles.length > 0 ? dbRoles : ['employee'],
        appMetadata: (adminUser?.app_metadata ?? user.app_metadata ?? {}) as any,
        d1Record,
    })

    const userMeta = (adminUser?.user_metadata ?? user.user_metadata ?? {}) as Record<string, unknown>
    const avatarUrl = typeof userMeta.avatar_url === 'string' ? userMeta.avatar_url : null

    return {
        profile: profile
            ? {
                  ...profile,
                  location_id: null,
                  desk_extension: null,
                  avatar_url: avatarUrl,
                  employee_id: employeeId,
              }
            : null,
        roles: roles && roles.length > 0 ? roles : access.dbRoles.map(role => ({ role })),
        accessLevel: access.accessLevel,
        permissions: access.permissions,
        isFounder: access.isFounder,
    }
}

