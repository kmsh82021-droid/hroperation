'use server'

import { supabaseAdmin } from '@/lib/supabase/admin'
import { writeAuditLog } from '@/lib/audit'
import { getMonthlyAttendanceDay, upsertMonthlyAttendanceDay } from '@/lib/attendance-monthly-mongo'

// Returns an error string if WFH blocks clock-in, null if allowed
async function checkWfhBlock(userId: string, today: string): Promise<string | null> {
    const { data: wfh } = await supabaseAdmin
        .from('wfh_records')
        .select('wfh_type')
        .eq('user_id', userId)
        .eq('wfh_date', today)
        .maybeSingle()

    if (!wfh) return null

    if (wfh.wfh_type === 'full') {
        return 'You are working from home today — no clock-in required.'
    }

    // Get current UK hour
    const ukHour = new Date().toLocaleString('en-GB', { timeZone: 'Europe/London', hour: 'numeric', hour12: false })
    const hour = parseInt(ukHour)

    if (wfh.wfh_type === 'half_am' && hour < 12) {
        return 'You are working from home this morning — you can clock in after 12:00.'
    }
    if (wfh.wfh_type === 'half_pm' && hour >= 12) {
        return 'You are working from home this afternoon — no clock-in required after 12:00.'
    }

    return null
}

export async function authenticateKioskPin(pin: string): Promise<{
    success: boolean
    user?: { id: string; full_name: string; is_clocked_in: boolean; wfh_block?: string }
    error?: string
}> {
    if (!pin || pin.trim().length !== 4) return { success: false, error: 'Invalid PIN. Must be 4 digits.' }

    const cleanPin = pin.trim()
    let matchedProfile: { id: string; full_name: string; is_active: boolean } | null = null

    // 1. Primary source: auth.users.user_metadata.kiosk_pin (where Settings & Admin Kiosk Settings save it)
    const { data: authList } = await supabaseAdmin.auth.admin.listUsers({ perPage: 1000 }).catch(() => ({ data: { users: [] as any[] } }))
    const authMatch = (authList?.users ?? []).find(
        (u: any) => typeof u.user_metadata?.kiosk_pin === 'string' && u.user_metadata.kiosk_pin.trim() === cleanPin
    )
    if (authMatch?.id) {
        const { data: prof } = await supabaseAdmin
            .from('user_profiles')
            .select('id, full_name, is_active')
            .eq('id', authMatch.id)
            .maybeSingle()
        if (prof) {
            matchedProfile = prof as { id: string; full_name: string; is_active: boolean }
        }
    }

    // 2. Legacy fallback: user_profiles.kiosk_pin (if column exists in DB)
    if (!matchedProfile) {
        try {
            const { data: profiles } = await supabaseAdmin
                .from('user_profiles')
                .select('id, full_name, is_active')
                .eq('kiosk_pin', cleanPin)
                .limit(1)
            if (profiles && profiles.length > 0) {
                matchedProfile = profiles[0] as { id: string; full_name: string; is_active: boolean }
            }
        } catch {
            // Non-fatal if column does not exist
        }
    }

    if (!matchedProfile) {
        return { success: false, error: 'Incorrect PIN' }
    }

    const user = matchedProfile
    if (!user.is_active) {
        return { success: false, error: 'Account is inactive' }
    }

    // Check if currently clocked in today (from MongoDB packed monthly store)
    const today = new Date().toISOString().split('T')[0]
    const attendance = await getMonthlyAttendanceDay(user.id, today)

    const isClockedIn = Boolean(attendance && attendance.clock_in && !attendance.clock_out)

    // Check WFH block so kiosk can show the right message upfront
    const wfhBlock = !isClockedIn ? await checkWfhBlock(user.id, today) : null

    return {
        success: true,
        user: {
            id: user.id,
            full_name: user.full_name,
            is_clocked_in: !!isClockedIn,
            wfh_block: wfhBlock ?? undefined,
        }
    }
}

export async function submitKioskAttendance(userId: string, action: 'in' | 'out'): Promise<{
    success: boolean
    error?: string
}> {
    const today = new Date().toISOString().split('T')[0]
    const nowISO = new Date().toISOString()

    if (action === 'in') {
        const wfhBlock = await checkWfhBlock(userId, today)
        if (wfhBlock) return { success: false, error: wfhBlock }

        // Check for an existing record (e.g. accidental clock-out earlier today)
        const existing = await getMonthlyAttendanceDay(userId, today)

        try {
            if (existing) {
                // Re-clock-in: clear the clock_out and hours, keep original clock_in
                await upsertMonthlyAttendanceDay({
                    user_id: userId,
                    work_date: today,
                    clock_out: null,
                    total_hours: null,
                })
            } else {
                await upsertMonthlyAttendanceDay({
                    user_id: userId,
                    work_date: today,
                    clock_in: nowISO,
                    status: 'present',
                })
            }
        } catch (err: any) {
            return { success: false, error: err?.message || 'Failed to record kiosk clock-in' }
        }
    } else {
        // Clock out logic - calculate hours
        const record = await getMonthlyAttendanceDay(userId, today)

        if (!record || !record.clock_in) return { success: false, error: 'No clock-in record found for today' }

        // Calc total hours
        const clockInDate = new Date(record.clock_in)
        const clockOutDate = new Date(nowISO)
        const diffHours = Math.min(9, Math.max(0, (clockOutDate.getTime() - clockInDate.getTime()) / (1000 * 60 * 60)))

        try {
            await upsertMonthlyAttendanceDay({
                user_id: userId,
                work_date: today,
                clock_out: nowISO,
                total_hours: parseFloat(diffHours.toFixed(2)),
                status: diffHours >= 8.5 ? 'present' : 'half_day',
            })
        } catch (err: any) {
            return { success: false, error: err?.message || 'Failed to record kiosk clock-out' }
        }
    }

    await writeAuditLog({
        actorId: userId,
        actorEmail: 'kiosk',
        action: action === 'in' ? 'kiosk_clock_in' : 'kiosk_clock_out',
        entityTable: 'attendance',
        entityId: userId,
        afterData: { action, time: nowISO }
    })

    return { success: true }
}
