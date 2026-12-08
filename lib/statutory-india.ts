// ============================================================
// 2026 Indian Statutory Payroll & Social Security Engine
// (Code on Wages 2019 §2(y) & §50, Social Security Code 2020,
//  IR Code 2020 Retrenchment, UP Shops Act 1962)
// Pure isomorphic module — 100% unit-testable.
// ============================================================

export interface StatutoryBreakdown {
  grossMonthlyInr: number
  basicPlusDaInr: number // Enforced >= 50% of gross per Code on Wages §2(y)
  allowancesInr: number
  epfApplicable: boolean
  epfEmployeeInr: number // 12% of Basic (capped at ₹15,000 wage ceiling by default)
  epfEmployerInr: number // 12% of Basic
  esicApplicable: boolean
  esicEmployeeInr: number // 0.75% of Gross (if headcount >= 10 and Gross <= ₹21,000)
  esicEmployerInr: number // 3.25% of Gross
  netTakeHomeEstimateInr: number
  gratuityEligible: boolean
  estimatedGratuityInr: number
  retrenchmentCompensationInr: number
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100
}

export function computeStatutoryCompensation(params: {
  grossMonthlyInr: number
  activeCompanyHeadcount: number
  tenureYears: number
  isFixedTerm?: boolean
  isInternship?: boolean
  isRetrenchment?: boolean
}): StatutoryBreakdown {
  const gross = Math.max(0, round2(params.grossMonthlyInr))
  // Code on Wages 2019 §2(y): Basic + DA must be >= 50% of total remuneration
  const basic = round2(gross * 0.5)
  const allowances = round2(gross - basic)

  const epfApplicable = !params.isInternship && params.activeCompanyHeadcount >= 20 && gross > 0
  const epfWageBase = Math.min(basic, 15000)
  const epfEmployeeInr = epfApplicable ? Math.round(epfWageBase * 0.12) : 0
  const epfEmployerInr = epfApplicable ? Math.round(epfWageBase * 0.12) : 0

  const esicApplicable =
    !params.isInternship &&
    params.activeCompanyHeadcount >= 10 &&
    gross > 0 &&
    gross <= 21000
  const esicEmployeeInr = esicApplicable ? Math.ceil(gross * 0.0075) : 0
  const esicEmployerInr = esicApplicable ? Math.ceil(gross * 0.0325) : 0

  // Social Security Code 2020: Gratuity at >= 5 yrs permanent OR >= 1 yr Fixed-Term (15/26 * Basic * years)
  const minGratuityYears = params.isFixedTerm ? 1 : 5
  const gratuityEligible =
    !params.isInternship &&
    params.activeCompanyHeadcount >= 10 &&
    params.tenureYears >= minGratuityYears
  const completedYears = Math.floor(params.tenureYears + (params.tenureYears % 1 > 0.5 ? 1 : 0))
  const estimatedGratuityInr = gratuityEligible
    ? Math.round((basic * 15 * Math.max(1, completedYears)) / 26)
    : 0

  // IR Code 2020: Retrenchment after >= 1 yr continuous service = 15 days average pay per completed year
  const retrenchmentCompensationInr =
    !params.isInternship && params.isRetrenchment && params.tenureYears >= 1
      ? Math.round((gross / 26) * 15 * Math.max(1, completedYears))
      : 0

  return {
    grossMonthlyInr: gross,
    basicPlusDaInr: basic,
    allowancesInr: allowances,
    epfApplicable,
    epfEmployeeInr,
    epfEmployerInr,
    esicApplicable,
    esicEmployeeInr,
    esicEmployerInr,
    netTakeHomeEstimateInr: Math.max(0, round2(gross - epfEmployeeInr - esicEmployeeInr)),
    gratuityEligible,
    estimatedGratuityInr,
    retrenchmentCompensationInr,
  }
}
