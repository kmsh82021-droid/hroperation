"use server"

import { createClient } from "@/lib/supabase/server"
import { supabaseAdmin } from "@/lib/supabase/admin"
import { getSupabase2Admin } from "@/lib/supabase/admin2"
import { getServerAccessContext } from "@/lib/rbac-server"
import { canManageOfficialAccounts } from "@/lib/rbac"
import { listPendingOfficialAccounts } from "@/lib/offers-d1"
import { getMongoDb } from "@/lib/mongodb"
import { getLarkTenantAccessToken, isLarkConfigured } from "@/lib/lark"
import {
  type NotificationItem,
  type LarkBitableRecord,
  canReceiveApplicantNotifications,
  isActionableNotificationKind,
  parseUnreviewedApplicantNotifications,
} from "@/lib/notification-helpers"

const LARK_API_BASE = "https://open.larksuite.com/open-apis"
const LARK_HIRING_BASE_TOKEN =
  process.env.LARK_HIRING_BASE_TOKEN?.trim() || "UPjZbxNA3asuOasy0AgjChX6pbf"
const LARK_HIRING_TABLE_ID =
  process.env.LARK_HIRING_TABLE_ID?.trim() || "tblHU7E2Zrft5keP"

function fmtDate(d: string) {
  return new Date(d + "T12:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short" })
}

async function fetchPendingApplicantNotifications(): Promise<NotificationItem[]> {
  if (!isLarkConfigured()) return []

  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), 4500)

  try {
    const token = await Promise.race<string>([
      getLarkTenantAccessToken(),
      new Promise<string>((_, reject) =>
        setTimeout(() => reject(new Error("Lark token timeout")), 2500)
      ),
    ])

    const allItems: LarkBitableRecord[] = []
    let pageToken: string | undefined
    for (let page = 0; page < 3; page++) {
      const qs = new URLSearchParams({ page_size: "500", automatic_fields: "true" })
      if (pageToken) qs.set("page_token", pageToken)

      const res = await fetch(
        `${LARK_API_BASE}/bitable/v1/apps/${LARK_HIRING_BASE_TOKEN}/tables/${LARK_HIRING_TABLE_ID}/records?${qs.toString()}`,
        {
          headers: { Authorization: `Bearer ${token}` },
          cache: "no-store",
          signal: controller.signal,
        }
      )

      if (!res.ok) break

      const data = (await res.json()) as {
        code?: number
        data?: { items?: LarkBitableRecord[]; has_more?: boolean; page_token?: string }
      }

      if (data.code !== 0) break
      if (Array.isArray(data.data?.items)) {
        allItems.push(...data.data.items)
      }
      if (!data.data?.has_more || !data.data?.page_token) break
      pageToken = data.data.page_token
    }

    return parseUnreviewedApplicantNotifications(allItems, new Date().toISOString(), 8)
  } catch {
    // Non-blocking: never break or slow down notifications if Lark is unreachable
    return []
  } finally {
    clearTimeout(timeoutId)
  }
}

