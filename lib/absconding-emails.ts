import { sendEmail } from '@/lib/email'
import { escapeHtml } from '@/lib/security-utils'

export function getPortalBaseUrl(): string {
  return (
    process.env.PORTAL_PUBLIC_URL?.trim() || 'https://zivicnexus.com/company'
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
        </p>
        <p>You are directed within <strong>48 hours</strong> to resume attendance with explanation, apply for leave with valid proof, or submit resignation on the portal:</p>
        <p style="margin-top: 16px;">
          <a href="${escapeHtml(portalUrl)}/leave" style="background: #1d4ed8; color: #fff; text-decoration: none; padding: 10px 16px; border-radius: 6px; font-size: 13px; display: inline-block;">
            Open Zivic Nexus HR Portal
          </a>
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
          }) has not marked attendance, applied for leave, or resigned for
          <strong>${params.consecutiveAbsentDays} consecutive working days</strong> (${escapeHtml(recentDates)}).
        </p>
        <p>Please open the portal and click <strong>Flag as Absconding &amp; Escalate to HR</strong> so HR can decide whether to initiate offboarding/termination or redeploy the resource:</p>
        <p style="margin: 18px 0;">
          <a href="${escapeHtml(portalUrl)}/absconding" style="background: #dc2626; color: #fff; text-decoration: none; padding: 10px 18px; border-radius: 6px; font-size: 13px; font-weight: bold; display: inline-block;">
            Flag Absconding in HR Portal
          </a>
        </p>
        <p style="font-size: 12px; color: #64748b;">
          You will receive this alert daily until you flag absconding to HR, or the employee applies for leave, resigns, or resumes marking attendance.
        </p>
      </div>
    </div>
  `

  return sendEmail({
    to: params.managerEmail,
    subject: `[Action Required #${params.alertNumber}] ${params.employeeName} — ${params.consecutiveAbsentDays} Days Absent (Flag Absconding)`,
    html,
  })
}

