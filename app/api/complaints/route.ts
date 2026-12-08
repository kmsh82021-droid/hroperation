import { NextResponse, type NextRequest } from 'next/server'
import { revalidatePath } from 'next/cache'
import { getServerAccessContext } from '@/lib/rbac-server'
import { canManageOrg, hasPermission, isFounderEmail } from '@/lib/rbac'
import { supabaseAdmin } from '@/lib/supabase/admin'
import {
  type ComplaintSeverity,
  type ComplaintStatus,
  createComplaintInMongo,
  listComplaintsFromMongo,
  updateComplaintStatusInMongo,
} from '@/lib/feedback-complaints-mongo'

export const dynamic = 'force-dynamic'

const VALID_SEVERITIES = new Set<ComplaintSeverity>(['low', 'medium', 'high', 'critical'])
const VALID_STATUSES = new Set<ComplaintStatus>(['submitted', 'under_review', 'resolved', 'dismissed'])

export async function GET() {
  const caller = await getServerAccessContext()
  if (!caller) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const isPrivileged = canManageOrg(caller.access.accessLevel)
    const hasPoshIcc =
      caller.access.accessLevel === 'founder' ||
      isFounderEmail(caller.email) ||
      hasPermission(caller.access, 'posh_icc')
    const complaints = await listComplaintsFromMongo({
      viewerId: caller.userId,
      isPrivileged,
      hasPoshIcc,
    })
    return NextResponse.json({ complaints, isPrivileged, hasPoshIcc })
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to load complaints from MongoDB.' },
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
    severity?: string
    is_anonymous?: boolean
  }

  const recipientId = String(body.recipient_id || '').trim()
  const subject = String(body.subject || '').trim()
  const message = String(body.message || '').trim()
  const category = String(body.category || 'other').trim().toLowerCase()
  const severityRaw = String(body.severity || 'medium').trim().toLowerCase() as ComplaintSeverity
  const severity: ComplaintSeverity = VALID_SEVERITIES.has(severityRaw) ? severityRaw : 'medium'
  const isAnonymous = Boolean(body.is_anonymous)

  if (!recipientId || !subject || !message) {
    return NextResponse.json(
      { error: 'Recipient, subject, and details are required.' },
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
    const doc = await createComplaintInMongo({
      submitterId: caller.userId,
      submitterName: caller.displayName,
      submitterEmail: caller.email,
      recipientId,
      recipientName,
      subject,
      message,
      category,
      severity,
      isAnonymous,
    })

    revalidatePath('/complaints')
    return NextResponse.json({
      success: true,
      complaint_id: doc.complaint_id,
      complaint: {
        ...doc,
        submitter_id: undefined,
        submitter_email: undefined,
      },
    })
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to save complaint in MongoDB.' },
      { status: 500 }
    )
  }
}

export async function PATCH(request: NextRequest) {
  const caller = await getServerAccessContext()
  if (!caller) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = (await request.json().catch(() => ({}))) as {
    complaint_id?: string
    status?: string
    resolution_note?: string | null
  }

  const complaintId = String(body.complaint_id || '').trim()
  const status = String(body.status || '').trim() as ComplaintStatus
  if (!complaintId || !VALID_STATUSES.has(status)) {
    return NextResponse.json(
      { error: 'Valid complaint_id and status are required.' },
      { status: 400 }
    )
  }

  try {
    const hasPoshIcc =
      caller.access.accessLevel === 'founder' ||
      isFounderEmail(caller.email) ||
      hasPermission(caller.access, 'posh_icc')
    const updated = await updateComplaintStatusInMongo({
      complaintId,
      actorId: caller.userId,
      actorName: caller.displayName,
      isPrivileged: canManageOrg(caller.access.accessLevel),
      hasPoshIcc,
      status,
      resolutionNote: body.resolution_note,
    })

    if (!updated) {
      return NextResponse.json({ error: 'Complaint not found.' }, { status: 404 })
    }

    revalidatePath('/complaints')
    return NextResponse.json({
      success: true,
      complaint_id: updated.complaint_id,
      status: updated.status,
    })
  } catch (err: any) {
    if (err?.message === 'FORBIDDEN') {
      return NextResponse.json(
        { error: 'Not authorized to update this complaint.' },
        { status: 403 }
      )
    }
    return NextResponse.json(
      { error: err?.message || 'Failed to update complaint.' },
      { status: 500 }
    )
  }
}
