import { NextResponse, type NextRequest } from 'next/server'
import { getServerAccessContext } from '@/lib/rbac-server'
import { canManageOrg, isFounderEmail } from '@/lib/rbac'
import {
  getCurrentIndianFinancialYear,
  getEmployeeStatutoryProfile,
  getEmployeeTaxDeclaration,
  maskBankAccount,
  maskPan,
  upsertEmployeeStatutoryProfile,
  upsertEmployeeTaxDeclaration,
} from '@/lib/statutory-profile-mongo'

export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  const caller = await getServerAccessContext()
  if (!caller) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const url = new URL(request.url)
  const requestedUserId = url.searchParams.get('userId')?.trim() || caller.userId
  const fy = url.searchParams.get('fy')?.trim() || getCurrentIndianFinancialYear()

  const isHrOrAdmin =
    canManageOrg(caller.access.accessLevel) ||
    caller.access.accessLevel === 'accounts' ||
    isFounderEmail(caller.email)

  if (requestedUserId !== caller.userId && !isHrOrAdmin) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const [profile, taxDecl] = await Promise.all([
    getEmployeeStatutoryProfile(requestedUserId),
    getEmployeeTaxDeclaration(requestedUserId, fy),
  ])

  return NextResponse.json({
    financialYear: fy,
    profile: profile
      ? {
          ...profile,
          pan_masked: maskPan(profile.pan_number),
          bank_account_masked: maskBankAccount(profile.bank_account_number),
          // Never expose full raw PAN/Bank A/c to non-self viewers in JSON unless needed
          pan_number: requestedUserId === caller.userId ? profile.pan_number : maskPan(profile.pan_number),
          bank_account_number:
            requestedUserId === caller.userId
              ? profile.bank_account_number
              : maskBankAccount(profile.bank_account_number),
        }
      : {
          user_id: requestedUserId,
          father_spouse_name: '',
          pan_number: '',
          pan_masked: 'Not Provided',
          uan_number: '',
          esic_ip_number: '',
          bank_name: '',
          bank_account_number: '',
          bank_account_masked: 'Not Provided',
          ifsc_code: '',
          work_state: 'Uttar Pradesh',
        },
    taxDeclaration: taxDecl ?? {
      user_id: requestedUserId,
      financial_year: fy,
      tax_regime: 'new',
      hra_rent_annual_inr: 0,
      sec_80c_inr: 0,
      sec_80d_inr: 0,
      home_loan_interest_inr: 0,
      other_exemptions_inr: 0,
    },
  })
}

export async function POST(request: NextRequest) {
  const caller = await getServerAccessContext()
  if (!caller) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = (await request.json().catch(() => ({}))) as {
    userId?: string
    financial_year?: string
    tax_regime?: 'new' | 'old'
    hra_rent_annual_inr?: number
    sec_80c_inr?: number
    sec_80d_inr?: number
    home_loan_interest_inr?: number
    other_exemptions_inr?: number
    father_spouse_name?: string
    pan_number?: string
    uan_number?: string
    esic_ip_number?: string
    bank_name?: string
    bank_account_number?: string
    ifsc_code?: string
    work_state?: string
  }

  const targetUserId = body.userId?.trim() || caller.userId
  const isHrOrAdmin =
    canManageOrg(caller.access.accessLevel) || isFounderEmail(caller.email)

  if (targetUserId !== caller.userId && !isHrOrAdmin) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  if (body.pan_number && body.pan_number.trim() && !/^[A-Z]{5}[0-9]{4}[A-Z]$/i.test(body.pan_number.trim())) {
    return NextResponse.json(
      { error: 'Invalid PAN format. Expected 10 characters (e.g. ABCDE1234F).' },
      { status: 400 }
    )
  }

  if (body.ifsc_code && body.ifsc_code.trim() && !/^[A-Z]{4}0[A-Z0-9]{6}$/i.test(body.ifsc_code.trim())) {
    return NextResponse.json(
      { error: 'Invalid IFSC format. Expected 11 characters (e.g. SBIN0001234).' },
      { status: 400 }
    )
  }

  const [profile, taxDeclaration] = await Promise.all([
    upsertEmployeeStatutoryProfile(targetUserId, {
      father_spouse_name: body.father_spouse_name,
      pan_number: body.pan_number,
      uan_number: body.uan_number,
      esic_ip_number: body.esic_ip_number,
      bank_name: body.bank_name,
      bank_account_number: body.bank_account_number,
      ifsc_code: body.ifsc_code,
      work_state: body.work_state,
    }),
    upsertEmployeeTaxDeclaration(targetUserId, {
      financial_year: body.financial_year,
      tax_regime: body.tax_regime === 'old' ? 'old' : 'new',
      hra_rent_annual_inr: body.hra_rent_annual_inr,
      sec_80c_inr: body.sec_80c_inr,
      sec_80d_inr: body.sec_80d_inr,
      home_loan_interest_inr: body.home_loan_interest_inr,
      other_exemptions_inr: body.other_exemptions_inr,
    }),
  ])

  return NextResponse.json({
    success: true,
    profile: {
      ...profile,
      pan_masked: maskPan(profile.pan_number),
      bank_account_masked: maskBankAccount(profile.bank_account_number),
    },
    taxDeclaration,
  })
}