export async function sendHrAbscondingEscalationEmail(params: {
  hrEmail: string
  hrName: string
  managerName: string
  employeeName: string
  employeeEmail: string
  departmentName: string | null
  caseCode: string
  consecutiveAbsentDays: number
  managerNotes?: string | null
}): Promise<{ success: boolean; error?: string }> {
  const portalUrl = getPortalBaseUrl()

  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 620px; margin: 0 auto; padding: 20px; color: #1e293b;">
      <div style="background: #7c3aed; color: #ffffff; padding: 14px 18px; border-radius: 8px 8px 0 0;">
        <h2 style="margin: 0; font-size: 17px;">HR Decision Required: Manager Flagged Absconding</h2>
        <p style="margin: 4px 0 0; font-size: 12px; opacity: 0.9;">Case Reference: ${escapeHtml(params.caseCode)}</p>
      </div>
      <div style="border: 1px solid #cbd5e1; border-top: none; padding: 18px; border-radius: 0 0 8px 8px;">
        <p>Hi ${escapeHtml(params.hrName)},</p>
        <p>
          <strong>${escapeHtml(params.managerName)}</strong> has flagged
          <strong>${escapeHtml(params.employeeName)}</strong> (${escapeHtml(params.employeeEmail)}${
            params.departmentName ? ` · ${escapeHtml(params.departmentName)}` : ''
          }) as <strong>Absconding</strong> after <strong>${params.consecutiveAbsentDays} consecutive absent working days</strong>.
        </p>
        ${
          params.managerNotes
            ? `<p style="background: #f8fafc; border-left: 3px solid #7c3aed; padding: 8px 12px; font-size: 13px;"><strong>Manager Notes:</strong> ${escapeHtml(params.managerNotes)}</p>`
            : ''
        }
        <p>As their assigned HR Partner, please review and choose one of the two actions:</p>
        <ul>
          <li><strong>Confirm Termination &amp; Start Offboarding</strong> (revokes access, emails asset return + mandatory KT deadlines, and auto-calculates 2-working-day F&amp;F), OR</li>
          <li><strong>Redeploy Resource Elsewhere</strong> (keeps employee active and transfers department/manager while retaining the misconduct record).</li>
        </ul>
        <p style="margin: 18px 0;">
          <a href="${escapeHtml(portalUrl)}/absconding" style="background: #7c3aed; color: #fff; text-decoration: none; padding: 10px 18px; border-radius: 6px; font-size: 13px; font-weight: bold; display: inline-block;">
            Open HR Decision Queue
          </a>
        </p>
      </div>
    </div>
  `

  return sendEmail({
    to: params.hrEmail,
    subject: `[HR Decision Required ${params.caseCode}] ${params.employeeName} Flagged Absconding by ${params.managerName}`,
    html,
  })
}

export async function sendAbscondingTerminationEmail(params: {
  employeeEmail: string
  personalEmail?: string | null
  employeeName: string
  caseCode: string
  offboardingCode: string
  consecutiveAbsentDays: number
  terminatedByName: string
  assetReturnDeadline: string
  ktDeadline: string
  fnfLegalDeadline: string
  assignedAssetsNote: string
  earnedWagesInr: number
  leaveEncashmentInr: number
  unreturnedAssetDeductionInr?: number
  netPayableInr: number
}): Promise<{ success: boolean; error?: string }> {
  const recipients = [params.employeeEmail, params.personalEmail].filter(
    (e): e is string => Boolean(e && e.trim())
  )
  if (recipients.length === 0) return { success: false, error: 'No recipient email.' }

  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 640px; margin: 0 auto; padding: 20px; color: #1e293b;">
      <div style="background: #7f1d1d; color: #ffffff; padding: 14px 18px; border-radius: 8px 8px 0 0;">
        <h2 style="margin: 0; font-size: 17px;">Termination &amp; Offboarding Order — Misconduct (Absconding)</h2>
        <p style="margin: 4px 0 0; font-size: 12px; opacity: 0.9;">
          Misconduct Case: ${escapeHtml(params.caseCode)} · Offboarding ID: ${escapeHtml(params.offboardingCode)}
        </p>
      </div>
      <div style="border: 1px solid #cbd5e1; border-top: none; padding: 18px; border-radius: 0 0 8px 8px;">
        <p>Dear ${escapeHtml(params.employeeName)},</p>
        <p>
          Following unauthorized absence for <strong>${params.consecutiveAbsentDays} consecutive working days</strong>
          constituting serious misconduct / abandonment of service, HR (${escapeHtml(params.terminatedByName)}) has confirmed
          your <strong>termination and offboarding</strong> with immediate effect.
        </p>

        <div style="background: #fff7ed; border: 1px solid #fdba74; border-radius: 8px; padding: 12px 14px; margin: 14px 0; font-size: 13px;">
          <p style="margin: 0 0 6px;"><strong>Mandatory Offboarding Deadlines:</strong></p>
          <ul style="margin: 0; padding-left: 18px;">
            <li><strong>Asset Return Final Date:</strong> ${escapeHtml(params.assetReturnDeadline)} — Return all company assets (${escapeHtml(params.assignedAssetsNote)}).</li>
            <li><strong>Mandatory Knowledge Transfer (KT) Final Date:</strong> ${escapeHtml(params.ktDeadline)} — Complete handover of all code, credentials, files, and active work; your Reporting Manager must approve KT completion.</li>
          </ul>
        </div>

        <div style="background: #f0fdf4; border: 1px solid #86efac; border-radius: 8px; padding: 12px 14px; margin: 14px 0; font-size: 13px;">
          <p style="margin: 0 0 6px;"><strong>Automated Full &amp; Final (F&amp;F) Settlement Estimate:</strong></p>
          <ul style="margin: 0; padding-left: 18px;">
            <li>Earned Wages (current cycle worked days): <strong>&#8377;${params.earnedWagesInr.toLocaleString('en-IN')}</strong></li>
            <li>Unavailed Earned Leave Encashment: <strong>&#8377;${params.leaveEncashmentInr.toLocaleString('en-IN')}</strong></li>
            ${
              params.unreturnedAssetDeductionInr && params.unreturnedAssetDeductionInr > 0
                ? `<li style="color:#991b1b;">Unreturned Company IT Asset Deduction (waived automatically once IT confirms return): <strong>&minus;&#8377;${params.unreturnedAssetDeductionInr.toLocaleString('en-IN')}</strong></li>`
                : ''
            }
            <li>Estimated Net F&amp;F Payable: <strong>&#8377;${params.netPayableInr.toLocaleString('en-IN')}</strong></li>
            <li><strong>Statutory Payout Deadline (2 Working Days):</strong> ${escapeHtml(params.fnfLegalDeadline)} (per Code on Wages &sect;17(2))</li>
          </ul>
        </div>

        <p style="font-size: 12px; color: #64748b;">
          Portal and company system access has been revoked. Please coordinate asset handover and KT immediately with your Reporting Manager and HR.
        </p>
      </div>
    </div>
  `

  return sendEmail({
    to: recipients,
    subject: `[Termination & Offboarding ${params.offboardingCode}] Asset Return, Mandatory KT & F&F Settlement`,
    html,
  })
}

export async function sendRedeploymentNoticeEmail(params: {
  employeeEmail: string
  employeeName: string
  newManagerEmail?: string | null
  newManagerName?: string | null
  newDepartmentName?: string | null
  caseCode: string
  hrName: string
  notes?: string | null
}): Promise<{ success: boolean; error?: string }> {
  const recipients = [params.employeeEmail, params.newManagerEmail].filter(
    (e): e is string => Boolean(e && e.trim())
  )
  if (recipients.length === 0) return { success: false, error: 'No recipient email.' }

  const portalUrl = getPortalBaseUrl()
  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 620px; margin: 0 auto; padding: 20px; color: #1e293b;">
      <div style="background: #0f766e; color: #ffffff; padding: 14px 18px; border-radius: 8px 8px 0 0;">
        <h2 style="margin: 0; font-size: 17px;">HR Decision: Resource Redeployment Notice</h2>
        <p style="margin: 4px 0 0; font-size: 12px; opacity: 0.9;">Reference: ${escapeHtml(params.caseCode)}</p>
      </div>
      <div style="border: 1px solid #cbd5e1; border-top: none; padding: 18px; border-radius: 0 0 8px 8px;">
        <p>Dear ${escapeHtml(params.employeeName)},</p>
        <p>
          HR (${escapeHtml(params.hrName)}) has reviewed case <strong>${escapeHtml(params.caseCode)}</strong> and decided to
          <strong>redeploy you</strong> rather than terminate your employment:
        </p>
        <ul>
          ${params.newDepartmentName ? `<li><strong>New Department:</strong> ${escapeHtml(params.newDepartmentName)}</li>` : ''}
          ${params.newManagerName ? `<li><strong>New Reporting Manager:</strong> ${escapeHtml(params.newManagerName)}</li>` : ''}
        </ul>
        ${params.notes ? `<p><strong>HR Notes:</strong> ${escapeHtml(params.notes)}</p>` : ''}
        <p style="font-size: 12px; color: #991b1b;">
          Note: The prior unauthorized absence remains permanently recorded as a misconduct warning on your file.
        </p>
        <p><a href="${escapeHtml(portalUrl)}/settings">View Updated Reporting Line</a></p>
      </div>
    </div>
  `

  return sendEmail({
    to: recipients,
    subject: `[HR Redeployment ${params.caseCode}] Updated Department / Reporting Manager`,
    html,
  })
}