export async function getNotifications(): Promise<{ notifications: NotificationItem[]; badgeCount: number }> {
  const caller = await getServerAccessContext()
  if (!caller) return { notifications: [], badgeCount: 0 }

  const supabase = await createClient()
  const user = { id: caller.userId, email: caller.email }

  const today = new Date().toISOString().split("T")[0]
  const thirtyDaysAgo = new Date()
  thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30)
  const thirtyDaysAgoStr = thirtyDaysAgo.toISOString()

  const accessLevel = caller.access.accessLevel
  const isAdmin = accessLevel === "founder" || accessLevel === "admin"
  const isDirector = accessLevel === "director"
  const isHrAdmin = accessLevel === "hr_admin"
  const isReception = accessLevel === "reception" || caller.dbRoles.includes("reception")
  const canApproveExpenses = isAdmin || isDirector || accessLevel === "manager"
  const canSeeApplicants = canReceiveApplicantNotifications(accessLevel)

  const [{ data: ownLeave }, { data: ownExpenses }, applicantNotifs] = await Promise.all([
    supabase
      .from("leave_requests")
      .select("id, leave_type, start_date, end_date, days_count, status, created_at, updated_at")
      .eq("user_id", user.id)
      .gte("updated_at", thirtyDaysAgoStr)
      .order("updated_at", { ascending: false })
      .limit(6),
    (supabase as any)
      .from("expenses")
      .select("id, description, converted_gbp, amount, currency, status, created_at, updated_at")
      .eq("user_id", user.id)
      .gte("updated_at", thirtyDaysAgoStr)
      .order("updated_at", { ascending: false })
      .limit(6),
    canSeeApplicants ? fetchPendingApplicantNotifications() : Promise.resolve([] as NotificationItem[]),
  ])

  // Team pending leave — admins/directors/hr_admin see all (excluding self); approvers see their assigned people (excluding self)
  let teamPending: any[] = []
  if (isAdmin || isDirector || isHrAdmin) {
    const { data } = await supabaseAdmin
      .from("leave_requests")
      .select("id, leave_type, start_date, days_count, created_at, user_profiles!leave_requests_user_id_fkey(display_name, full_name)")
      .eq("status", "pending")
      .neq("user_id", user.id)
      .order("created_at", { ascending: false })
      .limit(10)
    teamPending = data ?? []
  } else {
    // Find all users for whom this person is a designated approver (use admin to bypass RLS)
    const { data: approverRows } = await supabaseAdmin
      .from("user_approvers")
      .select("user_id")
      .eq("approver_id", user.id)
    const approvedUserIds = (approverRows ?? [])
      .map((r: any) => String(r.user_id))
      .filter((id: string) => id && id !== user.id)

    // Parameterized queries (no PostgREST .or() string interpolation), always excluding actor's own requests
    const [{ data: directAssigned }, { data: reporteePending }] = await Promise.all([
      supabaseAdmin
        .from("leave_requests")
        .select("id, leave_type, start_date, days_count, created_at, user_profiles!leave_requests_user_id_fkey(display_name, full_name)")
        .eq("status", "pending")
        .eq("approver_id", user.id)
        .neq("user_id", user.id)
        .order("created_at", { ascending: false })
        .limit(10),
      approvedUserIds.length > 0
        ? supabaseAdmin
            .from("leave_requests")
            .select("id, leave_type, start_date, days_count, created_at, user_profiles!leave_requests_user_id_fkey(display_name, full_name)")
            .eq("status", "pending")
            .in("user_id", approvedUserIds)
            .neq("user_id", user.id)
            .order("created_at", { ascending: false })
            .limit(10)
        : Promise.resolve({ data: [] }),
    ])

    const seen = new Set<string>()
    teamPending = [...(directAssigned ?? []), ...(reporteePending ?? [])]
      .filter((r: any) => {
        if (!r?.id || seen.has(r.id)) return false
        seen.add(r.id)
        return true
      })
      .sort((a: any, b: any) => String(b.created_at).localeCompare(String(a.created_at)))
      .slice(0, 10)
  }

  // Expenses pending my approval (admin/director/manager)
  let pendingExpenses: any[] = []
  if (canApproveExpenses) {
    const { data } = await (supabaseAdmin as any)
      .from("expenses")
      .select("id, description, converted_gbp, amount, currency, created_at, user_profiles!expenses_user_id_fkey(display_name, full_name)")
      .eq("status", "submitted")
      .eq("direct_approver_id", user.id)
      .order("created_at", { ascending: false })
      .limit(5)
    pendingExpenses = data ?? []
  }

  // Own purchase requests (submitter view)
  const { data: ownPRs } = await (supabaseAdmin as any)
    .from("purchase_requests")
    .select("id, item_name, estimated_cost, currency, status, submitted_at")
    .eq("user_id", user.id)
    .gte("submitted_at", thirtyDaysAgoStr)
    .order("submitted_at", { ascending: false })
    .limit(5)

  // Purchase requests pending MY approval (anyone can be a direct approver)
  const { data: pendingPRs } = await (supabaseAdmin as any)
    .from("purchase_requests")
    .select("id, item_name, estimated_cost, currency, submitted_at, user_id")
    .eq("status", "submitted")
    .eq("direct_approver_id", user.id)
    .order("submitted_at", { ascending: false })
    .limit(5)
  // Fetch submitter names for pending PRs separately (schema cache FK issue)
  const prUserIds: string[] = Array.from(
    new Set<string>(
      ((pendingPRs ?? []) as Array<{ user_id?: unknown }>)
        .map(p => p.user_id)
        .filter((id): id is string => typeof id === "string" && id.length > 0)
    )
  )
  let prProfiles: any[] = []
  if (prUserIds.length) {
    const { data: pp } = await supabaseAdmin.from("user_profiles").select("id,full_name,display_name").in("id", prUserIds)
    prProfiles = pp ?? []
  }

  // Visitor check-ins today (admin/reception)
  let recentCheckins: any[] = []
  if (isAdmin || isReception) {
    const { data } = await supabase
      .from("visitors")
      .select("id, visitor_name, company, checked_in_at")
      .eq("visit_date", today)
      .not("checked_in_at", "is", null)
      .order("checked_in_at", { ascending: false })
      .limit(3)
    recentCheckins = data ?? []
  }

  // Start with live unreviewed Hiring / Form Submission notifications (RBAC-gated)
  const notifications: NotificationItem[] = [...applicantNotifs]

  // Own leave requests
  for (const lr of ownLeave ?? []) {
    const type = lr.leave_type.charAt(0).toUpperCase() + lr.leave_type.slice(1)
    const range = lr.start_date === lr.end_date
      ? fmtDate(lr.start_date)
      : `${fmtDate(lr.start_date)} – ${fmtDate(lr.end_date)}`
    const days = `${lr.days_count} day${lr.days_count !== 1 ? "s" : ""}`
    if (lr.status === "approved") {
      notifications.push({ id: lr.id, kind: "leave_approved", label: `${type} leave approved`, sub: `${days} · ${range}`, timestamp: lr.updated_at, link: "/leave" })
    } else if (lr.status === "rejected") {
      notifications.push({ id: lr.id, kind: "leave_rejected", label: `${type} leave declined`, sub: `${days} · ${range}`, timestamp: lr.updated_at, link: "/leave" })
    } else if (lr.status === "withdrawn") {
      notifications.push({ id: lr.id, kind: "leave_rejected", label: `${type} leave withdrawn`, sub: `${days} · ${range}`, timestamp: lr.updated_at, link: "/leave" })
    } else {
      notifications.push({ id: lr.id, kind: "leave_pending", label: `${type} leave awaiting approval`, sub: `${days} · ${range}`, timestamp: lr.created_at, link: "/leave" })
    }
  }

  // Own expense updates
  for (const exp of ownExpenses ?? []) {
    const amt = exp.converted_gbp != null
      ? `£${Number(exp.converted_gbp).toFixed(2)}`
      : `${exp.currency ?? ''} ${Number(exp.amount ?? 0).toFixed(2)}`
    const label = exp.description ? `${exp.description}` : 'Expense'
    if (exp.status === "approved") {
      notifications.push({ id: `exp-${exp.id}`, kind: "expense_approved", label: `${label} approved`, sub: amt, timestamp: exp.updated_at, link: "/expenses" })
    } else if (exp.status === "rejected") {
      notifications.push({ id: `exp-${exp.id}`, kind: "expense_rejected", label: `${label} rejected`, sub: amt, timestamp: exp.updated_at, link: "/expenses" })
    } else if (exp.status === "submitted") {
      notifications.push({ id: `exp-${exp.id}`, kind: "expense_pending", label: `${label} awaiting approval`, sub: amt, timestamp: exp.created_at, link: "/expenses" })
    }
  }

  // Expenses needing my approval
  for (const exp of pendingExpenses) {
    const name = (exp.user_profiles as any)?.display_name || (exp.user_profiles as any)?.full_name || "Someone"
    const amt = exp.converted_gbp != null ? `£${Number(exp.converted_gbp).toFixed(2)}` : `${exp.currency ?? ''} ${Number(exp.amount ?? 0).toFixed(2)}`
    notifications.push({
      id: `expa-${exp.id}`,
      kind: "expense_pending_approval",
      label: `${name} submitted an expense`,
      sub: `${amt}${exp.description ? ' · ' + exp.description : ''}`,
      timestamp: exp.created_at,
      link: "/expenses",
    })
  }

  // Team pending (admin/approver)
  for (const lr of teamPending) {
    const name = (lr.user_profiles as any)?.display_name || (lr.user_profiles as any)?.full_name || "Someone"
    const type = (lr.leave_type as string).charAt(0).toUpperCase() + (lr.leave_type as string).slice(1)
    const days = `${lr.days_count} day${lr.days_count !== 1 ? "s" : ""}`
    notifications.push({
      id: `tp-${lr.id}`,
      kind: "team_leave_pending",
      label: `${name} requested ${type} leave`,
      sub: `${days} from ${fmtDate(lr.start_date)}`,
      timestamp: lr.created_at,
      link: "/manager/approvals",
    })
  }

  // Own purchase requests
  for (const pr of ownPRs ?? []) {
    const amt = pr.currency && pr.currency !== "GBP"
      ? `${pr.currency} ${Number(pr.estimated_cost).toFixed(2)}`
      : `£${Number(pr.estimated_cost).toFixed(2)}`
    if (pr.status === "approved") {
      notifications.push({ id: `pr-${pr.id}`, kind: "pr_approved", label: `${pr.item_name} approved`, sub: amt, timestamp: pr.submitted_at, link: "/expenses" })
    } else if (pr.status === "rejected") {
      notifications.push({ id: `pr-${pr.id}`, kind: "pr_rejected", label: `${pr.item_name} rejected`, sub: amt, timestamp: pr.submitted_at, link: "/expenses" })
    } else if (pr.status === "submitted") {
      notifications.push({ id: `pr-${pr.id}`, kind: "pr_pending", label: `${pr.item_name} awaiting approval`, sub: amt, timestamp: pr.submitted_at, link: "/expenses" })
    }
  }

  // Purchase requests pending my approval
  for (const pr of pendingPRs ?? []) {
    const profile = prProfiles.find((p: any) => p.id === pr.user_id)
    const name = profile?.display_name || profile?.full_name || "Someone"
    const amt = pr.currency && pr.currency !== "GBP"
      ? `${pr.currency} ${Number(pr.estimated_cost).toFixed(2)}`
      : `£${Number(pr.estimated_cost).toFixed(2)}`
    notifications.push({
      id: `pra-${pr.id}`,
      kind: "pr_submitted",
      label: `${name} submitted a purchase request`,
      sub: `${pr.item_name} · ${amt}`,
      timestamp: pr.submitted_at,
      link: "/expenses",
    })
  }

  // Visitor check-ins
  for (const v of recentCheckins) {
    const time = new Date(v.checked_in_at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" })
    notifications.push({
      id: `vi-${v.id}`,
      kind: "visitor_checkin",
      label: `${v.visitor_name} checked in`,
      sub: `${v.company ? v.company + " · " : ""}${time}`,
      timestamp: v.checked_in_at,
      link: "/reception/today",
    })
  }

  // Task notifications from Supabase 2 (in-app only, zero email spam)
  const sb2 = getSupabase2Admin()
  if (sb2) {
    try {
      const { data: myTasks } = await sb2
        .from("employee_tasks")
        .select("id, title, status, due_date, updated_at, assigned_by_name")
        .eq("assigned_to", user.id)
        .in("status", ["assigned", "completed"])
        .gte("updated_at", thirtyDaysAgoStr)
        .order("updated_at", { ascending: false })
        .limit(6)

      for (const t of myTasks ?? []) {
        if (t.status === "assigned") {
          notifications.push({
            id: `ta-${t.id}`,
            kind: "task_assigned",
            label: `New task: ${t.title}`,
            sub: `Due ${fmtDate(t.due_date)} · by ${t.assigned_by_name}`,
            timestamp: t.updated_at,
            link: "/tasks",
          })
        } else if (t.status === "completed") {
          notifications.push({
            id: `tc-${t.id}`,
            kind: "task_approved",
            label: `Task approved: ${t.title}`,
            sub: `Counted toward your monthly efficiency`,
            timestamp: t.updated_at,
            link: "/performance",
          })
        }
      }

      if (isAdmin || isDirector || isHrAdmin || accessLevel === "manager") {
        let taskQuery = sb2
          .from("employee_tasks")
          .select("id, title, assigned_to, assigned_to_name, due_date, submitted_at, updated_at")
          .eq("status", "submitted")
          .order("updated_at", { ascending: false })
          .limit(12)

        let allowedAssigneeIds: Set<string> | null = null
        if (!(isAdmin || isDirector || isHrAdmin)) {
          const { data: mgrReports } = await supabaseAdmin
            .from("user_approvers")
            .select("user_id")
            .eq("approver_id", user.id)
          allowedAssigneeIds = new Set((mgrReports ?? []).map((r: { user_id: string }) => r.user_id))
        }

        const { data: pendingTasks } = await taskQuery

        for (const t of pendingTasks ?? []) {
          if (allowedAssigneeIds && !allowedAssigneeIds.has(t.assigned_to)) continue
          notifications.push({
            id: `tp-${t.id}`,
            kind: "task_pending_approval",
            label: `${t.assigned_to_name} submitted a task for approval`,
            sub: `${t.title} · Due ${fmtDate(t.due_date)}`,
            timestamp: t.submitted_at || t.updated_at,
            link: "/tasks",
          })
        }
      }
    } catch {
      // Ignore if employee_tasks table is not yet initialized in Supabase 2
    }

    // Phone & Work Address update request notifications (targeted to employee's Direct Manager)
    try {
      const [{ data: myChangeReqs }, { data: pendingChangeReqs }, myReportsRes] = await Promise.all([
        sb2
          .from("profile_change_requests")
          .select("id, new_phone, new_work_address, status, reviewed_by_name, reviewed_at, created_at")
          .eq("user_id", user.id)
          .in("status", ["approved", "rejected"])
          .gte("created_at", thirtyDaysAgoStr)
          .order("reviewed_at", { ascending: false })
          .limit(5),
        sb2
          .from("profile_change_requests")
          .select("id, user_id, employee_name, manager_id, new_phone, new_work_address, reason, created_at")
          .eq("status", "pending")
          .order("created_at", { ascending: false })
          .limit(20),
        supabaseAdmin
          .from("user_approvers")
          .select("user_id")
          .eq("approver_id", user.id),
      ])

      const directReportSet = new Set(
        (!myReportsRes.error && myReportsRes.data ? myReportsRes.data : []).map(
          (r: { user_id: string }) => r.user_id
        )
      )

      // Notify the employee's direct manager (fallback to admin/director only if no manager assigned)
      for (const req of pendingChangeReqs ?? []) {
        const isDirectManager =
          req.manager_id === user.id || directReportSet.has(req.user_id)
        const isFallbackAdmin = !req.manager_id && (isAdmin || isDirector)
        if (!isDirectManager && !isFallbackAdmin) continue

        const changedFields = [
          req.new_phone ? "Phone" : null,
          req.new_work_address ? "Work Address" : null,
        ]
          .filter(Boolean)
          .join(" & ")

        notifications.push({
          id: `pcr-mgr-${req.id}`,
          kind: "task_pending_approval",
          label: `${req.employee_name} requested a ${changedFields || "Profile"} update`,
          sub: req.reason ? `Reason: ${req.reason}` : "Tap to review & approve",
          timestamp: req.created_at,
          link: "/onboarding",
        })
      }

      // Notify the employee when their manager approves or rejects
      for (const req of myChangeReqs ?? []) {
        const changedFields = [
          req.new_phone ? "Phone" : null,
          req.new_work_address ? "Work Address" : null,
        ]
          .filter(Boolean)
          .join(" & ")

        if (req.status === "approved") {
          notifications.push({
            id: `pcr-emp-${req.id}`,
            kind: "task_approved",
            label: `${changedFields || "Profile"} update approved ✓`,
            sub: req.reviewed_by_name
              ? `Approved by ${req.reviewed_by_name} · Profile updated`
              : "Your profile & work location have been updated",
            timestamp: req.reviewed_at || req.created_at,
            link: "/onboarding",
          })
        } else if (req.status === "rejected") {
          notifications.push({
            id: `pcr-emp-${req.id}`,
            kind: "leave_rejected",
            label: `${changedFields || "Profile"} update rejected`,
            sub: req.reviewed_by_name
              ? `Reviewed by ${req.reviewed_by_name}`
              : "Contact your manager for details",
            timestamp: req.reviewed_at || req.created_at,
            link: "/onboarding",
          })
        }
      }
    } catch {
      // Ignore if profile_change_requests table is not yet initialized in Supabase 2
    }

    // Job Role, Salary & Leave Terms assignment notification (in-app only, zero email spam)
    try {
      const userEmailLower = (user.email || "").trim().toLowerCase()
      const { data: myJobById } = await sb2
        .from("employee_job_assignments")
        .select("id, role_title, monthly_salary, daily_target_hours, updated_at")
        .eq("user_id", user.id)
        .eq("status", "active")
        .gte("updated_at", thirtyDaysAgoStr)
        .limit(1)
        .maybeSingle()

      let myJob = myJobById
      if (!myJob && userEmailLower) {
        const { data: myJobByEmail } = await sb2
          .from("employee_job_assignments")
          .select("id, role_title, monthly_salary, daily_target_hours, updated_at")
          .eq("employee_email", userEmailLower)
          .eq("status", "active")
          .gte("updated_at", thirtyDaysAgoStr)
          .limit(1)
          .maybeSingle()
        myJob = myJobByEmail
      }

      if (myJob) {
        const salLabel = Number(myJob.monthly_salary) > 0
          ? `₹${Number(myJob.monthly_salary).toLocaleString("en-IN")}/mo`
          : "View leave & pay terms"
        notifications.push({
          id: `job-${myJob.id}`,
          kind: "task_approved",
          label: `Job Terms Applied: ${myJob.role_title}`,
          sub: `${salLabel} · ${myJob.daily_target_hours || 9}h/day pay grade`,
          timestamp: myJob.updated_at,
          link: "/payroll",
        })
      }
    } catch {
      // Ignore if employee_job_assignments table is not yet initialized in Supabase 2
    }

    // Resignation & Notice Period notifications (in-app only, strictly targeted to Direct Manager)
    try {
      const [{ data: pendingResigs }, { data: myApprovedResigs }, resigReportsRes] = await Promise.all([
        sb2
          .from("employee_resignations")
          .select("id, user_id, employee_name, manager_id, notice_period_days, calculated_last_working_day, created_at")
          .eq("status", "pending")
          .order("created_at", { ascending: false })
          .limit(15),
        sb2
          .from("employee_resignations")
          .select("id, notice_period_days, approved_last_working_day, reviewed_by_name, reviewed_at, created_at")
          .eq("user_id", user.id)
          .eq("status", "approved")
          .gte("created_at", thirtyDaysAgoStr)
          .limit(3),
        supabaseAdmin.from("user_approvers").select("user_id").eq("approver_id", user.id),
      ])

      const reportSet = new Set(
        (!resigReportsRes.error && resigReportsRes.data ? resigReportsRes.data : []).map(
          (r: { user_id: string }) => r.user_id
        )
      )

      for (const r of pendingResigs ?? []) {
        const isDirectMgr = r.manager_id === user.id || reportSet.has(r.user_id)
        const isFallbackAdmin = !r.manager_id && (isAdmin || isDirector)
        if (!isDirectMgr && !isFallbackAdmin) continue

        notifications.push({
          id: `resig-mgr-${r.id}`,
          kind: "task_pending_approval",
          label: `${r.employee_name} submitted a resignation`,
          sub: `Mandatory Notice: ${r.notice_period_days}d · LWD ${r.calculated_last_working_day}`,
          timestamp: r.created_at,
          link: "/payroll",
        })
      }

      for (const r of myApprovedResigs ?? []) {
        notifications.push({
          id: `resig-emp-${r.id}`,
          kind: "task_approved",
          label: `Resignation approved — Last Working Day: ${r.approved_last_working_day}`,
          sub: `${r.notice_period_days}-day notice period · Approved by ${r.reviewed_by_name || "Manager"}`,
          timestamp: r.reviewed_at || r.created_at,
          link: "/payroll",
        })
      }
    } catch {
      // Ignore if employee_resignations table is not yet initialized in Supabase 2
    }
  }

  // Candidates who accepted their offer but still need an official @team.zivicnexus.com ID
  if (canManageOfficialAccounts(accessLevel)) {
    try {
      const pendingAccounts = await listPendingOfficialAccounts(30)
      for (const o of pendingAccounts) {
        notifications.push({
          id: `offer-accepted-${o.id}`,
          kind: "offer_accepted",
          label: `Offer accepted: ${o.candidate_name}`,
          sub: `${o.role_title} · Create official email ID & send credentials`,
          timestamp: o.accepted_at || o.created_at,
          link: "/admin/applicants",
        })
      }
    } catch {
      // Non-blocking: Cloudflare D1 unavailable must never break notifications
    }
  }

  // Daily task plans awaiting Direct Reporting Manager / L1 approval (in-app notifications ONLY, never email)
  try {
    const { data: myDirectReportRows } = await supabaseAdmin
      .from("user_approvers")
      .select("user_id")
      .eq("approver_id", user.id)

    const reporteeIds = (myDirectReportRows ?? []).map((r: { user_id: string }) => r.user_id).filter(Boolean)
    if (reporteeIds.length > 0) {
      const db = await getMongoDb()
      const pendingDaily = await db
        .collection<{
          id: string
          user_id: string
          user_name?: string
          title: string
          target_date?: string
          plan_approval_status?: string
          created_at: string
        }>("hr_sub_tasks")
        .find(
          {
            user_id: { $in: reporteeIds },
            plan_approval_status: "pending",
          },
          { projection: { _id: 0, id: 1, user_id: 1, user_name: 1, title: 1, target_date: 1, created_at: 1 } }
        )
        .sort({ created_at: -1 })
        .limit(25)
        .toArray()

      // Group by employee + target_date so the manager gets 1 clean notification per reportee
      const grouped = new Map<string, { userName: string; targetDate: string; count: number; latestAt: string }>()
      for (const item of pendingDaily) {
        const tDate = item.target_date || item.created_at.slice(0, 10)
        const key = `${item.user_id}::${tDate}`
        const prev = grouped.get(key)
        if (!prev) {
          grouped.set(key, {
            userName: item.user_name || "Team Member",
            targetDate: tDate,
            count: 1,
            latestAt: item.created_at,
          })
        } else {
          prev.count += 1
          if (item.created_at > prev.latestAt) prev.latestAt = item.created_at
        }
      }

      for (const [key, g] of grouped.entries()) {
        notifications.push({
          id: `daily-plan-${key}`,
          kind: "task_pending_approval",
          label: `${g.userName} submitted ${g.count} daily task${g.count > 1 ? "s" : ""} for approval`,
          sub: `Planned for ${g.targetDate} · Review in Tasks`,
          timestamp: g.latestAt,
          link: "/tasks",
        })
      }
    }
  } catch {
    // Non-blocking: MongoDB unavailable must never break notifications
  }

  notifications.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
  const top = notifications.slice(0, 10)

  // Badge count = items needing action or attention (including new_applicant)
  const badgeCount = top.filter(n => isActionableNotificationKind(n.kind)).length

  return { notifications: top, badgeCount }
}
