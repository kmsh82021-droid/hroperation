import { randomBytes } from 'node:crypto'
import { getMongoDb } from '@/lib/mongodb'

export type ComplaintSeverity = 'low' | 'medium' | 'high' | 'critical'
export type ComplaintStatus = 'submitted' | 'under_review' | 'resolved' | 'dismissed'
export type FeedbackStatus = 'submitted' | 'acknowledged'

export interface HrComplaintDoc {
  complaint_id: string
  submitter_id: string | null
  submitter_name: string | null
  submitter_email: string | null
  recipient_id: string
  recipient_name: string
  subject: string
  message: string
  category: string
  severity: ComplaintSeverity
  is_anonymous: boolean
  status: ComplaintStatus
  resolution_note: string | null
  resolved_by_id: string | null
  resolved_by_name: string | null
  resolved_at: string | null
  created_at: string
  updated_at: string
}

export interface HrFeedbackDoc {
  feedback_id: string
  submitter_id: string
  submitter_name: string
  submitter_email: string | null
  recipient_id: string
  recipient_name: string
  subject: string
  message: string
  category: string
  status: FeedbackStatus
  acknowledged_by_id: string | null
  acknowledged_at: string | null
  created_at: string
  updated_at: string
}

function generateTrackingId(prefix: 'CMP' | 'FBK'): string {
  const now = new Date()
  const ist = new Date(now.getTime() + 5.5 * 60 * 60 * 1000)
  const y = ist.getUTCFullYear()
  const m = String(ist.getUTCMonth() + 1).padStart(2, '0')
  const d = String(ist.getUTCDate()).padStart(2, '0')
  const suffix = randomBytes(2).toString('hex').toUpperCase()
  return `${prefix}-${y}${m}${d}-${suffix}`
}

let indexesReady = false

async function ensureIndexes() {
  if (indexesReady) return
  const db = await getMongoDb()
  await Promise.all([
    db.collection('hr_complaints').createIndex({ complaint_id: 1 }, { unique: true }),
    db.collection('hr_complaints').createIndex({ submitter_id: 1, created_at: -1 }),
    db.collection('hr_complaints').createIndex({ recipient_id: 1, created_at: -1 }),
    db.collection('hr_feedback').createIndex({ feedback_id: 1 }, { unique: true }),
    db.collection('hr_feedback').createIndex({ submitter_id: 1, created_at: -1 }),
    db.collection('hr_feedback').createIndex({ recipient_id: 1, created_at: -1 }),
  ])
  indexesReady = true
}

export async function createComplaintInMongo(input: {
  submitterId: string
  submitterName: string
  submitterEmail: string | null
  recipientId: string
  recipientName: string
  subject: string
  message: string
  category: string
  severity: ComplaintSeverity
  isAnonymous: boolean
}): Promise<HrComplaintDoc> {
  await ensureIndexes()
  const db = await getMongoDb()
  const now = new Date().toISOString()

  const doc: HrComplaintDoc = {
    complaint_id: generateTrackingId('CMP'),
    // Keep submitter_id internally so the submitter can still see their own anonymous complaint;
    // listComplaintsForUser() masks identity on all reads when is_anonymous is true.
    submitter_id: input.submitterId,
    submitter_name: input.isAnonymous ? null : input.submitterName,
    submitter_email: input.isAnonymous ? null : input.submitterEmail,
    recipient_id: input.recipientId,
    recipient_name: input.recipientName,
    subject: input.subject.trim(),
    message: input.message.trim(),
    category: input.category.trim().toLowerCase() || 'other',
    severity: input.severity,
    is_anonymous: input.isAnonymous,
    status: 'submitted',
    resolution_note: null,
    resolved_by_id: null,
    resolved_by_name: null,
    resolved_at: null,
    created_at: now,
    updated_at: now,
  }

  await db.collection<HrComplaintDoc>('hr_complaints').insertOne(doc as any)
  return doc
}

export function isPoshComplaintCategory(category: string | null | undefined): boolean {
  const c = String(category || '').trim().toLowerCase()
  return c === 'posh' || c === 'sexual_harassment' || /\bposh\b|sexual[_\s-]*harassment/i.test(c)
}

export async function listComplaintsFromMongo(params: {
  viewerId: string
  isPrivileged: boolean
  hasPoshIcc?: boolean
}): Promise<Array<Omit<HrComplaintDoc, 'submitter_id' | 'submitter_email'> & { is_own: boolean }>> {
  await ensureIndexes()
  const db = await getMongoDb()

  const query =
    params.isPrivileged || params.hasPoshIcc
      ? {}
      : {
          $or: [{ submitter_id: params.viewerId }, { recipient_id: params.viewerId }],
        }

  const rawRows = await db
    .collection<HrComplaintDoc>('hr_complaints')
    .find(query, { projection: { _id: 0 } })
    .sort({ created_at: -1 })
    .limit(200)
    .toArray()

  // POSH Act 2013 §16-17 statutory confidentiality filter:
  // POSH complaints are strictly isolated to the complainant themselves or authorized POSH ICC members (plus Founder).
  const rows = rawRows.filter((row) => {
    if (isPoshComplaintCategory(row.category)) {
      return row.submitter_id === params.viewerId || Boolean(params.hasPoshIcc)
    }
    if (params.isPrivileged) return true
    return row.submitter_id === params.viewerId || row.recipient_id === params.viewerId
  })

  return rows.map((row) => {
    const isOwn = row.submitter_id === params.viewerId
    const hideSubmitter = row.is_anonymous
    return {
      complaint_id: row.complaint_id,
      submitter_name: hideSubmitter ? 'Anonymous' : row.submitter_name || 'Unknown',
      recipient_id: row.recipient_id,
      recipient_name: row.recipient_name,
      subject: row.subject,
      message: row.message,
      category: row.category,
      severity: row.severity,
      is_anonymous: row.is_anonymous,
      status: row.status,
      resolution_note: row.resolution_note,
      resolved_by_id: row.resolved_by_id,
      resolved_by_name: row.resolved_by_name,
      resolved_at: row.resolved_at,
      created_at: row.created_at,
      updated_at: row.updated_at,
      is_own: isOwn,
    }
  })
}

