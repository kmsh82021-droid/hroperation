import type { AccessLevel } from "@/lib/rbac"

export type NotificationKind =
  | "leave_approved"
  | "leave_rejected"
  | "leave_pending"
  | "team_leave_pending"
  | "visitor_checkin"
  | "expense_approved"
  | "expense_rejected"
  | "expense_pending"
  | "expense_pending_approval"
  | "pr_approved"
  | "pr_rejected"
  | "pr_pending"
  | "pr_submitted"
  | "task_assigned"
  | "task_pending_approval"
  | "task_approved"
  | "new_applicant"
  | "offer_accepted"
  | "offer_declined"

export type NotificationItem = {
  id: string
  kind: NotificationKind
  label: string
  sub?: string
  timestamp: string
  link: string
}

export interface LarkBitableRecord {
  record_id?: string
  fields?: Record<string, unknown>
  created_time?: number | string | null
  last_modified_time?: number | string | null
}

const APPLICANT_NOTIFICATION_TIERS: ReadonlySet<AccessLevel> = new Set([
  "founder",
  "admin",
  "director",
  "hr_admin",
  "hr_executive",
])

/**
 * Only Founder, Admin, Director, HR Admin, and HR Executive receive
 * live New Applicant / Hiring form submission notifications.
 */
export function canReceiveApplicantNotifications(level: AccessLevel): boolean {
  return APPLICANT_NOTIFICATION_TIERS.has(level)
}

const ACTIONABLE_NOTIFICATION_KINDS: ReadonlySet<NotificationKind> = new Set([
  "team_leave_pending",
  "leave_approved",
  "leave_rejected",
  "expense_pending_approval",
  "expense_approved",
  "expense_rejected",
  "pr_submitted",
  "pr_approved",
  "pr_rejected",
  "task_assigned",
  "task_pending_approval",
  "task_approved",
  "new_applicant",
  "offer_accepted",
  "offer_declined",
])

export function isActionableNotificationKind(kind: NotificationKind): boolean {
  return ACTIONABLE_NOTIFICATION_KINDS.has(kind)
}

export function readLarkTextField(val: unknown): string {
  if (typeof val === "string") return val.trim()
  if (typeof val === "number") return String(val)
  if (Array.isArray(val)) {
    return val
      .map(item => {
        if (typeof item === "string") return item.trim()
        if (item && typeof item === "object") {
          const obj = item as { text?: unknown; text_arr?: unknown }
          if (typeof obj.text === "string" && obj.text.trim()) return obj.text.trim()
          if (Array.isArray(obj.text_arr)) {
            return obj.text_arr
              .filter((t): t is string => typeof t === "string" && t.trim().length > 0)
              .join(", ")
          }
        }
        return ""
      })
      .filter(Boolean)
      .join(", ")
      .trim()
  }
  return ""
}

function normalizeLarkTimestamp(
  createdTime: number | string | null | undefined,
  modifiedTime: number | string | null | undefined,
  fallbackIso: string
): string {
  for (const raw of [createdTime, modifiedTime]) {
    if (raw === null || raw === undefined || raw === "") continue
    if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) {
      // Lark automatic_fields returns epoch ms (13 digits); tolerate seconds (10 digits)
      const ms = raw < 1e12 ? raw * 1000 : raw
      const d = new Date(ms)
      if (!Number.isNaN(d.getTime())) return d.toISOString()
    }
    if (typeof raw === "string") {
      const asNum = Number(raw)
      if (Number.isFinite(asNum) && asNum > 0) {
        const ms = asNum < 1e12 ? asNum * 1000 : asNum
        const d = new Date(ms)
        if (!Number.isNaN(d.getTime())) return d.toISOString()
      }
      const d = new Date(raw)
      if (!Number.isNaN(d.getTime())) return d.toISOString()
    }
  }
  return fallbackIso
}

/**
 * Parses raw Lark Base hiring table records into in-app "new_applicant" notifications.
 * Includes ONLY non-empty records awaiting initial review (Resume Evaluation empty or
 * "To be evaluated", and Hiring Status neither "Hired" nor "Not hired").
 */
export function parseUnreviewedApplicantNotifications(
  items: LarkBitableRecord[] | null | undefined,
  fallbackNowIso: string = new Date().toISOString(),
  limit = 10
): NotificationItem[] {
  if (!Array.isArray(items) || items.length === 0) return []

  const results: NotificationItem[] = []

  for (const rec of items) {
    if (!rec || !rec.record_id) continue
    const f = rec.fields ?? {}

    const candidateName = readLarkTextField(f["Candidate Name"])
    const email = readLarkTextField(f["Email"])
    const phone = readLarkTextField(f["Phone Number"])
    if (!candidateName && !email && !phone) continue

    const resumeEval = readLarkTextField(f["Resume Evaluation"]).toLowerCase()
    const hiringStatus = readLarkTextField(f["Hiring Status"]).toLowerCase()

    const isPendingEval = resumeEval === "" || resumeEval === "to be evaluated"
    const isFinalized = hiringStatus === "hired" || hiringStatus === "not hired"
    if (!isPendingEval || isFinalized) continue

    const tags = Array.isArray(f["Multiple Options"])
      ? (f["Multiple Options"] as unknown[])
          .filter((t): t is string => typeof t === "string" && t.trim().length > 0)
          .map(t => t.trim())
      : []
    const position = readLarkTextField(f["Position"])
    const channel = readLarkTextField(f["Submission Channel"])

    const descriptor =
      position ||
      (tags.length > 0 ? tags.join(", ") : "") ||
      email ||
      channel ||
      "Hiring form"

    const displayName = candidateName || email || phone
    const timestamp = normalizeLarkTimestamp(
      rec.created_time,
      rec.last_modified_time,
      fallbackNowIso
    )

    results.push({
      id: `app-${rec.record_id}`,
      kind: "new_applicant",
      label: `New application: ${displayName}`,
      sub: `${descriptor} · Awaiting review`,
      timestamp,
      link: "/admin/applicants",
    })
  }

  results.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
  return results.slice(0, Math.max(0, limit))
}
