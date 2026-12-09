import { NextResponse, type NextRequest } from 'next/server'
import { getServerAccessContext } from '@/lib/rbac-server'
import { supabaseAdmin } from '@/lib/supabase/admin'
import {
  createPipRecord,
  evaluatePipEligibility,
  listPipRecords,
  updatePipStatus,
  type PipMonthSnapshot,
  type PipStatus,
} from '@/lib/pip-mongo'
import { sendEmail } from '@/lib/email'
import { escapeHtml } from '@/lib/security-utils'

export const dynamic = 'force-dynamic'

const HR_ADMIN_LEVELS = new Set(['founder', 'admin', 'director', 'hr_admin'])

export async function GET() {
  const caller = await getServerAccessContext()
  if (!caller) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const isHrAdmin = HR_ADMIN_LEVELS.has(caller.access.accessLevel)
  const records = await listPipRecords({
    all: isHrAdmin,
    userId: caller.userId,
    managerId: caller.userId,
  })
  return NextResponse.json({ records, canManageAll: isHrAdmin })
}

export async function POST(request: NextRequest) {
  const caller = await getServerAccessContext()
  if (!caller) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = (await request.json().catch(() => ({}))) as {
    user_id?: string
    qualifying_months?: PipMonthSnapshot[]
    goals?: string
    start_date?: string
    end_date?: string
  }

  const targetUserId = String(body.user_id || '').trim()
  const goals = String(body.goals || '').trim()
  const startDate = String(body.start_date || new Date().toISOString().slice(0, 10)).trim()
  const endDate = String(body.end_date || '').trim()

  if (!targetUserId || goals.length < 15 || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
    return NextResponse.json(
      { error: 'user_id, goals (min 15 chars), and end_date (YYYY-MM-DD) are required.' },
      { status: 400 }
    )
  }

  const { data: targetProfile } = await supabaseAdmin
    .from('user_profiles')
    .select('id, full_name, email')
    .eq('id', targetUserId)
    .maybeSingle()

  if (!targetProfile) {
    return NextResponse.json({ error: 'Target employee not found.' }, { status: 404 })
  }

  const isHrAdmin = HR_ADMIN_LEVELS.has(caller.access.accessLevel)
  const isManagerTier = caller.access.accessLevel === 'manager'
  if (!isHrAdmin && !isManagerTier) {
    return NextResponse.json(
      { error: 'Only a Reporting Manager or HR/Admin can initiate a PIP.' },
      { status: 403 }
    )
  }

  // HARD GUARDRAIL: Block PIP if efficiency is NOT < 60% for 3 continuous months
  const months = Array.isArray(body.qualifying_months) ? body.qualifying_months : []
  const eligibility = evaluatePipEligibility(months)
  if (!eligibility.eligible) {
    return NextResponse.json(
      {
        error: eligibility.reason,
        eligible: false,
        qualifyingMonths: eligibility.qualifyingMonths,
      },
      { status: 403 }
    )
  }

  const record = await createPipRecord({
    userId: targetProfile.id,
    employeeName: targetProfile.full_name || targetProfile.email || 'Employee',
    employeeEmail: targetProfile.email || '',
    managerId: caller.userId,
    initiatedById: caller.userId,
    initiatedByName: caller.displayName,
    qualifyingMonths: eligibility.qualifyingMonths,
    goals,
    startDate,
    endDate,
  })

  if (targetProfile.email) {
    try {
      const mSummary = eligibility.qualifyingMonths
        .map((m) => `${m.month}: ${m.efficiencyPct}%`)
        .join(' | ')
      await sendEmail({
        to: targetProfile.email,
        subject: `Performance Improvement Plan (PIP) Notice — Zivic Nexus`,
        html: `
          <div style="font-family:Segoe UI,Arial,sans-serif;max-width:600px;margin:0 auto;color:#111827;line-height:1.6;">
            <div style="background:#0f172a;color:#fff;padding:18px 22px;border-radius:10px 10px 0 0;">
              <h2 style="margin:0;font-size:17px;">Zivic Nexus — Performance Improvement Plan (PIP)</h2>
            </div>
            <div style="border:1px solid #e5e7eb;border-top:none;padding:22px;border-radius:0 0 10px 10px;">
              <p>Dear <strong>${escapeHtml(record.employee_name)}</strong>,</p>
              <p>Because your recorded monthly efficiency remained below <strong>60%</strong> for 3 consecutive months (<strong>${escapeHtml(mSummary)}</strong>), you have been placed on a formal Performance Improvement Plan (PIP) from <strong>${escapeHtml(startDate)}</strong> to <strong>${escapeHtml(endDate)}</strong>.</p>
              <p><strong>PIP Goals &amp; Expectations:</strong><br/>${escapeHtml(goals)}</p>
              <p>Initiated by: ${escapeHtml(caller.displayName)}</p>
            </div>
          </div>
        `,
      })
    } catch {
      // Non-fatal
    }
  }

  return NextResponse.json({ success: true, record })
}

export async function PATCH(request: NextRequest) {
  const caller = await getServerAccessContext()
  if (!caller) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = (await request.json().catch(() => ({}))) as {
    id?: string
    status?: PipStatus
    outcome_notes?: string
  }

  if (!body.id || !body.status) {
    return NextResponse.json({ error: 'id and status are required.' }, { status: 400 })
  }

  const updated = await updatePipStatus({
    id: body.id,
    status: body.status,
    outcomeNotes: body.outcome_notes ?? null,
  })
  if (!updated) return NextResponse.json({ error: 'PIP record not found.' }, { status: 404 })
  return NextResponse.json({ success: true, record: updated })
}
