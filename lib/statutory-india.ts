// ============================================================
// 2026 Indian Statutory Payroll, Tax (§392) & Social Security Engine
// - Code on Wages, 2019 §2(y) (50% Basic+DA rule) & §50
// - Code on Social Security, 2020 + Notification S.O. 5109(E) (17 Sep 2026):
//     EPF Wage Ceiling = ₹25,000/month (mandatory at headcount >= 20)
//     ESIC Wage Ceiling = ₹21,000/month on CONTRACTED gross (headcount >= 10)
// - Income-tax Act, 2025 §392 (TY 2026-27): New Regime (default) vs Old Regime
// - State Professional Tax (PT): ₹0 in Uttar Pradesh; state slabs elsewhere
// Pure isomorphic module — 100% unit-testable (zero DB imports).
// ============================================================

function readEnvNum(key: string, fallback: number): number {
  if (typeof process === 'undefined' || !process.env) return fallback
  const raw = process.env[key]?.trim()
  if (!raw) return fallback
  const n = Number(raw)
  return Number.isFinite(n) && n >= 0 ? n : fallback
}

function readEnvSlabs(
  key: string,
  fallback: Array<[number, number, number]>
): Array<[number, number, number]> {
  if (typeof process === 'undefined' || !process.env) return fallback
  const raw = process.env[key]?.trim()
  if (!raw) return fallback
  try {
    const parsed = JSON.parse(raw) as Array<[number, number | null, number]>
    if (!Array.isArray(parsed) || parsed.length === 0) return fallback
    return parsed.map(([lo, hi, rate]) => [
      Number(lo) || 0,
      hi === null || hi === undefined ? Infinity : Number(hi),
      Number(rate) || 0,
    ])
  } catch {
    return fallback
  }
}

export const EPF_WAGE_CEILING_INR = readEnvNum('STATUTORY_EPF_WAGE_CEILING_INR', 25000)
export const ESIC_WAGE_CEILING_INR = readEnvNum('STATUTORY_ESIC_WAGE_CEILING_INR', 21000)
export const EPF_MIN_HEADCOUNT = readEnvNum('STATUTORY_EPF_MIN_HEADCOUNT', 20)
export const ESIC_MIN_HEADCOUNT = readEnvNum('STATUTORY_ESIC_MIN_HEADCOUNT', 10)

export type TaxRegime = 'new' | 'old'

export interface StatutoryBreakdown {
  // Part A: Gross Fixed/Earned Earnings
  grossMonthlyInr: number
  contractedGrossMonthlyInr: number
  basicPlusDaInr: number // Enforced >= 50% of gross per Code on Wages §2(y)
  hraInr: number
  specialAllowanceInr: number
  allowancesInr: number // hraInr + specialAllowanceInr

  // Part B: Employer Statutory Contributions (Separate from Gross -> CTC = A + B)
  epfApplicable: boolean
  epfEmployerInr: number // 3.67% of PF wages (or 12% for non-EPS)
  epsEmployerInr: number // 8.33% of PF wages capped at ₹25,000 (max ₹2,083)
  edliEmployerInr: number // 0.5% of PF wages capped at ₹25,000 (max ₹125)
  epfAdminEmployerInr: number // 0.5% of PF wages
  esicApplicable: boolean // Evaluated strictly on CONTRACTED gross <= ₹21,000
  esicEmployerInr: number // 3.25% of earned gross
  totalEmployerContribInr: number
  totalCtcMonthlyInr: number

  // Part C: Employee Statutory Deductions
  epfEmployeeInr: number // 12% of PF wages capped at ₹25,000 (max ₹3,000)
  esicEmployeeInr: number // 0.75% of earned gross
  professionalTaxInr: number // ₹0 in Uttar Pradesh; state slab elsewhere
  taxRegime: TaxRegime
  tdsMonthlyInr: number // Monthly TDS u/s 392 of Income-tax Act, 2025
  annualTaxableIncomeInr: number
  annualTaxTotalInr: number
  totalEmployeeDeductionsInr: number

