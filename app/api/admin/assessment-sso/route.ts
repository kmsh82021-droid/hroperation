import { NextResponse } from 'next/server'
import { getServerAccessContext } from '@/lib/rbac-server'
import { canViewApplicants } from '@/lib/rbac'
import { createAssessmentSsoToken } from '@/lib/turso-recruiting'

export const dynamic = 'force-dynamic'

export async function GET() {
  const caller = await getServerAccessContext()
  if (!caller) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  if (!canViewApplicants(caller.access.accessLevel)) {
    return NextResponse.json(
      { error: 'Restricted to Founder, Admin, Director, HR & Department Managers.' },
      { status: 403 }
    )
  }

  const baseUrl = (
    process.env.ASSESSMENT_PORTAL_URL || 'https://assessment.zivicnexus.com'
  ).replace(/\/+$/, '')

  const token = createAssessmentSsoToken(caller.email)
  if (!token) {
    return NextResponse.json({
      url: `${baseUrl}/admin/`,
      sso: false,
    })
  }

  return NextResponse.json({
    url: `${baseUrl}/api/admin/sso?token=${encodeURIComponent(token)}`,
    sso: true,
  })
}
