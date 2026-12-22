import { NextResponse, type NextRequest } from 'next/server'
import { getServerAccessContext } from '@/lib/rbac-server'
import { archiveAndPruneOldAttendance } from '@/lib/attendance-archive-mongo'

export const dynamic = 'force-dynamic'

function isAuthorizedCron(request: NextRequest): boolean {
  const secret = process.env.CRON_SECRET?.trim()
  if (!secret) return false
  const auth = request.headers.get('authorization') || ''
  return auth === `Bearer ${secret}`
}

export async function GET(request: NextRequest) {
  const cronOk = isAuthorizedCron(request)
  if (!cronOk) {
    const caller = await getServerAccessContext()
    if (!caller || !['founder', 'admin'].includes(caller.access.accessLevel)) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
  }

  const url = new URL(request.url)
  const dryRun = url.searchParams.get('dryRun') === '1'
  const keepParam = url.searchParams.get('keepDays')
  const keepDays = keepParam !== null && keepParam.trim() !== '' && Number.isFinite(Number(keepParam)) ? Number(keepParam) : 60

  try {
    const result = await archiveAndPruneOldAttendance({ keepDays, dryRun })
    return NextResponse.json({ success: true, ...result })
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Attendance rollup failed' },
      { status: 500 }
    )
  }
}