  // Part D: Net Take-Home Pay (A - C)
  netTakeHomeEstimateInr: number
  netTakeHomeWords: string

  // Separation / Exit Statutory Benefits
  gratuityEligible: boolean
  estimatedGratuityInr: number
  retrenchmentCompensationInr: number
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100
}

/**
 * Converts an INR amount into Indian numbering words (Crore / Lakh / Thousand).
 */
export function numberToIndianWords(amount: number): string {
  const num = Math.round(Math.max(0, Number(amount) || 0))
  if (num === 0) return 'Zero Only'

  const ones = [
    '',
    'One',
    'Two',
    'Three',
    'Four',
    'Five',
    'Six',
    'Seven',
    'Eight',
    'Nine',
    'Ten',
    'Eleven',
    'Twelve',
    'Thirteen',
    'Fourteen',
    'Fifteen',
    'Sixteen',
    'Seventeen',
    'Eighteen',
    'Nineteen',
  ]
  const tens = [
    '',
    '',
    'Twenty',
    'Thirty',
    'Forty',
    'Fifty',
    'Sixty',
    'Seventy',
    'Eighty',
    'Ninety',
  ]

  const twoDigits = (n: number): string => {
    if (n < 20) return ones[n]
    return `${tens[Math.floor(n / 10)]}${n % 10 ? ` ${ones[n % 10]}` : ''}`
  }

  const threeDigits = (n: number): string => {
    if (n < 100) return twoDigits(n)
    return `${ones[Math.floor(n / 100)]} Hundred${n % 100 ? ` ${twoDigits(n % 100)}` : ''}`
  }

  const parts: string[] = []
  let rem = num

  const crore = Math.floor(rem / 10000000)
  if (crore > 0) {
    parts.push(`${threeDigits(crore)} Crore`)
    rem %= 10000000
  }

  const lakh = Math.floor(rem / 100000)
  if (lakh > 0) {
    parts.push(`${twoDigits(lakh)} Lakh`)
    rem %= 100000
  }

  const thousand = Math.floor(rem / 1000)
  if (thousand > 0) {
    parts.push(`${twoDigits(thousand)} Thousand`)
    rem %= 1000
  }

  if (rem > 0) {
    parts.push(threeDigits(rem))
  }

  return `${parts.join(' ').trim()} Only`
}

/**
 * Computes monthly Professional Tax (PT) by Indian work state.
 * Uttar Pradesh levies ₹0 PT.
 */
export function computeProfessionalTax(
  workState: string | null | undefined,
  earnedGrossMonthlyInr: number,
  month1to12 = 1
): number {
  const gross = Math.max(0, earnedGrossMonthlyInr)
  if (gross <= 0) return 0
  const st = String(workState || 'uttar pradesh')
    .trim()
    .toLowerCase()

  // Uttar Pradesh, Delhi, Haryana, Rajasthan, Punjab, etc. -> ₹0 PT
  if (
    !st ||
    st.includes('uttar pradesh') ||
    st === 'up' ||
    st.includes('lucknow') ||
    st.includes('delhi') ||
    st.includes('haryana') ||
    st.includes('rajasthan')
  ) {
    return 0
  }

  if (st.includes('maharashtra') || st.includes('mumbai') || st.includes('pune')) {
    if (gross <= 7500) return 0
    if (gross <= 10000) return 175
    return month1to12 === 2 ? 300 : 200
  }

  if (st.includes('karnataka') || st.includes('bengaluru') || st.includes('bangalore')) {
    return gross >= 25000 ? 200 : 0
  }

  if (st.includes('west bengal') || st.includes('kolkata')) {
    if (gross <= 10000) return 0
    if (gross <= 15000) return 110
    if (gross <= 25000) return 130
    if (gross <= 40000) return 150
    return 200
  }

  if (st.includes('telangana') || st.includes('hyderabad') || st.includes('andhra')) {
    if (gross <= 15000) return 0
    if (gross <= 20000) return 150
    return 200
  }

  if (st.includes('gujarat') || st.includes('ahmedabad')) {
    return gross >= 12000 ? 200 : 0
  }

  return 0
}

