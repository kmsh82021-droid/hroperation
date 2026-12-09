import { NextResponse, type NextRequest } from 'next/server'
import { getServerAccessContext } from '@/lib/rbac-server'
import { getSupabase2Admin } from '@/lib/supabase/admin2'

export const dynamic = 'force-dynamic'

/**
 * POST /api/absconding/reply
 * Allows an employee to submit their formal written reply to an active
 * Show-Cause Notice (SCN) or absconding/misconduct disciplinary case
 * (Natural Justice compliance).
 */
export async function POST(request: NextRequest) {
  const caller = await getServerAccessContext()
  if (!caller) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const sb2 = getSupabase2Admin()
  if (!sb2) return NextResponse.json({ error: 'Supabase 2 is not configured.' }, { status: 500 })

  const body = (await request.json().catch(() => ({}))) as {
    case_id?: string
    reply_text?: string
  }

  const caseId = String(body.case_id || '').trim()
  const replyText = String(body.reply_text || '').trim()
  if (!caseId || replyText.length < 15) {
    return NextResponse.json(
      { error: 'case_id and reply_text (min 15 characters) are required.' },
      { status: 400 }
    )
  }

  const { data: existing, error: fetchErr } = await sb2
    .from('absconding_cases')
    .select('id, user_id, status, notes')
    .eq('id', caseId)
    .maybeSingle()

  if (fetchErr || !existing) {
    return NextResponse.json({ error: 'Disciplinary / Show-Cause case not found.' }, { status: 404 })
  }

  if (existing.user_id !== caller.userId) {
    return NextResponse.json(
      { error: 'You may only submit a written reply to your own Show-Cause Notice.' },
      { status: 403 }
    )
  }

  const stamp = new Date().toISOString()
  const appendedNotes = [
    existing.notes || '',
    `\n[EMPLOYEE SCN REPLY @ ${stamp} by ${caller.displayName}]: ${replyText}`,
  ]
    .filter(Boolean)
    .join('\n')

  const { error: updErr } = await sb2
    .from('absconding_cases')
    .update({
      notes: appendedNotes,
      updated_at: stamp,
    })
    .eq('id', caseId)

  if (updErr) {
    return NextResponse.json({ error: updErr.message }, { status: 500 })
  }

  return NextResponse.json({
    success: true,
    case_id: caseId,
    submitted_at: stamp,
  })
}
