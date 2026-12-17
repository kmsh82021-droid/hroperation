import { NextResponse, type NextRequest } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { getSupabase2Admin } from '@/lib/supabase/admin2'
import { getServerAccessContext } from '@/lib/rbac-server'
import { hasPermission, isFounderEmail } from '@/lib/rbac'
import {
  computeMonthlyPayroll,
  deriveWeeklyOffDays,
  getIstDateString,
  round2,
} from '@/lib/payroll'
import { computeStatutoryCompensation } from '@/lib/statutory-india'
import { fetchBankHolidays } from '@/lib/helpers'

export const dynamic = 'force-dynamic'

function csvEscape(val: unknown): string {
  const s = String(val ?? '')
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`
  }
  return s
}

export async function GET(request: NextRequest) {
  const caller = await getServerAccessContext()
  if (!caller) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const canExport =
    ['founder', 'admin', 'director', 'hr_admin', 'accounts'].includes(caller.access.accessLevel) ||
    isFounderEmail(caller.email) ||
    hasPermission(caller.access, 'export_reports')

  if (!canExport) {
    return NextResponse.json(
      { error: 'Not authorized to export statutory wage & muster roll registers.' },
      { status: 403 }
    )
  }

  const url = new URL(request.url)
  const todayIst = getIstDateString()
  const rawMonth =
    url.searchParams.get('month')?.trim() ||
    url.searchParams.get('from')?.trim()?.slice(0, 7) ||
    todayIst.slice(0, 7)

  const [yStr, mStr] = /^\d{4}-\d{2}$/.test(rawMonth)
    ? rawMonth.split('-')
    : todayIst.slice(0, 7).split('-')
  const year = Number(yStr)
  const month = Number(mStr)
  const monthStart = `${yStr}-${mStr}-01`
  const lastDay = new Date(year, month, 0).getDate()
  const monthEnd = `${yStr}-${mStr}-${String(lastDay).padStart(2, '0')}`
  const cutoffDate = monthEnd < todayIst ? monthEnd : todayIst

  const sb2 = getSupabase2Admin()

  const [{ data: profiles }, assignmentsRes, { data: attRows }, { data: leaveRows }, { data: wfhRows }] =
    await Promise.all([
      supabaseAdmin
        .from('user_profiles')
        .select('id, email, full_name, display_name, is_active')
        .eq('is_active', true)
        .order('full_name'),
      sb2
        ? sb2
            .from('employee_job_assignments')
            .select('*')
            .order('updated_at', { ascending: false })
        : Promise.resolve({ data: [] }),
      supabaseAdmin
        .from('attendance')
        .select('user_id, work_date, clock_in, clock_out, break_start, break_end, total_hours, status, notes')
        .gte('work_date', monthStart)
        .lte('work_date', monthEnd),
      (supabaseAdmin as any)
        .from('leave_requests')
        .select('id, user_id, start_date, end_date, leave_type, day_type, days_count, status')
        .gte('end_date', monthStart)
        .lte('start_date', monthEnd),
      (supabaseAdmin as any)
        .from('wfh_records')
        .select('user_id, wfh_date, wfh_type')
        .gte('wfh_date', monthStart)
        .lte('wfh_date', monthEnd),
    ])

  const activeProfiles = (profiles ?? []) as Array<{
    id: string
    email: string
    full_name: string | null
    display_name: string | null
  }>
  const headcount = activeProfiles.length

  const assignByEmail = new Map<string, any>()
  for (const a of (assignmentsRes?.data ?? []) as any[]) {
    const em = String(a.employee_email || '').toLowerCase()
    if (em && !assignByEmail.has(em)) {
      assignByEmail.set(em, a)
    }
  }

  const attByUser = new Map<string, any[]>()
  for (const r of (attRows ?? []) as any[]) {
    if (!attByUser.has(r.user_id)) attByUser.set(r.user_id, [])
    attByUser.get(r.user_id)!.push(r)
  }

  const leavesByUser = new Map<string, any[]>()
  for (const r of (leaveRows ?? []) as any[]) {
    if (!leavesByUser.has(r.user_id)) leavesByUser.set(r.user_id, [])
    leavesByUser.get(r.user_id)!.push(r)
  }

  const wfhByUser = new Map<string, any[]>()
  for (const r of (wfhRows ?? []) as any[]) {
    if (!wfhByUser.has(r.user_id)) wfhByUser.set(r.user_id, [])
    wfhByUser.get(r.user_id)!.push(r)
  }

  const headers = [
    'Register Month',
    'Employee Name',
    'Official Email',
    'Role / Designation',
    'Engagement Track',
    'Joining Date',
    'Standard Working Days/Mo',
    'Full Present Days',
    'Partial Present Days',
    'Approved Paid Leave Days',
    'Absent / LOP Days',
    'Verified Hours Worked',
    'Contracted Gross Monthly (INR)',
    'Basic + DA >=50% Base (INR)',
    'HRA (INR)',
    'Special Allowance (INR)',
    'Earned Gross Wages (INR)',
    'EPF Applicable (>=20 Staff)',
    'EPF Employee 12% (INR)',
    'EPF Employer 3.67% + EPS 8.33% (INR)',
    'ESIC Applicable (Contracted <=21k)',
    'ESIC Employee 0.75% (INR)',
    'ESIC Employer 3.25% (INR)',
    'Professional Tax (INR)',
    'TDS u/s 392 (INR)',
    'Net Payable Wages (INR)',
  ]

  const lines = [headers.map(csvEscape).join(',')]

  const publicHolidays = await fetchBankHolidays()

  for (const p of activeProfiles) {
    const assign = assignByEmail.get(p.email.toLowerCase()) ?? null
    const grossContract = Number(assign?.monthly_salary ?? assign?.stipend_amount ?? 0)
    const workDaysMo = Number(assign?.working_days_per_month ?? 26) || 26
    const targetHrs = Number(assign?.daily_target_hours ?? 9) || 9
    const roleTitle = assign?.role_title || (isFounderEmail(p.email) ? 'Founder & Proprietor' : 'Staff')
    const isIntern =
      String(assign?.track || '').toLowerCase() === 'internship' || /intern/i.test(String(roleTitle))
    const joinedDate = assign?.joined_date || ''

    const userAtt = attByUser.get(p.id) ?? []
    const verifiedHours = round2(
      userAtt.reduce((s, r) => s + (Number(r.total_hours) || 0), 0)
    )

    const payroll = computeMonthlyPayroll({
      year,
      month,
      today: cutoffDate,
      monthlySalary: grossContract,
      dailyTargetHours: targetHrs,
      workingDaysPerMonth: workDaysMo,
      weeklyOffDays: deriveWeeklyOffDays(workDaysMo, assign?.work_timings),
      joinedDate: joinedDate || null,
      attendanceRecords: userAtt,
      leaveRequests: leavesByUser.get(p.id) ?? [],
      wfhRecords: wfhByUser.get(p.id) ?? [],
      publicHolidays,
    })

    const earnedGross = round2(payroll.summary.totalEarnedPay)
    const tenureYears =
      joinedDate && /^\d{4}-\d{2}-\d{2}$/.test(joinedDate)
        ? Math.max(
            0,
            (Date.parse(`${cutoffDate}T00:00:00Z`) - Date.parse(`${joinedDate}T00:00:00Z`)) /
              (365.25 * 86_400_000)
          )
        : 0

    const statContract = computeStatutoryCompensation({
      grossMonthlyInr: grossContract,
      contractedGrossMonthlyInr: grossContract,
      activeCompanyHeadcount: headcount,
      tenureYears,
      month1to12: month,
      isInternship: isIntern,
    })
    const statEarned = computeStatutoryCompensation({
      grossMonthlyInr: earnedGross,
      contractedGrossMonthlyInr: grossContract,
      activeCompanyHeadcount: headcount,
      tenureYears,
      month1to12: month,
      isInternship: isIntern,
    })

    const row = [
      `${yStr}-${mStr}`,
      p.display_name || p.full_name || p.email,
      p.email,
      roleTitle,
      isIntern ? 'Internship' : 'Full-Time',
      joinedDate,
      workDaysMo,
      payroll.summary.fullDaysCompleted,
      payroll.summary.partialDaysCount,
      payroll.summary.approvedPaidLeaveDays,
      payroll.summary.absentDays,
      verifiedHours,
      statContract.grossMonthlyInr,
      statEarned.basicPlusDaInr,
      statEarned.hraInr,
      statEarned.specialAllowanceInr,
      earnedGross,
      statEarned.epfApplicable ? 'YES' : 'NO',
      statEarned.epfEmployeeInr,
      statEarned.epfEmployerInr + statEarned.epsEmployerInr,
      statEarned.esicApplicable ? 'YES' : 'NO',
      statEarned.esicEmployeeInr,
      statEarned.esicEmployerInr,
      statEarned.professionalTaxInr,
      statEarned.tdsMonthlyInr,
      statEarned.netTakeHomeEstimateInr,
    ]
    lines.push(row.map(csvEscape).join(','))
  }

  const csvBody = `\uFEFF${lines.join('\r\n')}\r\n`
  return new NextResponse(csvBody, {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="ZivicNexus_Statutory_Wage_Muster_Register_${yStr}-${mStr}.csv"`,
      'Cache-Control': 'no-store',
    },
  })
}
