"use client"

import { useState, useMemo } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { Users, Search, Network, CheckCircle2 } from "lucide-react"
import { toast } from "sonner"

export interface StaffAssignmentRow {
  id: string
  name: string
  email: string
  department_id: string | null
  manager_id: string | null
  primary_role: "employee" | "manager" | "director" | "admin"
}

interface DepartmentOption {
  id: string
  name: string
}

interface Props {
  initialStaff: StaffAssignmentRow[]
  departments: DepartmentOption[]
  currentUserId: string
}

export function TeamManagerAssignments({ initialStaff, departments, currentUserId }: Props) {
  const router = useRouter()
  const [staff, setStaff] = useState<StaffAssignmentRow[]>(initialStaff)
  const [search, setSearch] = useState("")
  const [busyId, setBusyId] = useState<string | null>(null)
  const [savedId, setSavedId] = useState<string | null>(null)

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return staff
    return staff.filter(
      (s) => s.name.toLowerCase().includes(q) || s.email.toLowerCase().includes(q)
    )
  }, [staff, search])

  async function updateMember(
    userId: string,
    patch: {
      department_id?: string | null
      manager_id?: string | null
      role?: "employee" | "manager" | "director" | "admin"
    }
  ) {
    setBusyId(userId)
    try {
      const res = await fetch("/api/admin/org/assignments", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ user_id: userId, ...patch }),
      })
      const data = await res.json()
      if (!res.ok) {
        toast.error(data.error || "Could not save assignment.")
        return
      }

      setStaff((prev) =>
        prev.map((row) =>
          row.id === userId
            ? {
                ...row,
                ...(patch.department_id !== undefined ? { department_id: patch.department_id } : {}),
                ...(patch.manager_id !== undefined ? { manager_id: patch.manager_id } : {}),
                ...(patch.role ? { primary_role: patch.role } : {}),
              }
            : row
        )
      )
      setSavedId(userId)
      setTimeout(() => setSavedId((cur) => (cur === userId ? null : cur)), 2000)
      toast.success("Assignment saved! Org Hierarchy updated.")
      router.refresh()
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div className="rounded-2xl border border-border bg-card shadow-sm overflow-hidden">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-5 py-4 border-b border-border">
        <div>
          <h2 className="text-base font-semibold flex items-center gap-2">
            <Users className="h-4 w-4 text-orange-500" />
            Team Members — Assign Department, Manager &amp; Role ({staff.length})
          </h2>
          <p className="text-xs text-muted-foreground mt-0.5">
            Changes immediately update your live Org Hierarchy tree and leave/approval routing.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search staff..."
              className="h-8 w-44 sm:w-52 rounded-lg border border-border bg-background pl-8 pr-2.5 text-xs focus:border-orange-500 focus:outline-none"
            />
          </div>
          <Link
            href="/hierarchy"
            className="inline-flex items-center gap-1.5 h-8 rounded-lg border border-orange-500/40 bg-orange-500/10 px-3 text-xs font-semibold text-orange-400 hover:bg-orange-500/20 shrink-0"
          >
            <Network className="h-3.5 w-3.5" />
            View Org Tree
          </Link>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-border bg-muted/40 text-xs uppercase text-muted-foreground">
            <tr>
              <th className="px-4 py-3 font-semibold">Employee</th>
              <th className="px-4 py-3 font-semibold">Department</th>
              <th className="px-4 py-3 font-semibold">Direct Reporting Manager</th>
              <th className="px-4 py-3 font-semibold">Role</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {filtered.map((person) => {
              const isBusy = busyId === person.id
              const isSaved = savedId === person.id
              const isSelf = person.id === currentUserId

              return (
                <tr key={person.id} className="hover:bg-muted/20">
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2">
                      <div>
                        <div className="font-semibold text-foreground flex items-center gap-1.5">
                          <span>{person.name}</span>
                          {isSaved && (
                            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500 shrink-0" />
                          )}
                        </div>
                        <div className="text-xs text-muted-foreground">{person.email}</div>
                      </div>
                    </div>
                  </td>

                  <td className="px-4 py-3">
                    <select
                      value={person.department_id ?? ""}
                      disabled={isBusy}
                      onChange={(e) =>
                        updateMember(person.id, {
                          department_id: e.target.value || null,
                        })
                      }
                      className="h-9 w-full min-w-[160px] rounded-xl border border-border bg-background px-2.5 text-xs font-medium disabled:opacity-60"
                    >
                      <option value="">Unassigned</option>
                      {departments.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.name}
                        </option>
                      ))}
                    </select>
                  </td>

                  <td className="px-4 py-3">
                    <select
                      value={person.manager_id ?? ""}
                      disabled={isBusy}
                      onChange={(e) =>
                        updateMember(person.id, {
                          manager_id: e.target.value || null,
                        })
                      }
                      className="h-9 w-full min-w-[180px] rounded-xl border border-border bg-background px-2.5 text-xs font-medium disabled:opacity-60"
                    >
                      <option value="">No Direct Manager</option>
                      {staff
                        .filter((candidate) => candidate.id !== person.id)
                        .map((candidate) => (
                          <option key={candidate.id} value={candidate.id}>
                            {candidate.name} ({candidate.email})
                          </option>
                        ))}
                    </select>
                  </td>

                  <td className="px-4 py-3">
                    <select
                      value={person.primary_role}
                      disabled={isBusy || isSelf}
                      title={isSelf ? "You cannot change your own Admin role" : "Assign role"}
                      onChange={(e) =>
                        updateMember(person.id, {
                          role: e.target.value as StaffAssignmentRow["primary_role"],
                        })
                      }
                      className="h-9 w-full min-w-[125px] rounded-xl border border-border bg-background px-2.5 text-xs font-semibold disabled:opacity-60"
                    >
                      <option value="employee">Employee</option>
                      <option value="manager">Manager</option>
                      <option value="director">Director</option>
                      <option value="admin">Admin</option>
                    </select>
                  </td>
                </tr>
              )
            })}

            {filtered.length === 0 && (
              <tr>
                <td colSpan={4} className="px-4 py-8 text-center text-xs text-muted-foreground">
                  No staff members match your search.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}
