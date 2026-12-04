import { supabaseAdmin } from "@/lib/supabase/admin"
import { redirect } from "next/navigation"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Trash2, Plus } from "lucide-react"
import { createDepartment, deleteDepartment, createLocation, deleteLocation } from "@/lib/actions/admin"
import { getSupabase2Admin } from "@/lib/supabase/admin2"
import { parseSalaryFromText } from "@/lib/payroll"
import DeptHeadSelect from "./dept-head-select"
import { TeamManagerAssignments, type StaffAssignmentRow, type CareerRoleOption } from "./team-manager-assignments"
import {
  getDepartmentHeadMap,
  getServerAccessContext,
  listAllStaffAccessMap,
} from "@/lib/rbac-server"
import { canManageOrg, canViewTargetCompensation } from "@/lib/rbac"

export const dynamic = "force-dynamic"

export default async function AdminOrgPage() {
  const caller = await getServerAccessContext()
  if (!caller) redirect("/login")
  if (!canManageOrg(caller.access.accessLevel)) redirect("/")

  const sb2 = getSupabase2Admin()
  const [
    { data: departmentsRaw },
    { data: locations },
    { data: usersData },
    { data: allRoles },
    approversRes,
    careerRolesRes,
    jobAssignmentsRes,
    deptHeadMap,
    staffAccess,
  ] = await Promise.all([
    supabaseAdmin.from("departments").select("id, name, description").order("name"),
    supabaseAdmin.from("locations").select("id, name, address, city").order("name"),
    supabaseAdmin
      .from("user_profiles")
      .select("id, full_name, display_name, email, department_id, is_active")
      .eq("is_active", true)
      .order("full_name"),
    supabaseAdmin.from("user_roles").select("user_id, role"),
    supabaseAdmin
      .from("user_approvers")
      .select("user_id, approver_id, priority")
      .order("priority", { ascending: true }),
    sb2 ? sb2.from("career_roles").select("*").order("title") : Promise.resolve({ data: [], error: null }),
    sb2
      ? sb2
          .from("employee_job_assignments")
          .select("user_id, employee_email, career_role_id, role_title, monthly_salary")
          .eq("status", "active")
      : Promise.resolve({ data: [], error: null }),
    getDepartmentHeadMap(),
    listAllStaffAccessMap(),
  ])

  const departments = (departmentsRaw ?? []).map((d: any) => ({
    ...d,
    head_user_id: deptHeadMap.get(d.id) ?? null,
  }))

  const careerRoles: CareerRoleOption[] = (!careerRolesRes.error && careerRolesRes.data ? careerRolesRes.data : []).map(
    (r: any) => ({
      id: r.id,
      title: r.title,
      track: r.track || "Full-Time",
      monthly_salary: Number(r.monthly_salary) || parseSalaryFromText(r.compensation),
      daily_target_hours: Number(r.daily_target_hours) || 9,
    })
  )

  const jobByUserId = new Map<string, { career_role_id: string | null; role_title: string; monthly_salary: number }>()
  const jobByEmail = new Map<string, { career_role_id: string | null; role_title: string; monthly_salary: number }>()
  if (!jobAssignmentsRes.error && jobAssignmentsRes.data) {
    for (const ja of jobAssignmentsRes.data as any[]) {
      const info = {
        career_role_id: ja.career_role_id || null,
        role_title: ja.role_title || "",
        monthly_salary: Number(ja.monthly_salary) || 0,
      }
      if (ja.user_id) jobByUserId.set(ja.user_id, info)
      if (ja.employee_email) jobByEmail.set(String(ja.employee_email).toLowerCase(), info)
    }
  }

  const rolesByUser = new Map<string, string[]>()
  for (const r of allRoles ?? []) {
    const list = rolesByUser.get(r.user_id) ?? []
    list.push(String(r.role).toLowerCase())
    rolesByUser.set(r.user_id, list)
  }

  const managerByUser = new Map<string, string>()
  if (!approversRes.error && approversRes.data) {
    for (const a of approversRes.data) {
      if (!managerByUser.has(a.user_id)) {
        managerByUser.set(a.user_id, a.approver_id)
      }
    }
  }

  const staffRows: StaffAssignmentRow[] = (usersData ?? []).map((u: any) => {
    const rList = rolesByUser.get(u.id) ?? ["employee"]
    const primaryRole: StaffAssignmentRow["primary_role"] = rList.includes("admin")
      ? "admin"
      : rList.includes("director")
      ? "director"
      : rList.includes("manager")
      ? "manager"
      : "employee"
    const emailLower = (u.email || "").trim().toLowerCase()
    const assignedJob = jobByUserId.get(u.id) ?? jobByEmail.get(emailLower) ?? null
    const targetLevel = staffAccess.accessByUserId.get(u.id)?.accessLevel ?? "employee"
    const showComp = canViewTargetCompensation({
      actor: caller.access,
      targetLevel,
      isSelf: u.id === caller.userId,
    })

    return {
      id: u.id,
      name: (u.display_name || u.full_name || u.email?.split("@")[0] || "Staff").trim(),
      email: u.email || "",
      department_id: u.department_id || null,
      manager_id: managerByUser.get(u.id) || null,
      primary_role: primaryRole,
      career_role_id: assignedJob?.career_role_id ?? null,
      assigned_role_title: assignedJob?.role_title ?? null,
      monthly_salary: showComp ? assignedJob?.monthly_salary ?? null : null,
    }
  })

  return (
    <div className="space-y-6 p-4 md:p-6">
      <div>
        <h1 className="text-2xl font-bold text-foreground">Organisation</h1>
        <p className="text-sm text-muted-foreground">Manage departments, heads (Cloudflare D1), and office locations</p>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Departments */}
        <Card className="rounded-2xl border-border shadow-sm">
          <CardHeader className="pb-3">
            <CardTitle className="text-base font-semibold">Departments ({departments.length})</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {departments.map((d: any) => (
              <div
                key={d.id}
                className="flex items-center justify-between rounded-xl border border-border bg-muted/20 px-4 py-3"
              >
                <div>
                  <p className="text-sm font-medium text-foreground">{d.name}</p>
                  {d.description && <p className="text-xs text-muted-foreground">{d.description}</p>}
                </div>
                <div className="flex items-center gap-2">
                  <DeptHeadSelect deptId={d.id} currentHeadId={d.head_user_id} users={usersData || []} />
                  <form action={deleteDepartment.bind(null, d.id)}>
                    <Button
                      type="submit"
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7 rounded-lg text-muted-foreground hover:text-destructive"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </form>
                </div>
              </div>
            ))}
            <form action={createDepartment} className="flex gap-2 pt-1">
              <Input name="name" placeholder="Department name" className="rounded-xl h-9 text-sm" required />
              <Input name="description" placeholder="Description (optional)" className="rounded-xl h-9 text-sm" />
              <Button type="submit" size="sm" className="rounded-xl gap-1 shrink-0">
                <Plus className="h-3.5 w-3.5" />Add
              </Button>
            </form>
          </CardContent>
        </Card>

        {/* Locations */}
        <Card className="rounded-2xl border-border shadow-sm">
          <CardHeader className="pb-3">
            <CardTitle className="text-base font-semibold">Locations ({locations?.length ?? 0})</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {(locations ?? []).map((l: any) => (
              <div
                key={l.id}
                className="flex items-center justify-between rounded-xl border border-border bg-muted/20 px-4 py-3"
              >
                <div>
                  <p className="text-sm font-medium text-foreground">{l.name}</p>
                  {(l.address || l.city) && (
                    <p className="text-xs text-muted-foreground">
                      {[l.address, l.city].filter(Boolean).join(", ")}
                    </p>
                  )}
                </div>
                <form action={deleteLocation.bind(null, l.id)}>
                  <Button
                    type="submit"
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7 rounded-lg text-muted-foreground hover:text-destructive"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </form>
              </div>
            ))}
            <form action={createLocation} className="flex gap-2 pt-1">
              <Input name="name" placeholder="Location name" className="rounded-xl h-9 text-sm" required />
              <Input name="city" placeholder="City" className="rounded-xl h-9 text-sm" />
              <Button type="submit" size="sm" className="rounded-xl gap-1 shrink-0">
                <Plus className="h-3.5 w-3.5" />Add
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>

      <TeamManagerAssignments
        initialStaff={staffRows}
        departments={departments.map((d: any) => ({ id: d.id, name: d.name }))}
        careerRoles={careerRoles}
        currentUserId={caller.userId}
      />
    </div>
  )
}
