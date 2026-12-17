import { supabaseAdmin } from '@/lib/supabase/admin'
import { getSupabase2Admin } from '@/lib/supabase/admin2'
import {
  computeMonthlyPayroll,
  deriveWeeklyOffDays,
  round2,
} from '@/lib/payroll'
import { addUtcDays, getWeekdayCode } from '@/lib/absconding-engine'
import { computeStatutoryCompensation } from '@/lib/statutory-india'
import { getEmployeeItAssetsFromD1, resolveItDepartmentHead } from '@/lib/it-assets-d1'
import { resolveAssignedHrPartner } from '@/lib/hierarchy-server'
import {
  createOffboardingCaseInMongo,
  type OffboardingCaseDoc,
  type OffboardingFnfSummary,
} from '@/lib/absconding-mongo'
import {
  sendItHeadOffboardingAssetCollectionEmail,
  sendSeparationOffboardingEmail,
} from '@/lib/absconding-emails'
import { fetchBankHolidays } from '@/lib/helpers'

export function addWorkingDaysSkippingSunday(isoDate: string, workingDays: number): string {
  let cursor = isoDate
  let added = 0
  while (added < workingDays) {
    cursor = addUtcDays(cursor, 1)
    if (getWeekdayCode(cursor) !== 'sun') {
      added++
    }
  }
  return cursor
}