export async function updateComplaintStatusInMongo(params: {
  complaintId: string
  actorId: string
  actorName: string
  isPrivileged: boolean
  hasPoshIcc?: boolean
  status: ComplaintStatus
  resolutionNote?: string | null
}): Promise<HrComplaintDoc | null> {
  await ensureIndexes()
  const db = await getMongoDb()
  const existing = await db
    .collection<HrComplaintDoc>('hr_complaints')
    .findOne({ complaint_id: params.complaintId }, { projection: { _id: 0 } })

  if (!existing) return null
  if (isPoshComplaintCategory(existing.category)) {
    if (!params.hasPoshIcc) {
      throw new Error('FORBIDDEN')
    }
  } else if (!params.isPrivileged && existing.recipient_id !== params.actorId) {
    throw new Error('FORBIDDEN')
  }

  const now = new Date().toISOString()
  const isTerminal = params.status === 'resolved' || params.status === 'dismissed'
  const updateFields: Partial<HrComplaintDoc> = {
    status: params.status,
    updated_at: now,
    ...(params.resolutionNote !== undefined
      ? { resolution_note: params.resolutionNote?.trim() || null }
      : {}),
    ...(isTerminal
      ? {
          resolved_by_id: params.actorId,
          resolved_by_name: params.actorName,
          resolved_at: now,
        }
      : {}),
  }

  await db
    .collection<HrComplaintDoc>('hr_complaints')
    .updateOne({ complaint_id: params.complaintId }, { $set: updateFields })

  return { ...existing, ...updateFields }
}

export async function createFeedbackInMongo(input: {
  submitterId: string
  submitterName: string
  submitterEmail: string | null
  recipientId: string
  recipientName: string
  subject: string
  message: string
  category: string
}): Promise<HrFeedbackDoc> {
  await ensureIndexes()
  const db = await getMongoDb()
  const now = new Date().toISOString()

  const doc: HrFeedbackDoc = {
    feedback_id: generateTrackingId('FBK'),
    submitter_id: input.submitterId,
    submitter_name: input.submitterName,
    submitter_email: input.submitterEmail,
    recipient_id: input.recipientId,
    recipient_name: input.recipientName,
    subject: input.subject.trim(),
    message: input.message.trim(),
    category: input.category.trim().toLowerCase() || 'general',
    status: 'submitted',
    acknowledged_by_id: null,
    acknowledged_at: null,
    created_at: now,
    updated_at: now,
  }

  await db.collection<HrFeedbackDoc>('hr_feedback').insertOne(doc as any)
  return doc
}

export async function listFeedbackFromMongo(params: {
  viewerId: string
  isPrivileged: boolean
}): Promise<Array<HrFeedbackDoc & { is_own: boolean }>> {
  await ensureIndexes()
  const db = await getMongoDb()

  const query = params.isPrivileged
    ? {}
    : {
        $or: [{ submitter_id: params.viewerId }, { recipient_id: params.viewerId }],
      }

  const rows = await db
    .collection<HrFeedbackDoc>('hr_feedback')
    .find(query, { projection: { _id: 0 } })
    .sort({ created_at: -1 })
    .limit(200)
    .toArray()

  return rows.map((row) => ({
    ...row,
    is_own: row.submitter_id === params.viewerId,
  }))
}

export async function acknowledgeFeedbackInMongo(params: {
  feedbackId: string
  actorId: string
  isPrivileged: boolean
}): Promise<HrFeedbackDoc | null> {
  await ensureIndexes()
  const db = await getMongoDb()
  const existing = await db
    .collection<HrFeedbackDoc>('hr_feedback')
    .findOne({ feedback_id: params.feedbackId }, { projection: { _id: 0 } })

  if (!existing) return null
  if (!params.isPrivileged && existing.recipient_id !== params.actorId) {
    throw new Error('FORBIDDEN')
  }

  const now = new Date().toISOString()
  await db.collection<HrFeedbackDoc>('hr_feedback').updateOne(
    { feedback_id: params.feedbackId },
    {
      $set: {
        status: 'acknowledged',
        acknowledged_by_id: params.actorId,
        acknowledged_at: now,
        updated_at: now,
      },
    }
  )

  return {
    ...existing,
    status: 'acknowledged',
    acknowledged_by_id: params.actorId,
    acknowledged_at: now,
    updated_at: now,
  }
}
