import { NextResponse, type NextRequest } from 'next/server'
import { getServerAccessContext } from '@/lib/rbac-server'
import { getIstDateString } from '@/lib/payroll'
import { upsertMonthlyAttendanceDay } from '@/lib/attendance-monthly-mongo'

export const dynamic = 'force-dynamic'

export async function POST(request: NextRequest) {
  const caller = await getServerAccessContext()
  if (!caller) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = (await request.json().catch(() => ({}))) as {
    action?: 'start' | 'end'
    work_date?: string
  }
  const workDate =
    body.work_date && /^\d{4}-\d{2}-\d{2}$/.test(body.work_date)
      ? body.work_date
      : getIstDateString()
  const nowIso = new Date().toISOString()

  try {
    await upsertMonthlyAttendanceDay({
      user_id: caller.userId,
      work_date: workDate,
      ...(body.action === 'end' ? { break_end: nowIso } : { break_start: nowIso }),
    })
    return NextResponse.json({ success: true, time: nowIso })
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to update break' },
      { status: 500 }
    )
  }
}
