import { NextResponse, type NextRequest } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { getSupabase2Admin } from '@/lib/supabase/admin2'
import { getServerAccessContext, resolveTargetUserAccess } from '@/lib/rbac-server'
import { canViewTargetCompensation, isFounderEmail } from '@/lib/rbac'
import {
  computeMonthlyPayroll,
  deriveWeeklyOffDays,
  getIstDateString,
  round2,
} from '@/lib/payroll'
import { computeStatutoryCompensation } from '@/lib/statutory-india'
import {
  getEmployeeStatutoryProfile,
  getEmployeeTaxDeclaration,
  maskBankAccount,
  maskPan,
} from '@/lib/statutory-profile-mongo'
import { generatePayslipPdfBuffer } from '@/lib/payslip-pdf'
import { fetchBankHolidays } from '@/lib/helpers'

export const dynamic = 'force-dynamic'

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
]

export async function GET(request: NextRequest) {
  const caller = await getServerAccessContext()
  if (!caller) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const url = new URL(request.url)
  const todayIst = getIstDateString()
  const rawMonth = url.searchParams.get('month')?.trim() || todayIst.slice(0, 7)
  const [yStr, mStr] = /^\d{4}-\d{2}$/.test(rawMonth)
    ? rawMonth.split('-')
    : todayIst.slice(0, 7).split('-')
  const year = Number(yStr)
  const month = Number(mStr)
  const monthStart = `${yStr}-${mStr}-01`
  const lastDay = new Date(year, month, 0).getDate()
  const monthEnd = `${yStr}-${mStr}-${String(lastDay).padStart(2, '0')}`
  const cutoffDate = monthEnd < todayIst ? monthEnd : todayIst

  const targetUserId = url.searchParams.get('userId')?.trim() || caller.userId
  const isSelf = targetUserId === caller.userId

  const { data: profile } = await supabaseAdmin
    .from('user_profiles')
    .select('id, email, full_name, display_name, department_id')
    .eq('id', targetUserId)
    .maybeSingle()

  if (!profile) {
    return NextResponse.json({ error: 'Employee not found.' }, { status: 404 })
  }

  if (!isSelf) {
    const targetAccess = await resolveTargetUserAccess(targetUserId, profile.email)
    const allowed = canViewTargetCompensation({
      actor: caller.access,
      targetLevel: targetAccess.access.accessLevel,
      isSelf: false,
    })
    if (!allowed) {
      return NextResponse.json({ error: 'Not authorized to download this payslip.' }, { status: 403 })
    }
  }

  const sb2 = getSupabase2Admin()
  const fyStartYear = month >= 4 ? year : year - 1
  const fy = `${fyStartYear}-${String((fyStartYear + 1) % 100).padStart(2, '0')}`

  const [
    assignRes,
    attRes,
    leavesRes,
    wfhRes,
    balRes,
    deptRes,
    headcountRes,
    statProfile,
    taxDecl,
  ] = await Promise.all([
    sb2
      ? sb2
          .from('employee_job_assignments')
          .select('*')
          .eq('employee_email', profile.email)
          .order('updated_at', { ascending: false })
          .limit(1)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    supabaseAdmin
      .from('attendance')
      .select('work_date, clock_in, clock_out, break_start, break_end, total_hours, status, notes')
      .eq('user_id', targetUserId)
      .gte('work_date', monthStart)
      .lte('work_date', monthEnd),
    (supabaseAdmin as any)
      .from('leave_requests')
      .select('id, start_date, end_date, leave_type, day_type, days_count, status')
      .eq('user_id', targetUserId)
      .gte('end_date', monthStart)
      .lte('start_date', monthEnd),
    (supabaseAdmin as any)
      .from('wfh_records')
      .select('wfh_date, wfh_type')
      .eq('user_id', targetUserId)
      .gte('wfh_date', monthStart)
      .lte('wfh_date', monthEnd),
    supabaseAdmin
      .from('leave_balances')
      .select('leave_type, total, used')
      .eq('user_id', targetUserId)
      .eq('year', year),
    profile.department_id
      ? supabaseAdmin.from('departments').select('name').eq('id', profile.department_id).maybeSingle()
      : Promise.resolve({ data: null }),
    supabaseAdmin
      .from('user_profiles')
      .select('id', { count: 'exact', head: true })
      .eq('is_active', true),
    getEmployeeStatutoryProfile(targetUserId),
    getEmployeeTaxDeclaration(targetUserId, fy),
  ])

  const assign: any = assignRes?.data ?? null
  const grossContract = Number(assign?.monthly_salary ?? assign?.stipend_amount ?? 0)
  const workDaysMo = Number(assign?.working_days_per_month ?? 26) || 26
  const targetHrs = Number(assign?.daily_target_hours ?? 9) || 9
  const roleTitle = assign?.role_title || (isFounderEmail(profile.email) ? 'Founder & Proprietor' : 'Staff')
  const isIntern =
    String(assign?.track || '').toLowerCase() === 'internship' || /intern/i.test(String(roleTitle))
  const joinedDate = assign?.joined_date || ''
  const publicHolidays = await fetchBankHolidays()

  const payroll = computeMonthlyPayroll({
    year,
    month,
    today: cutoffDate,
    monthlySalary: grossContract,
    dailyTargetHours: targetHrs,
    workingDaysPerMonth: workDaysMo,
    weeklyOffDays: deriveWeeklyOffDays(workDaysMo, assign?.work_timings),
    joinedDate: joinedDate || null,
    attendanceRecords: (attRes.data ?? []) as any[],
    leaveRequests: (leavesRes.data ?? []) as any[],
    wfhRecords: (wfhRes.data ?? []) as any[],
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

  const oldRegimeDeductionsAnnualInr = taxDecl
    ? (taxDecl.hra_rent_annual_inr || 0) +
      (taxDecl.sec_80c_inr || 0) +
      (taxDecl.sec_80d_inr || 0) +
      (taxDecl.home_loan_interest_inr || 0) +
      (taxDecl.other_exemptions_inr || 0)
    : 0

  const statutory = computeStatutoryCompensation({
    grossMonthlyInr: earnedGross,
    contractedGrossMonthlyInr: grossContract,
    activeCompanyHeadcount: headcountRes.count ?? 1,
    tenureYears,
    workState: statProfile?.work_state || 'Uttar Pradesh',
    month1to12: month,
    taxRegime: taxDecl?.tax_regime || 'new',
    oldRegimeDeductionsAnnualInr,
    panProvided: Boolean(statProfile?.pan_number),
    isInternship: isIntern,
  })

  const leaveBalanceDays = round2(
    ((balRes.data ?? []) as Array<{ total: number; used: number }>).reduce(
      (sum, b) => sum + Math.max(0, Number(b.total || 0) - Number(b.used || 0)),
      0
    )
  )

  const empName = profile.display_name || profile.full_name || profile.email
  const paidDays = round2(
    payroll.summary.fullDaysCompleted +
      payroll.summary.partialDaysCount +
      payroll.summary.approvedPaidLeaveDays
  )

  const pdfBuffer = await generatePayslipPdfBuffer({
    monthLabel: `${MONTH_NAMES[month - 1] || mStr} ${year}`,
    monthKey: `${yStr}-${mStr}`,
    issueDate: todayIst,
    employeeName: empName,
    employeeEmail: profile.email,
    employeeCode: assign?.employee_id || targetUserId.slice(0, 8).toUpperCase(),
    designation: roleTitle,
    department: (deptRes.data as any)?.name || 'General',
    joinedDate: joinedDate || '—',
    fatherSpouseName: statProfile?.father_spouse_name || '—',
    panMasked: maskPan(statProfile?.pan_number),
    uanNumber: statProfile?.uan_number || 'N/A',
    esicNumber: statProfile?.esic_ip_number || 'N/A',
    bankName: statProfile?.bank_name || '—',
    bankAccountMasked: maskBankAccount(statProfile?.bank_account_number),
    ifscCode: statProfile?.ifsc_code || '—',
    workState: statProfile?.work_state || 'Uttar Pradesh',
    monthDays: lastDay,
    paidDays,
    lopDays: payroll.summary.absentDays,
    leaveBalanceDays,
    statutory,
  })

  const safeName = empName.replace(/[^a-zA-Z0-9_-]+/g, '_')
  return new NextResponse(new Uint8Array(pdfBuffer), {
    status: 200,
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="ZivicNexus_Payslip_${yStr}-${mStr}_${safeName}.pdf"`,
      'Cache-Control': 'no-store',
    },
  })
}