/**
 * Computes annual & monthly TDS under Income-tax Act, 2025 §392 (TY 2026-27).
 * - New Regime (Default): ₹75,000 standard deduction + §87A rebate up to ₹12,00,000
 *   taxable income (zero TDS up to ₹12,75,000/yr gross salary) + 4% Cess.
 * - Old Regime (Opt-in): ₹50,000 standard deduction + declared deductions (80C/80D/HRA/24b)
 *   + §87A rebate up to ₹5,00,000 + 4% Cess.
 */
export function computeTdsSec392(params: {
  annualGrossInr: number
  taxRegime?: TaxRegime
  oldRegimeDeductionsAnnualInr?: number
  annualProfessionalTaxInr?: number
  panProvided?: boolean
  isInternship?: boolean
}): {
  annualTaxableIncomeInr: number
  annualTaxTotalInr: number
  monthlyTdsInr: number
} {
  const annualGross = Math.max(0, round2(params.annualGrossInr))
  if (annualGross <= 0) {
    return { annualTaxableIncomeInr: 0, annualTaxTotalInr: 0, monthlyTdsInr: 0 }
  }

  const regime: TaxRegime = params.taxRegime === 'old' ? 'old' : 'new'
  let taxable = 0
  let baseTax = 0

  if (regime === 'new') {
    const newStdDed = readEnvNum('TAX_NEW_STD_DEDUCTION_INR', 75000)
    const newRebateLimit = readEnvNum('TAX_NEW_REBATE_LIMIT_INR', 1200000)
    const stdDed = params.isInternship ? 0 : newStdDed
    taxable = Math.max(0, annualGross - stdDed)

    // TY 2026-27 New Regime Slabs (overridable via TAX_NEW_SLABS_JSON)
    const slabs = readEnvSlabs('TAX_NEW_SLABS_JSON', [
      [0, 400000, 0],
      [400000, 800000, 0.05],
      [800000, 1200000, 0.1],
      [1200000, 1600000, 0.15],
      [1600000, 2000000, 0.2],
      [2000000, 2400000, 0.25],
      [2400000, Infinity, 0.3],
    ])
    for (const [lo, hi, rate] of slabs) {
      if (taxable > lo) {
        baseTax += (Math.min(taxable, hi) - lo) * rate
      }
    }

    // Section 87A Rebate (+ marginal relief just above rebate limit)
    if (taxable <= newRebateLimit) {
      baseTax = 0
    } else if (taxable > newRebateLimit) {
      const excessOverLimit = taxable - newRebateLimit
      if (baseTax > excessOverLimit) {
        baseTax = excessOverLimit
      }
    }
  } else {
    const oldStdDed = readEnvNum('TAX_OLD_STD_DEDUCTION_INR', 50000)
    const oldRebateLimit = readEnvNum('TAX_OLD_REBATE_LIMIT_INR', 500000)
    const stdDed = params.isInternship ? 0 : oldStdDed
    const ptDed = Math.max(0, params.annualProfessionalTaxInr ?? 0)
    const declared = Math.max(0, params.oldRegimeDeductionsAnnualInr ?? 0)
    taxable = Math.max(0, annualGross - stdDed - ptDed - declared)

    const slabs = readEnvSlabs('TAX_OLD_SLABS_JSON', [
      [0, 250000, 0],
      [250000, 500000, 0.05],
      [500000, 1000000, 0.2],
      [1000000, Infinity, 0.3],
    ])
    for (const [lo, hi, rate] of slabs) {
      if (taxable > lo) {
        baseTax += (Math.min(taxable, hi) - lo) * rate
      }
    }
    if (taxable <= oldRebateLimit) {
      baseTax = 0
    }
  }

  const cessRate = readEnvNum('TAX_CESS_RATE', 0.04)
  let totalTax = Math.round(baseTax * (1 + cessRate)) // + Health & Education Cess
  if (params.panProvided === false && totalTax > 0) {
    // Missing PAN attracts minimum 20% TDS on taxable income
    totalTax = Math.max(totalTax, Math.round(taxable * 0.2))
  }

  return {
    annualTaxableIncomeInr: round2(taxable),
    annualTaxTotalInr: totalTax,
    monthlyTdsInr: Math.round(totalTax / 12),
  }
}

