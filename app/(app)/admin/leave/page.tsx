import { supabaseAdmin } from "@/lib/supabase/admin"
import { redirect } from "next/navigation"
import { EmptyState } from "@/components/shared/empty-state"
import { CalendarDays, Lock } from "lucide-react"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { LeaveBalanceForm } from "./leave-balance-form"
import { UsedBalanceForm } from "./used-balance-form"
import { MaxCarryForm } from "./max-carry-form"
import { CarryForwardForm } from "./carry-forward-form"
import { LeaveHowItWorks } from "./leave-how-it-works"
import { LeaveExportButton } from "./leave-export-button"
import { getServerAccessContext } from "@/lib/rbac-server"
import { canManageLeaveAllowances } from "@/lib/rbac"
import {
  computeAnnualCarryForward,
  extractCarryConfig,
  extractLeaveYear,
  roundDays,
} from "@/lib/leave-balance"
import { listAllAuthUsers } from "@/lib/leave-balance-server"

export const dynamic = "force-dynamic"

export default async function AdminLeavePage() {
  const caller = await getServerAccessContext()
  if (!caller) redirect("/login")
  if (!canManageLeaveAllowances(caller.access.accessLevel)) redirect("/")

  const currentYear = new Date().getFullYear()
  const lastYear = currentYear - 1

  const [{ data: profiles }, { data: balancesAll }, { data: pendingReqs }, authUsers] = await Promise.all([
    supabaseAdmin
      .from("user_profiles")
      .select("id, full_name, display_name, email, is_active")
      .order("full_name"),
    supabaseAdmin
      .from("leave_balances")
      .select("user_id, leave_type, total, used, year")
      .in("year", [currentYear, lastYear]),
    supabaseAdmin
      .from("leave_requests")
      .select("user_id, leave_type, days_count, start_date")
      .eq("status", "pending")
      .gte("start_date", `${lastYear}-01-01`)
      .lte("start_date", `${currentYear}-12-31`),
    listAllAuthUsers(),
  ])

  const carryMap = new Map<string, { maxCarry: number; carryForwardDays: number }>()
  for (const u of authUsers) {
    const cfg = extractCarryConfig(u.user_metadata ?? null)
    carryMap.set(u.id, {
      maxCarry: cfg.maxCarryForward,
      carryForwardDays: cfg.carryForwardDays,
    })
  }

  const pendingMap = new Map<string, number>()
  const lastYearAnnualPendingMap = new Map<string, number>()
  for (const r of pendingReqs ?? []) {
    const reqYear = extractLeaveYear(r.start_date)
    const days = Number(r.days_count ?? 0)
    if (!Number.isFinite(days) || days <= 0) continue
    if (reqYear === currentYear) {
      const k = `${r.user_id}|${r.leave_type}`
      pendingMap.set(k, roundDays((pendingMap.get(k) ?? 0) + days))
    } else if (reqYear === lastYear && r.leave_type === "annual") {
      lastYearAnnualPendingMap.set(r.user_id, roundDays((lastYearAnnualPendingMap.get(r.user_id) ?? 0) + days))
    }
  }

  const balMap = new Map<string, { total: number; used: number }>()
  const lastYearMap = new Map<string, { total: number; used: number }>()
  for (const b of balancesAll ?? []) {
    if (b.year === currentYear) {
      balMap.set(`${b.user_id}|${b.leave_type}`, { total: Number(b.total), used: Number(b.used) })
    } else if (b.year === lastYear && b.leave_type === "annual") {
      lastYearMap.set(b.user_id, { total: Number(b.total), used: Number(b.used) })
    }
  }

  function getCarryInfo(userId: string): { carry: number; isAuto: boolean } {
    const cfg = carryMap.get(userId)
    const ly = lastYearMap.get(userId)
    const carry = computeAnnualCarryForward({
      lastYearBalance: ly ?? null,
      lastYearPendingDays: lastYearAnnualPendingMap.get(userId) ?? 0,
      maxCarryForward: cfg?.maxCarry ?? 5,
      manualCarryForwardDays: cfg?.carryForwardDays ?? 0,
    })
    return { carry, isAuto: Boolean(ly) }
  }

  function getBalance(userId: string, type: string) {
    const b = balMap.get(`${userId}|${type}`)
    return {
      total: b?.total ?? 0,
      used: b?.used ?? 0,
      pending: pendingMap.get(`${userId}|${type}`) ?? 0,
    }
  }

  const th = "px-3 py-2 text-[10px] font-bold uppercase tracking-wider text-center"
  const groupTh = "px-3 py-2 text-[11px] font-extrabold tracking-wider text-center border-b border-border/40"
  const td = "px-2 py-3 text-center align-middle"

  return (
    <div className="space-y-6 p-4 md:p-6 max-w-[1400px] mx-auto">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-3xl font-extrabold text-foreground tracking-tight sm:text-4xl text-balance">
            Leave Allowances
          </h1>
          <p className="text-base font-medium text-muted-foreground mt-1">
            {currentYear} — click any editable field and tab away to save
          </p>
        </div>
        <LeaveExportButton />
      </div>

      <LeaveHowItWorks currentYear={currentYear} lastYear={lastYear} />

      {!profiles || profiles.length === 0 ? (
        <EmptyState
          icon={<CalendarDays className="h-7 w-7 text-muted-foreground" />}
          title="No users found"
          description="Users will appear here once registered."
        />
      ) : (
        <div className="rounded-2xl border border-border/60 bg-card shadow-sm overflow-x-auto">
          <table className="w-full text-sm border-collapse">
            <thead>
              <tr className="bg-muted/50 border-b border-border/60">
                <th className={`${groupTh} text-left pl-5 w-48`} rowSpan={2}>Employee</th>
                <th className={`${groupTh} text-blue-600 dark:text-blue-400 border-l border-border/40`} colSpan={5}>
                  Annual Leave
                </th>
                <th className={`${groupTh} text-rose-500 dark:text-rose-400 border-l border-border/40`} colSpan={3}>
                  Sick Leave
                </th>
                <th className={`${groupTh} text-violet-500 dark:text-violet-400 border-l border-border/40`} colSpan={3}>
                  Maternity Leave
                </th>
                <th className={`${groupTh} text-muted-foreground border-l border-border/40`} rowSpan={2}>
                  Max<br />Carry
                </th>
              </tr>
              <tr className="bg-muted/30 border-b border-border/60 text-muted-foreground">
                <th className={`${th} border-l border-border/40 w-24`}>Base<br />Allow.</th>
                <th className={`${th} w-24`}>Carry<br />Over</th>
                <th className={`${th} w-24 bg-muted/40`}>Total<br />Allow.</th>
                <th className={`${th} w-24`}>Absence<br />Count</th>
                <th className={`${th} w-24 bg-muted/20`}>Remaining<br />Allow.</th>
                <th className={`${th} border-l border-border/40 w-20`}>Contract</th>
                <th className={`${th} w-20`}>Used</th>
                <th className={`${th} w-20 bg-muted/20`}>Left</th>
                <th className={`${th} border-l border-border/40 w-20`}>Contract</th>
                <th className={`${th} w-20`}>Used</th>
                <th className={`${th} w-20 bg-muted/20`}>Left</th>
              </tr>
            </thead>

            <tbody className="divide-y divide-border/30">
              {profiles.map((p: any, i: number) => {
                const name = p.display_name || p.full_name || "—"
                const initials = name.split(" ").map((n: string) => n[0]).join("").toUpperCase().slice(0, 2)
                const { carry: currentCarry, isAuto: carryIsAuto } = getCarryInfo(p.id)

                const annual = getBalance(p.id, "annual")
                const sick = getBalance(p.id, "sick")
                const maternity = getBalance(p.id, "maternity")

                const annualTotal = annual.total + currentCarry
                const annualRemaining = Math.max(0, annualTotal - annual.used - annual.pending)
                const sickLeft = Math.max(0, sick.total - sick.used - sick.pending)
                const maternityLeft = Math.max(0, maternity.total - maternity.used - maternity.pending)
                const rowBg = i % 2 === 0 ? "" : "bg-muted/10"

                return (
                  <tr key={p.id} className={`${rowBg} hover:bg-muted/20 transition-colors`}>
                    <td className="pl-5 pr-3 py-3 align-middle">
                      <div className="flex items-center gap-2.5">
                        <Avatar className="h-7 w-7 border border-border shrink-0">
                          <AvatarFallback className="bg-brand-taupe/10 text-brand-taupe text-[10px] font-bold">
                            {initials}
                          </AvatarFallback>
                        </Avatar>
                        <div className="min-w-0">
                          <p className="font-bold text-foreground text-sm leading-tight truncate">{name}</p>
                          <p className="text-[10px] text-muted-foreground truncate">{p.email}</p>
                        </div>
                      </div>
                    </td>

                    <td className={`${td} border-l border-border/40`}>
                      <LeaveBalanceForm userId={p.id} leaveType="annual" year={currentYear} currentTotal={annual.total} label="Annual" />
                    </td>
                    <td className={td}>
                      {carryIsAuto ? (
                        <div className="flex flex-col items-center gap-0.5">
                          <span className="text-lg font-black text-foreground">{currentCarry}</span>
                          <span className="text-[9px] text-muted-foreground bg-muted px-1.5 py-0.5 rounded-full leading-none">auto</span>
                        </div>
                      ) : (
                        <CarryForwardForm userId={p.id} currentCarry={currentCarry} isAuto={false} />
                      )}
                    </td>
                    <td className={`${td} bg-muted/20`}>
                      <div className="flex flex-col items-center gap-0.5">
                        <span className="text-xl font-black text-foreground">{annualTotal}</span>
                        <Lock className="h-2.5 w-2.5 text-muted-foreground/30" />
                      </div>
                    </td>
                    <td className={td}>
                      <div className="flex flex-col items-center gap-0.5">
                        <UsedBalanceForm userId={p.id} leaveType="annual" year={currentYear} currentUsed={annual.used} />
                        {annual.pending > 0 && <span className="text-[9px] text-muted-foreground">{annual.pending} pend.</span>}
                      </div>
                    </td>
                    <td className={`${td} bg-muted/20`}>
                      <div className="flex flex-col items-center gap-0.5">
                        <span className="text-xl font-black text-foreground">{annualRemaining}</span>
                        <Lock className="h-2.5 w-2.5 text-muted-foreground/30" />
                      </div>
                    </td>

                    <td className={`${td} border-l border-border/40`}>
                      <LeaveBalanceForm userId={p.id} leaveType="sick" year={currentYear} currentTotal={sick.total} label="Sick" />
                    </td>
                    <td className={td}>
                      <div className="flex flex-col items-center gap-0.5">
                        <UsedBalanceForm userId={p.id} leaveType="sick" year={currentYear} currentUsed={sick.used} />
                        {sick.pending > 0 && <span className="text-[9px] text-muted-foreground">{sick.pending} pend.</span>}
                      </div>
                    </td>
                    <td className={`${td} bg-muted/20`}>
                      <div className="flex flex-col items-center gap-0.5">
                        <span className="text-xl font-black text-foreground">{sickLeft}</span>
                        <Lock className="h-2.5 w-2.5 text-muted-foreground/30" />
                      </div>
                    </td>

                    <td className={`${td} border-l border-border/40`}>
                      <LeaveBalanceForm userId={p.id} leaveType="maternity" year={currentYear} currentTotal={maternity.total} label="Maternity" />
                    </td>
                    <td className={td}>
                      <div className="flex flex-col items-center gap-0.5">
                        <UsedBalanceForm userId={p.id} leaveType="maternity" year={currentYear} currentUsed={maternity.used} />
                        {maternity.pending > 0 && <span className="text-[9px] text-muted-foreground">{maternity.pending} pend.</span>}
                      </div>
                    </td>
                    <td className={`${td} bg-muted/20`}>
                      <div className="flex flex-col items-center gap-0.5">
                        <span className="text-xl font-black text-foreground">{maternityLeft}</span>
                        <Lock className="h-2.5 w-2.5 text-muted-foreground/30" />
                      </div>
                    </td>

                    <td className={`${td} border-l border-border/40`}>
                      <MaxCarryForm userId={p.id} currentMax={carryMap.get(p.id)?.maxCarry ?? 5} />
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
