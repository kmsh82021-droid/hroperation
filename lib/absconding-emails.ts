import { sendEmail } from '@/lib/email'
import { escapeHtml } from '@/lib/security-utils'

function getPortalBaseUrl(): string {
  return (
    process.env.NEXT_PUBLIC_APP_URL?.trim() ||
    process.env.APP_URL?.trim() ||
    'https://zivicnexus.com/company'
  ).replace(/\/$/, '')
}

export async function sendEmployeeMisconductNoticeEmail(params: {
  employeeEmail: string
  personalEmail?: string | null
  employeeName: string
  caseCode: string
  consecutiveAbsentDays: number
  absentDates: string[]
}): Promise<{ success: boolean; error?: string }> {
  const recipients = [params.employeeEmail, params.personalEmail].filter(
    (e): e is string => Boolean(e && e.trim())
  )
  if (recipients.length === 0) return { success: false, error: 'No recipient email.' }

  const portalUrl = getPortalBaseUrl()
  const recentDates = params.absentDates.slice(-10).join(', ')

  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 620px; margin: 0 auto; padding: 20px; color: #1e293b;">
      <div style="background: #991b1b; color: #ffffff; padding: 14px 18px; border-radius: 8px 8px 0 0;">
        <h2 style="margin: 0; font-size: 17px;">SHOW-CAUSE NOTICE: Unauthorized Absence &amp; Misconduct</h2>
        <p style="margin: 4px 0 0; font-size: 12px; opacity: 0.9;">Case Reference: ${escapeHtml(params.caseCode)}</p>
      </div>
      <div style="border: 1px solid #cbd5e1; border-top: none; padding: 18px; border-radius: 0 0 8px 8px;">
        <p>Dear ${escapeHtml(params.employeeName)},</p>
        <p>
          Our attendance records indicate that you have been absent without approved leave, WFH, or prior intimation for
          <strong>${params.consecutiveAbsentDays} consecutive working days</strong>
          (${escapeHtml(recentDates)}).
        </p>
        <p style="background: #fef2f2; border-left: 4px solid #dc2626; padding: 10px 12px; color: #7f1d1d;">
          <strong>Formal Misconduct Notice:</strong> Unauthorized absence exceeding 7 consecutive working days constitutes
          <strong>serious misconduct / abandonment of service</strong> under company policy and is recorded permanently on your employment file.
          This is valid grounds for immediate disciplinary termination without notice pay.
        </p>
        <p>You are directed within <strong>48 hours</strong> to take one of the following actions:</p>
        <ul>
          <li>Resume duty and mark your attendance on the portal with written explanation, OR</li>
          <li>Apply for leave with supporting medical/emergency documentation, OR</li>
          <li>Submit a formal resignation through the portal.</li>
        </ul>
        <p style="margin-top: 16px;">
          <a href="${escapeHtml(portalUrl)}/leave" style="background: #1d4ed8; color: #fff; text-decoration: none; padding: 10px 16px; border-radius: 6px; font-size: 13px; display: inline-block;">
            Open HR Portal
          </a>
        </p>
        <p style="font-size: 12px; color: #64748b; margin-top: 18px;">
          Failure to respond may result in immediate confirmation of absconding termination.
        </p>
      </div>
    </div>
  `

  return sendEmail({
    to: recipients,
    subject: `[Misconduct Notice ${params.caseCode}] Unauthorized Absence (${params.consecutiveAbsentDays} Days) — Immediate Explanation Required`,
    html,
  })
}

export async function sendManagerAbscondingAlertEmail(params: {
  managerEmail: string
  managerName: string
  employeeName: string
  employeeEmail: string
  departmentName: string | null
  caseCode: string
  consecutiveAbsentDays: number
  absentDates: string[]
  alertNumber: number
}): Promise<{ success: boolean; error?: string }> {
  const portalUrl = getPortalBaseUrl()
  const recentDates = params.absentDates.slice(-10).join(', ')

  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 620px; margin: 0 auto; padding: 20px; color: #1e293b;">
      <div style="background: #b45309; color: #ffffff; padding: 14px 18px; border-radius: 8px 8px 0 0;">
        <h2 style="margin: 0; font-size: 17px;">Daily Absconding Alert #${params.alertNumber}: Action Required</h2>
        <p style="margin: 4px 0 0; font-size: 12px; opacity: 0.9;">Misconduct Case: ${escapeHtml(params.caseCode)}</p>
      </div>
      <div style="border: 1px solid #cbd5e1; border-top: none; padding: 18px; border-radius: 0 0 8px 8px;">
        <p>Hi ${escapeHtml(params.managerName)},</p>
        <p>
          <strong>${escapeHtml(params.employeeName)}</strong> (${escapeHtml(params.employeeEmail)}${
            params.departmentName ? ` · ${escapeHtml(params.departmentName)}` : ''
          }) has not marked attendance, applied for leave, or submitted a resignation for
          <strong>${params.consecutiveAbsentDays} consecutive working days</strong>.
        </p>
        <p style="background: #fffbeb; border-left: 4px solid #d97706; padding: 10px 12px; color: #78350f; font-size: 13px;">
          <strong>Absent Dates Logged:</strong> ${escapeHtml(recentDates)}<br/>
          <strong>Misconduct Status:</strong> Logged as serious misconduct (7+ days unapproved absence). Employee has been sent a Misconduct Show-Cause Notice.
        </p>
        <p>Please review and click below to mark this employee as <strong>Absconded (Misconduct Termination)</strong> if unexplained:</p>
        <p style="margin: 18px 0;">
          <a href="${escapeHtml(portalUrl)}/absconding" style="background: #dc2626; color: #fff; text-decoration: none; padding: 10px 18px; border-radius: 6px; font-size: 13px; font-weight: bold; display: inline-block;">
            Review &amp; Mark Absconding
          </a>
        </p>
        <p style="font-size: 12px; color: #64748b;">
          You will receive this reminder daily until you mark the employee as absconded, or the employee applies for leave, resigns, or resumes marking attendance.
        </p>
      </div>
    </div>
  `

  return sendEmail({
    to: params.managerEmail,
    subject: `[Action Required #${params.alertNumber}] ${params.employeeName} — ${params.consecutiveAbsentDays} Days Absent (Mark Absconding)`,
    html,
  })
}