export async function computeAutomatedFnf(params: {
  userId: string
  employeeEmail: string
  lastWorkingDay: string
  noticePayInLieuDays?: number
  noticeShortfallDeductionInr?: number
  isRetrenchment?: boolean
  includeGratuityIfEligible?: boolean
  unreturnedAssetsCount?: number
  unreturnedAssetValueInr?: number
}): Promise<{
  fnf: OffboardingFnfSummary
  roleTitle: string | null
  track: 'fulltime' | 'internship'
  joinedDate: string | null
}> {
  const {
    userId,
    employeeEmail,
    lastWorkingDay,
    noticePayInLieuDays = 0,
    noticeShortfallDeductionInr = 0,
    isRetrenchment = false,
    includeGratuityIfEligible = true,
    unreturnedAssetsCount = 0,
    unreturnedAssetValueInr = 0,
  } = params
  const sb2 = getSupabase2Admin()
  const [yStr, mStr] = lastWorkingDay.split('-')
  const year = Number(yStr)
  const month = Number(mStr)
  const monthStart = `${yStr}-${mStr}-01`

  const [assignmentRes, attRes, leavesRes, wfhRes, balRes, headcountRes] = await Promise.all([
    sb2
      ? sb2
          .from('employee_job_assignments')
          .select('*')
          .eq('employee_email', employeeEmail)
          .order('updated_at', { ascending: false })
          .limit(1)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    supabaseAdmin
      .from('attendance')
      .select('work_date, clock_in, clock_out, break_start, break_end, total_hours, status, notes')
      .eq('user_id', userId)
      .gte('work_date', monthStart)
      .lte('work_date', lastWorkingDay),
    (supabaseAdmin as any)
      .from('leave_requests')
      .select('id, start_date, end_date, leave_type, day_type, days_count, status')
      .eq('user_id', userId)
      .gte('end_date', monthStart)
      .lte('start_date', lastWorkingDay),
    (supabaseAdmin as any)
      .from('wfh_records')
      .select('wfh_date, wfh_type')
      .eq('user_id', userId)
      .gte('wfh_date', monthStart)
      .lte('wfh_date', lastWorkingDay),
    supabaseAdmin
      .from('leave_balances')
      .select('leave_type, total, used')
      .eq('user_id', userId)
      .eq('year', year),
    supabaseAdmin
      .from('user_profiles')
      .select('id', { count: 'exact', head: true })
      .eq('is_active', true),
  ])

  const assignment: any = assignmentRes?.data ?? null
  const monthlySalary = Number(assignment?.monthly_salary ?? assignment?.stipend_amount ?? 0)
  const workingDaysPerMonth = Number(assignment?.working_days_per_month ?? 26) || 26
  const dailyRate = workingDaysPerMonth > 0 ? round2(monthlySalary / workingDaysPerMonth) : 0
  const roleTitle: string | null = assignment?.role_title ?? null
  const track: 'fulltime' | 'internship' =
    String(assignment?.track || '').toLowerCase() === 'internship' ||
    /intern/i.test(String(roleTitle || ''))
      ? 'internship'
      : 'fulltime'
  const joinedDate: string | null = assignment?.joined_date ?? null

  let earnedWagesInr = 0
  let workedDaysCurrentMonth = 0

  if (monthlySalary > 0) {
    const publicHolidays = await fetchBankHolidays()
    const payroll = computeMonthlyPayroll({
      year,
      month,
      today: lastWorkingDay,
      monthlySalary,
      dailyTargetHours: Number(assignment?.daily_target_hours ?? 9) || 9,
      workingDaysPerMonth,
      weeklyOffDays: deriveWeeklyOffDays(workingDaysPerMonth, assignment?.work_timings),
      joinedDate,
      attendanceRecords: (attRes.data ?? []) as any[],
      leaveRequests: (leavesRes.data ?? []) as any[],
      wfhRecords: (wfhRes.data ?? []) as any[],
      publicHolidays,
    })
    earnedWagesInr = round2(payroll.summary.totalEarnedPay)
    workedDaysCurrentMonth = round2(
      payroll.summary.fullDaysCompleted + payroll.summary.partialDaysCount
    )
  }

  const annualBal = (balRes.data ?? []).find((b: any) => b.leave_type === 'annual') as
    | { total: number; used: number }
    | undefined
  const unavailedEarnedLeaveDays = annualBal
    ? Math.max(0, round2(Number(annualBal.total ?? 0) - Number(annualBal.used ?? 0)))
    : 0
  const leaveEncashmentInr = round2(unavailedEarnedLeaveDays * dailyRate)

  const tenureYears =
    joinedDate && /^\d{4}-\d{2}-\d{2}$/.test(joinedDate)
      ? Math.max(
          0,
          (Date.parse(`${lastWorkingDay}T00:00:00Z`) - Date.parse(`${joinedDate}T00:00:00Z`)) /
            (365.25 * 86_400_000)
        )
      : 0

  const stat = computeStatutoryCompensation({
    grossMonthlyInr: monthlySalary,
    activeCompanyHeadcount: headcountRes.count ?? 1,
    tenureYears,
    isInternship: track === 'internship',
    isRetrenchment,
  })

  const noticePayInLieuInr = round2(Math.max(0, noticePayInLieuDays) * dailyRate)
  const retrenchmentCompensationInr = isRetrenchment ? stat.retrenchmentCompensationInr : 0
  const gratuityInr = includeGratuityIfEligible ? stat.estimatedGratuityInr : 0

  // Legal cap on employee notice shortfall deduction: max 15 days' wages (UP Shops Act §20)
  const maxShortfallCap = round2(15 * dailyRate)
  const safeShortfall = Math.min(Math.max(0, round2(noticeShortfallDeductionInr)), maxShortfallCap)
  const safeAssetValue = Math.max(0, round2(unreturnedAssetValueInr))

  const totalCredits = round2(
    earnedWagesInr +
      leaveEncashmentInr +
      noticePayInLieuInr +
      retrenchmentCompensationInr +
      gratuityInr
  )
  const totalDeductions = round2(safeShortfall + safeAssetValue)
  const netPayableInr = Math.max(0, round2(totalCredits - totalDeductions))
  const recoveryBalanceInr = Math.max(0, round2(totalDeductions - totalCredits))

  return {
    roleTitle,
    track,
    joinedDate,
    fnf: {
      monthly_salary_inr: round2(monthlySalary),
      working_days_per_month: workingDaysPerMonth,
      daily_rate_inr: dailyRate,
      worked_days_current_month: workedDaysCurrentMonth,
      earned_wages_inr: earnedWagesInr,
      unavailed_earned_leave_days: unavailedEarnedLeaveDays,
      leave_encashment_inr: leaveEncashmentInr,
      notice_pay_in_lieu_inr: noticePayInLieuInr,
      retrenchment_compensation_inr: retrenchmentCompensationInr,
      gratuity_inr: gratuityInr,
      notice_shortfall_deduction_inr: safeShortfall,
      unreturned_assets_count: unreturnedAssetsCount,
      unreturned_asset_value_inr: safeAssetValue,
      unreturned_asset_deduction_inr: safeAssetValue,
      other_deductions_inr: 0,
      net_payable_inr: netPayableInr,
      recovery_balance_inr: recoveryBalanceInr,
      fnf_status: 'calculated',
      fnf_paid_at: null,
      fnf_payout_ref: null,
    },
  }
}

