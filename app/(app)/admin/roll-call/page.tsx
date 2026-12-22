import { createClient } from "@/lib/supabase/server"
import { supabaseAdmin } from "@/lib/supabase/admin"
import { redirect } from "next/navigation"
import RollCallClient from "./roll-call-client"
import { getCurrentUser } from "@/lib/actions/auth"
import { listAttendanceDaysForUsers } from "@/lib/attendance-monthly-mongo"

export default async function RollCallPage() {
    const _authCtx = await getCurrentUser()
    if (!_authCtx) redirect("/login")
    const user = _authCtx

    const supabase = await createClient()
    const { data: rolesData } = await supabase.from("user_roles").select("role").eq("user_id", user.id)
    const roles = (rolesData ?? []).map((r: { role: string }) => r.role)
    if (!roles.includes("admin") && !roles.includes("director") && !roles.includes("reception")) {
        redirect("/")
    }

    const todayStr = new Date().toISOString().split("T")[0]

    // Query 1: Active Staff (currently checked in today from MongoDB packed monthly store)
    const todayAtt = await listAttendanceDaysForUsers({ startDate: todayStr, endDate: todayStr })
    const checkedInToday = todayAtt.filter((a) => a.clock_in && !a.clock_out)
    const checkedInIds = checkedInToday.map((a) => a.user_id)
    const { data: checkedInProfiles } = checkedInIds.length > 0
        ? await supabaseAdmin
            .from("user_profiles")
            .select("id, full_name, department_id, departments:department_id(name), phone, desk_extension")
            .in("id", checkedInIds)
        : { data: [] as any[] }
    const profileMap = new Map((checkedInProfiles || []).map((p: any) => [p.id, p]))

    const activeStaff = checkedInToday.map((a) => {
        const prof: any = profileMap.get(a.user_id)
        return {
            id: prof?.id || a.user_id || 'unknown',
            full_name: prof?.full_name || 'Unknown',
            department: prof?.departments?.name || 'General',
            phone: prof?.phone || '',
            extension: prof?.desk_extension || '',
            clock_in: a.clock_in as string
        }
    })

    // Query 2: Active Visitors
    const { data: visitorsRaw } = await supabaseAdmin
        .from("visitors")
        .select("id, visitor_name, company, host:user_profiles!visitors_host_user_id_fkey(full_name), checked_in_at")
        .eq("visit_date", todayStr)
        .eq("status", "checked_in")

    const activeVisitors = (visitorsRaw || []).map((v: any) => ({
        id: v.id,
        name: v.visitor_name,
        company: v.company || '',
        host_name: v.host?.full_name || 'Unknown Host',
        checked_in_at: v.checked_in_at
    }))

    return (
        <RollCallClient
            staff={activeStaff}
            visitors={activeVisitors}
            generatedAt={new Date().toISOString()}
        />
    )
}
