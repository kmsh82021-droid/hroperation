import { NextResponse, type NextRequest } from 'next/server'
import { getServerAccessContext } from '@/lib/rbac-server'
import { canManageOrg, canUpdateApplicantStage, isFounderEmail } from '@/lib/rbac'
import {
  getMisconductRecordByIdFromMongo,
  getOffboardingCaseByIdFromMongo,
} from '@/lib/absconding-mongo'
import { generateExitPdfBuffer, type ExitPdfType } from '@/lib/exit-pdfs'

export const dynamic = 'force-dynamic'

const VALID_TYPES = new Set<ExitPdfType>([
  'fnf_statement',
  'relieving_experience',
  'internship_certificate',
  'termination_order',
])

export async function GET(request: NextRequest) {
  const caller = await getServerAccessContext()
  if (!caller) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const url = new URL(request.url)
  const offboardingId = String(url.searchParams.get('offboardingId') || '').trim()
  const type = String(url.searchParams.get('type') || 'fnf_statement').trim() as ExitPdfType

  if (!offboardingId || !VALID_TYPES.has(type)) {
    return NextResponse.json(
      { error: 'Valid offboardingId and type are required.' },
      { status: 400 }
    )
  }

  const offCase = await getOffboardingCaseByIdFromMongo(offboardingId)
  if (!offCase) {
    return NextResponse.json({ error: 'Offboarding case not found.' }, { status: 404 })
  }

  const isHrAuthority =
    canManageOrg(caller.access.accessLevel) ||
    canUpdateApplicantStage(caller.access.accessLevel) ||
    isFounderEmail(caller.email)

  const canAccess =
    isHrAuthority ||
    offCase.user_id === caller.userId ||
    offCase.assigned_hr_id === caller.userId

  if (!canAccess) {
    return NextResponse.json(
      { error: 'Only HR, Founder, or the concerned employee can download exit documents.' },
      { status: 403 }
    )
  }

  if (
    offCase.separation_type === 'absconding_misconduct' &&
    (type === 'relieving_experience' || type === 'internship_certificate')
  ) {
    return NextResponse.json(
      {
        error:
          'Clean Relieving / Internship Completion Certificates are not issued for absconding/misconduct terminations. Use Termination Order & F&F Statement.',
      },
      { status: 400 }
    )
  }

  const misconduct = offCase.misconduct_case_id
    ? await getMisconductRecordByIdFromMongo(offCase.misconduct_case_id)
    : null

  const pdfBuffer = await generateExitPdfBuffer({
    type,
    offboarding: offCase,
    misconduct,
  })

  const safeName = offCase.employee_name.replace(/[^a-zA-Z0-9_-]+/g, '_')
  const fileName = `ZivicNexus_${type}_${offCase.offboarding_code}_${safeName}.pdf`

  return new NextResponse(new Uint8Array(pdfBuffer), {
    status: 200,
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${fileName}"`,
      'Cache-Control': 'no-store',
    },
  })
}