export async function initiateUnifiedOffboardingPipeline(params: {
  misconductCaseId?: string | null
  userId: string
  employeeName: string
  employeeEmail: string
  personalEmail?: string | null
  departmentName: string | null
  managerId: string | null
  managerName: string | null
  actorUserId: string
  actorDisplayName: string
  separationType:
    | 'absconding_misconduct'
    | 'termination'
    | 'resignation'
    | 'retrenchment'
    | 'probation_exit'
  lastWorkingDay: string
  assetReturnDeadline?: string
  ktDeadline?: string
  assignedAssetsNoteOverride?: string
  noticePayInLieuDays?: number
  noticeShortfallDeductionInr?: number
  isRetrenchment?: boolean
  includeGratuityIfEligible?: boolean
  sendGenericOffboardingEmail?: boolean
}): Promise<{
  offboarding: OffboardingCaseDoc
  unreturnedAssets: Array<{ title: string; description?: string; cost_inr: number; issued_date?: string }>
  unreturnedAssetValueInr: number
}> {
  const assetReturnDeadline =
    params.assetReturnDeadline?.trim() || addUtcDays(params.lastWorkingDay, 2)
  const ktDeadline = params.ktDeadline?.trim() || params.lastWorkingDay
  const fnfLegalDeadline = addWorkingDaysSkippingSunday(params.lastWorkingDay, 2)

  const d1Assets = await getEmployeeItAssetsFromD1(params.userId).catch(() => null)
  const unreturnedAssets = (d1Assets?.assets ?? []).filter((a) => !a.returned)
  const unreturnedAssetValueInr = round2(
    unreturnedAssets.reduce((sum, a) => sum + (Number(a.cost_inr) || 0), 0)
  )
  const autoAssetsText =
    unreturnedAssets.length > 0
      ? unreturnedAssets
          .map(
            (a) =>
              `${a.title}${a.description ? ` (${a.description})` : ''} — ₹${Math.round(
                a.cost_inr || 0
              ).toLocaleString('en-IN')}`
          )
          .join('; ')
      : d1Assets
      ? '0 Company IT Assets Assigned'
      : 'Company ID card and all company files/credentials'

  const assignedAssetsNote = params.assignedAssetsNoteOverride?.trim() || autoAssetsText

  const { fnf, roleTitle, track, joinedDate } = await computeAutomatedFnf({
    userId: params.userId,
    employeeEmail: params.employeeEmail,
    lastWorkingDay: params.lastWorkingDay,
    noticePayInLieuDays: params.noticePayInLieuDays,
    noticeShortfallDeductionInr: params.noticeShortfallDeductionInr,
    isRetrenchment: params.isRetrenchment,
    includeGratuityIfEligible: params.includeGratuityIfEligible,
    unreturnedAssetsCount: unreturnedAssets.length,
    unreturnedAssetValueInr,
  })

  const assignedHr = await resolveAssignedHrPartner(params.userId)
  const offboarding = await createOffboardingCaseInMongo({
    misconductCaseId: params.misconductCaseId ?? null,
    userId: params.userId,
    employeeName: params.employeeName,
    employeeEmail: params.employeeEmail,
    roleTitle,
    track,
    joinedDate,
    departmentName: params.departmentName,
    managerId: params.managerId,
    managerName: params.managerName,
    assignedHrId: assignedHr?.id ?? params.actorUserId,
    assignedHrName: assignedHr?.name ?? params.actorDisplayName,
    separationType: params.separationType,
    lastWorkingDay: params.lastWorkingDay,
    assetReturnDeadline,
    ktDeadline,
    fnfLegalDeadline,
    assignedAssetsNote,
    fnf,
  })

  if (unreturnedAssets.length > 0) {
    try {
      const itHead = await resolveItDepartmentHead()
      if (itHead?.email) {
        await sendItHeadOffboardingAssetCollectionEmail({
          itHeadEmail: itHead.email,
          itHeadName: itHead.name,
          employeeName: params.employeeName,
          employeeEmail: params.employeeEmail,
          departmentName: params.departmentName,
          offboardingCode: offboarding.offboarding_code,
          terminationDate: params.lastWorkingDay,
          assetReturnDeadline,
          unreturnedAssets,
          totalAssetValueInr: unreturnedAssetValueInr,
        }).catch(() => {})
      }
    } catch {
      // Non-fatal
    }
  }

  if (params.sendGenericOffboardingEmail) {
    await sendSeparationOffboardingEmail({
      employeeEmail: params.employeeEmail,
      personalEmail: params.personalEmail,
      employeeName: params.employeeName,
      offboardingCode: offboarding.offboarding_code,
      separationType: params.separationType,
      lastWorkingDay: params.lastWorkingDay,
      assetReturnDeadline,
      ktDeadline,
      fnfLegalDeadline,
      assignedAssetsNote,
      netPayableInr: fnf.net_payable_inr,
      noticePayInLieuInr: fnf.notice_pay_in_lieu_inr,
      retrenchmentCompensationInr: fnf.retrenchment_compensation_inr,
    }).catch(() => {})
  }

  return { offboarding, unreturnedAssets, unreturnedAssetValueInr }
}