export function computeStatutoryCompensation(params: {
  grossMonthlyInr: number
  contractedGrossMonthlyInr?: number
  activeCompanyHeadcount: number
  tenureYears: number
  basicPct?: number
  hraPct?: number
  specialAllowancePct?: number
  workState?: string | null
  month1to12?: number
  taxRegime?: TaxRegime
  oldRegimeDeductionsAnnualInr?: number
  panProvided?: boolean
  isFixedTerm?: boolean
  isInternship?: boolean
  isRetrenchment?: boolean
}): StatutoryBreakdown {
  const gross = Math.max(0, round2(params.grossMonthlyInr))
  const contractedGross =
    params.contractedGrossMonthlyInr !== undefined
      ? Math.max(0, round2(params.contractedGrossMonthlyInr))
      : gross

  // Code on Wages 2019 §2(y): Basic + DA must be >= 50% of total remuneration
  const rawBasicPct = Number(params.basicPct)
  const basicPct = Number.isFinite(rawBasicPct) && rawBasicPct >= 50 && rawBasicPct <= 100 ? rawBasicPct : 50
  const remPct = Math.max(0, 100 - basicPct)
  const rawHraPct = Number(params.hraPct)
  const hraPct =
    Number.isFinite(rawHraPct) && rawHraPct >= 0 && rawHraPct <= remPct
      ? rawHraPct
      : Math.min(25, remPct)

  const basic = round2((gross * basicPct) / 100)
  const hra = params.isInternship ? 0 : round2((gross * hraPct) / 100)
  const special = round2(Math.max(0, gross - basic - hra))
  const allowances = round2(hra + special)

  // EPF: Mandatory strictly when headcount >= EPF_MIN_HEADCOUNT (₹0 when headcount < 20)
  // Wage ceiling raised to ₹25,000/month w.e.f. 17 Sep 2026 (S.O. 5109(E))
  const epfEmpRate = readEnvNum('STATUTORY_EPF_EMP_RATE', 0.12)
  const epsErRate = readEnvNum('STATUTORY_EPS_ER_RATE', 0.0833)
  const edliRate = readEnvNum('STATUTORY_EDLI_RATE', 0.005)
  const epfAdminRate = readEnvNum('STATUTORY_EPF_ADMIN_RATE', 0.005)
  const epfApplicable = !params.isInternship && params.activeCompanyHeadcount >= EPF_MIN_HEADCOUNT && contractedGross > 0
  const epfWageBase = Math.min(basic, EPF_WAGE_CEILING_INR)
  const epfEmployeeInr = epfApplicable ? Math.round(epfWageBase * epfEmpRate) : 0
  const epsEmployerInr = epfApplicable ? Math.round(epfWageBase * epsErRate) : 0
  const epfEmployerInr = epfApplicable ? Math.max(0, epfEmployeeInr - epsEmployerInr) : 0
  const edliEmployerInr = epfApplicable ? Math.round(epfWageBase * edliRate) : 0
  const epfAdminEmployerInr = epfApplicable ? Math.round(epfWageBase * epfAdminRate) : 0

  // ESIC: Eligibility checked strictly on CONTRACTED gross <= ESIC_WAGE_CEILING_INR (headcount >= ESIC_MIN_HEADCOUNT),
  // contributions calculated on actual earned gross
  const esicEmpRate = readEnvNum('STATUTORY_ESIC_EMP_RATE', 0.0075)
  const esicErRate = readEnvNum('STATUTORY_ESIC_ER_RATE', 0.0325)
  const esicApplicable =
    !params.isInternship &&
    params.activeCompanyHeadcount >= ESIC_MIN_HEADCOUNT &&
    contractedGross > 0 &&
    contractedGross <= ESIC_WAGE_CEILING_INR
  const esicEmployeeInr = esicApplicable ? Math.ceil(gross * esicEmpRate) : 0
  const esicEmployerInr = esicApplicable ? Math.ceil(gross * esicErRate) : 0

  const totalEmployerContribInr = round2(
    epfEmployerInr + epsEmployerInr + edliEmployerInr + epfAdminEmployerInr + esicEmployerInr
  )
  const totalCtcMonthlyInr = round2(gross + totalEmployerContribInr)

  const professionalTaxInr = params.isInternship
    ? 0
    : computeProfessionalTax(params.workState, gross, params.month1to12 ?? 1)

  const taxRegime: TaxRegime = params.taxRegime === 'old' ? 'old' : 'new'
  const tds = computeTdsSec392({
    annualGrossInr: contractedGross * 12,
    taxRegime,
    oldRegimeDeductionsAnnualInr: params.oldRegimeDeductionsAnnualInr,
    annualProfessionalTaxInr: professionalTaxInr * 12,
    panProvided: params.panProvided,
    isInternship: params.isInternship,
  })

  const totalEmployeeDeductionsInr = round2(
    epfEmployeeInr + esicEmployeeInr + professionalTaxInr + tds.monthlyTdsInr
  )
  const netTakeHomeEstimateInr = Math.max(0, round2(gross - totalEmployeeDeductionsInr))

  // Social Security Code 2020: Gratuity at >= 5 yrs permanent OR >= 1 yr Fixed-Term (15/26 * Basic * years)
  const gratuityMinHeadcount = readEnvNum('STATUTORY_GRATUITY_MIN_HEADCOUNT', 10)
  const minGratuityYears = params.isFixedTerm
    ? readEnvNum('STATUTORY_GRATUITY_YEARS_FIXED', 1)
    : readEnvNum('STATUTORY_GRATUITY_YEARS_PERM', 5)
  const gratuityEligible =
    !params.isInternship &&
    params.activeCompanyHeadcount >= gratuityMinHeadcount &&
    params.tenureYears >= minGratuityYears
  const completedYears = Math.floor(params.tenureYears + (params.tenureYears % 1 > 0.5 ? 1 : 0))
  const estimatedGratuityInr = gratuityEligible
    ? Math.round((basic * 15 * Math.max(1, completedYears)) / 26)
    : 0

  // IR Code 2020: Retrenchment after >= 1 yr continuous service = 15 days average pay per completed year
  const retrenchmentCompensationInr =
    !params.isInternship && params.isRetrenchment && params.tenureYears >= 1
      ? Math.round((contractedGross / 26) * 15 * Math.max(1, completedYears))
      : 0

  return {
    grossMonthlyInr: gross,
    contractedGrossMonthlyInr: contractedGross,
    basicPlusDaInr: basic,
    hraInr: hra,
    specialAllowanceInr: special,
    allowancesInr: allowances,
    epfApplicable,
    epfEmployerInr,
    epsEmployerInr,
    edliEmployerInr,
    epfAdminEmployerInr,
    esicApplicable,
    esicEmployerInr,
    totalEmployerContribInr,
    totalCtcMonthlyInr,
    epfEmployeeInr,
    esicEmployeeInr,
    professionalTaxInr,
    taxRegime,
    tdsMonthlyInr: tds.monthlyTdsInr,
    annualTaxableIncomeInr: tds.annualTaxableIncomeInr,
    annualTaxTotalInr: tds.annualTaxTotalInr,
    totalEmployeeDeductionsInr,
    netTakeHomeEstimateInr,
    netTakeHomeWords: `Rupees ${numberToIndianWords(netTakeHomeEstimateInr)}`,
    gratuityEligible,
    estimatedGratuityInr,
    retrenchmentCompensationInr,
  }
}