export async function sendAbscondingTerminationEmail(params: {
  employeeEmail: string
  personalEmail?: string | null
  employeeName: string
  caseCode: string
  consecutiveAbsentDays: number
  terminatedByName: string
}): Promise<{ success: boolean; error?: string }> {
  const recipients = [params.employeeEmail, params.personalEmail].filter(
    (e): e is string => Boolean(e && e.trim())
  )
  if (recipients.length === 0) return { success: false, error: 'No recipient email.' }

  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 620px; margin: 0 auto; padding: 20px; color: #1e293b;">
      <div style="background: #7f1d1d; color: #ffffff; padding: 14px 18px; border-radius: 8px 8px 0 0;">
        <h2 style="margin: 0; font-size: 17px;">Termination Order — Misconduct (Absconding)</h2>
        <p style="margin: 4px 0 0; font-size: 12px; opacity: 0.9;">Case Reference: ${escapeHtml(params.caseCode)}</p>
      </div>
      <div style="border: 1px solid #cbd5e1; border-top: none; padding: 18px; border-radius: 0 0 8px 8px;">
        <p>Dear ${escapeHtml(params.employeeName)},</p>
        <p>
          Due to continued unauthorized absence for <strong>${params.consecutiveAbsentDays} consecutive working days</strong>
          constituting serious misconduct / abandonment of service, your engagement with the company is hereby
          <strong>terminated with immediate effect</strong> by ${escapeHtml(params.terminatedByName)}.
        </p>
        <p>
          All portal and company system access has been revoked. Any unpaid earned wages/stipend for actual days worked
          prior to your absence will be processed in your Full &amp; Final settlement within 2 working days in accordance with law.
        </p>
      </div>
    </div>
  `

  return sendEmail({
    to: recipients,
    subject: `[Termination Order ${params.caseCode}] Separation Due to Misconduct / Absconding`,
    html,
  })
}
