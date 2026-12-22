export const dynamic = 'force-dynamic'

import { NextResponse } from 'next/server'

// Diary entries are strictly private and stored exclusively in each user's
// browser localStorage. Zivic Nexus does not collect or query diary data
// in any company database, so server-side diary reminder emails are disabled.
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