export async function sendItHeadOffboardingAssetCollectionEmail(params: {
  itHeadEmail: string
  itHeadName: string
  employeeName: string
  employeeEmail: string
  departmentName: string | null
  offboardingCode: string
  terminationDate: string
  assetReturnDeadline: string
  unreturnedAssets: Array<{ title: string; description?: string; cost_inr: number; issued_date?: string }>
  totalAssetValueInr: number
}): Promise<{ success: boolean; error?: string }> {
  const portalUrl = getPortalBaseUrl()
  const assetListHtml = params.unreturnedAssets
    .map(
      (a) =>
        `<li><strong>${escapeHtml(a.title)}</strong>${a.description ? ` — ${escapeHtml(a.description)}` : ''} (Cost: <strong>&#8377;${Math.round(a.cost_inr || 0).toLocaleString('en-IN')}</strong>${a.issued_date ? `, Issued: ${escapeHtml(a.issued_date)}` : ''})</li>`
    )
    .join('')

  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 640px; margin: 0 auto; padding: 20px; color: #1e293b;">
      <div style="background: #0f172a; color: #ffffff; padding: 14px 18px; border-radius: 8px 8px 0 0;">
        <h2 style="margin: 0; font-size: 17px;">IT Action Required: Collect Company Assets — Offboarding Initiated</h2>
        <p style="margin: 4px 0 0; font-size: 12px; opacity: 0.9;">Offboarding Reference: ${escapeHtml(params.offboardingCode)}</p>
      </div>
      <div style="border: 1px solid #cbd5e1; border-top: none; padding: 18px; border-radius: 0 0 8px 8px; font-size: 13px; line-height: 1.6;">
        <p>Hi ${escapeHtml(params.itHeadName)},</p>
        <p>
          Offboarding / termination has been initiated for <strong>${escapeHtml(params.employeeName)}</strong> (${escapeHtml(params.employeeEmail)}${
            params.departmentName ? ` · ${escapeHtml(params.departmentName)}` : ''
          }).
        </p>
        <p style="background: #fff7ed; border-left: 4px solid #ea580c; padding: 10px 12px;">
          <strong>Termination Date:</strong> ${escapeHtml(params.terminationDate)}<br/>
          <strong>Asset Collection Final Deadline:</strong> ${escapeHtml(params.assetReturnDeadline)}<br/>
          <strong>Total Asset Value at Risk:</strong> &#8377;${Math.round(params.totalAssetValueInr).toLocaleString('en-IN')}
        </p>
        <p><strong>Assigned Company IT Assets to Collect Before Deadline:</strong></p>
        <ul>${assetListHtml}</ul>
        <p style="color: #7f1d1d;">
          Note: Until IT/HR marks these assets as returned in the portal, the full asset cost (&#8377;${Math.round(params.totalAssetValueInr).toLocaleString('en-IN')}) is automatically deducted from the employee's Full &amp; Final (F&amp;F) settlement.
        </p>
        <p style="margin-top: 16px;">
          <a href="${escapeHtml(portalUrl)}/absconding" style="background: #2563eb; color: #fff; text-decoration: none; padding: 10px 16px; border-radius: 6px; font-size: 13px; font-weight: bold; display: inline-block;">
            Open Offboarding &amp; Asset Clearance
          </a>
        </p>
      </div>
    </div>
  `

  return sendEmail({
    to: params.itHeadEmail,
    subject: `[IT Asset Recovery ${params.offboardingCode}] Collect Assets from ${params.employeeName} Before ${params.assetReturnDeadline}`,
    html,
  })
}

export async function sendDisciplinaryShowCauseEmail(params: {
  employeeEmail: string
  personalEmail?: string | null
  employeeName: string
  caseCode: string
  misconductType: string
  incidentSummary: string
  evidenceUrl?: string | null
  replyWindowHours?: number
}): Promise<{ success: boolean; error?: string }> {
  const recipients = [params.employeeEmail, params.personalEmail].filter(
    (e): e is string => Boolean(e && e.trim())
  )
  if (recipients.length === 0) return { success: false, error: 'No recipient email.' }

  const portalUrl = getPortalBaseUrl()
  const hours = params.replyWindowHours || 48

  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 640px; margin: 0 auto; padding: 20px; color: #1e293b;">
      <div style="background: #991b1b; color: #ffffff; padding: 14px 18px; border-radius: 8px 8px 0 0;">
        <h2 style="margin: 0; font-size: 17px;">SHOW-CAUSE NOTICE: Disciplinary Inquiry</h2>
        <p style="margin: 4px 0 0; font-size: 12px; opacity: 0.9;">Case Reference: ${escapeHtml(params.caseCode)} · Category: ${escapeHtml(params.misconductType)}</p>
      </div>
      <div style="border: 1px solid #cbd5e1; border-top: none; padding: 18px; border-radius: 0 0 8px 8px; font-size: 13px; line-height: 1.6;">
        <p>Dear ${escapeHtml(params.employeeName)},</p>
        <p>
          In accordance with principles of natural justice and your employment/engagement terms, you are hereby called upon to submit your written explanation regarding the following reported incident:
        </p>
        <div style="background: #fef2f2; border-left: 4px solid #dc2626; padding: 12px; color: #7f1d1d;">
          <strong>Incident Particulars:</strong><br/>
          ${escapeHtml(params.incidentSummary)}
          ${params.evidenceUrl ? `<br/><strong>Evidence Reference:</strong> ${escapeHtml(params.evidenceUrl)}` : ''}
        </div>
        <p>
          Please submit your formal written reply to HR (<a href="mailto:contact@zivicnexus.com">contact@zivicnexus.com</a>) within <strong>${hours} hours</strong> of receiving this notice, explaining why disciplinary action (up to termination without notice) should not be taken. If no response is received within ${hours} hours, inquiry findings will be recorded ex-parte on the basis of available records.
        </p>
        <p style="margin-top: 14px;">
          <a href="${escapeHtml(portalUrl)}" style="background: #1e293b; color: #fff; text-decoration: none; padding: 9px 15px; border-radius: 6px; font-size: 12px; display: inline-block;">
            Open Zivic Nexus Staff Portal
          </a>
        </p>
      </div>
    </div>
  `

  return sendEmail({
    to: recipients,
    subject: `[Show-Cause Notice ${params.caseCode}] Written Explanation Required Within ${hours} Hours`,
    html,
  })
}

export async function sendSeparationOffboardingEmail(params: {
  employeeEmail: string
  personalEmail?: string | null
  employeeName: string
  offboardingCode: string
  separationType: string
  lastWorkingDay: string
  assetReturnDeadline: string
  ktDeadline: string
  fnfLegalDeadline: string
  assignedAssetsNote: string
  netPayableInr: number
  noticePayInLieuInr?: number
  retrenchmentCompensationInr?: number
}): Promise<{ success: boolean; error?: string }> {
  const recipients = [params.employeeEmail, params.personalEmail].filter(
    (e): e is string => Boolean(e && e.trim())
  )
  if (recipients.length === 0) return { success: false, error: 'No recipient email.' }

  const portalUrl = getPortalBaseUrl()

  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 640px; margin: 0 auto; padding: 20px; color: #1e293b;">
      <div style="background: #0f172a; color: #ffffff; padding: 14px 18px; border-radius: 8px 8px 0 0;">
        <h2 style="margin: 0; font-size: 17px;">Separation &amp; Offboarding Schedule — Zivic Nexus</h2>
        <p style="margin: 4px 0 0; font-size: 12px; opacity: 0.9;">Reference: ${escapeHtml(params.offboardingCode)} (${escapeHtml(params.separationType)})</p>
      </div>
      <div style="border: 1px solid #cbd5e1; border-top: none; padding: 18px; border-radius: 0 0 8px 8px; font-size: 13px; line-height: 1.6;">
        <p>Dear ${escapeHtml(params.employeeName)},</p>
        <p>Your offboarding case has been initiated with the following mandatory clearance milestones:</p>
        <ul>
          <li><strong>Last Working Day:</strong> ${escapeHtml(params.lastWorkingDay)}</li>
          <li><strong>Mandatory Knowledge Transfer (KT) Approval Due:</strong> ${escapeHtml(params.ktDeadline)} (must be verified and approved by your Reporting Manager)</li>
          <li><strong>Company IT Asset Return Deadline:</strong> ${escapeHtml(params.assetReturnDeadline)} (${escapeHtml(params.assignedAssetsNote)})</li>
          <li><strong>Statutory 2-Working-Day F&amp;F Settlement Target:</strong> ${escapeHtml(params.fnfLegalDeadline)} (Code on Wages §17(2))</li>
        </ul>
        <p style="background: #ecfdf5; border-left: 4px solid #10b981; padding: 10px 12px;">
          <strong>Automated Net F&amp;F Estimate:</strong> &#8377;${Math.round(params.netPayableInr).toLocaleString('en-IN')}
          ${params.noticePayInLieuInr ? ` (includes &#8377;${Math.round(params.noticePayInLieuInr).toLocaleString('en-IN')} Notice Pay in Lieu per UP Shops Act §19)` : ''}
          ${params.retrenchmentCompensationInr ? ` (includes &#8377;${Math.round(params.retrenchmentCompensationInr).toLocaleString('en-IN')} Retrenchment Compensation)` : ''}
        </p>
        <p style="margin-top: 14px;">
          <a href="${escapeHtml(portalUrl)}" style="background: #ea580c; color: #fff; text-decoration: none; padding: 9px 15px; border-radius: 6px; font-size: 12px; font-weight: bold; display: inline-block;">
            Open Zivic Nexus Staff Portal
          </a>
        </p>
      </div>
    </div>
  `

  return sendEmail({
    to: recipients,
    subject: `[Offboarding ${params.offboardingCode}] Separation Clearances, Mandatory KT & F&F Schedule`,
    html,
  })
}
