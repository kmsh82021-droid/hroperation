import { NextResponse, type NextRequest } from 'next/server'
import { revalidatePath } from 'next/cache'
import { getServerAccessContext } from '@/lib/rbac-server'
import { canManageOrg } from '@/lib/rbac'
import { supabaseAdmin } from '@/lib/supabase/admin'
import {
  acknowledgeFeedbackInMongo,
  createFeedbackInMongo,
  listFeedbackFromMongo,
} from '@/lib/feedback-complaints-mongo'

export const dynamic = 'force-dynamic'

export async function GET() {
  const caller = await getServerAccessContext()
  if (!caller) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const isPrivileged = canManageOrg(caller.access.accessLevel)
    const feedback = await listFeedbackFromMongo({
      viewerId: caller.userId,
      isPrivileged,
    })
    return NextResponse.json({ feedback, isPrivileged })
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to load feedback from MongoDB.' },
      { status: 500 }
    )
  }
}

export async function POST(request: NextRequest) {
  const caller = await getServerAccessContext()
  if (!caller) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = (await request.json().catch(() => ({}))) as {
    recipient_id?: string
    subject?: string
    message?: string
    category?: string
  }

  const recipientId = String(body.recipient_id || '').trim()
  const subject = String(body.subject || '').trim()
  const message = String(body.message || '').trim()
  const category = String(body.category || 'general').trim().toLowerCase()

  if (!recipientId || !subject || !message) {
    return NextResponse.json(
      { error: 'Recipient, subject, and message are required.' },
      { status: 400 }
    )
  }

  const { data: recipientProfile } = await supabaseAdmin
    .from('user_profiles')
    .select('id, display_name, full_name, email')
    .eq('id', recipientId)
    .maybeSingle()

  if (!recipientProfile) {
    return NextResponse.json({ error: 'Selected recipient not found.' }, { status: 404 })
  }

  const recipientName =
    recipientProfile.display_name || recipientProfile.full_name || recipientProfile.email || 'Team Member'

  try {
    const doc = await createFeedbackInMongo({
      submitterId: caller.userId,
      submitterName: caller.displayName,
      submitterEmail: caller.email,
      recipientId,
      recipientName,
      subject,
      message,
      category,
    })

    revalidatePath('/feedback')
    return NextResponse.json({
      success: true,
      feedback_id: doc.feedback_id,
      feedback: doc,
    })
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to save feedback in MongoDB.' },
      { status: 500 }
    )
  }
}

export async function PATCH(request: NextRequest) {
  const caller = await getServerAccessContext()
  if (!caller) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = (await request.json().catch(() => ({}))) as {
    feedback_id?: string
  }

  const feedbackId = String(body.feedback_id || '').trim()
  if (!feedbackId) {
    return NextResponse.json({ error: 'feedback_id is required.' }, { status: 400 })
  }

  try {
    const updated = await acknowledgeFeedbackInMongo({
      feedbackId,
      actorId: caller.userId,
      isPrivileged: canManageOrg(caller.access.accessLevel),
    })

    if (!updated) {
      return NextResponse.json({ error: 'Feedback not found.' }, { status: 404 })
    }

    revalidatePath('/feedback')
    return NextResponse.json({
      success: true,
      feedback_id: updated.feedback_id,
      status: updated.status,
    })
  } catch (err: any) {
    if (err?.message === 'FORBIDDEN') {
      return NextResponse.json(
        { error: 'Not authorized to acknowledge this feedback.' },
        { status: 403 }
      )
    }
    return NextResponse.json(
      { error: err?.message || 'Failed to acknowledge feedback.' },
      { status: 500 }
    )
  }
}
