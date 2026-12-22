export const dynamic = 'force-dynamic'

import { NextResponse } from 'next/server'

// Wellness preferences and reminders are strictly private and stored
// exclusively in each user's browser localStorage — never collected
// or queried in company databases.
export async function GET(request: Request) {
  const authHeader = request.headers.get('authorization')
  if (authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  return NextResponse.json({
    success: true,
    sent: 0,
    mode: 'local_browser_storage_only',
  })
}
