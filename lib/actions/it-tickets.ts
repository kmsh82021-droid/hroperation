'use server'

import { randomUUID } from 'node:crypto'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { getMongoDb } from '@/lib/mongodb'
import { getServerAccessContext } from '@/lib/rbac-server'
import { canManageItTickets } from '@/lib/rbac'
import { revalidatePath } from 'next/cache'
import {
  sendITTicketSubmittedEmail,
  sendITTicketStatusEmail,
  sendITTicketCommentEmail,
} from '@/lib/email'

// ── Types ─────────────────────────────────────────────────────

export interface ITTicket {
  id: string
  ticket_number: number
  user_id: string
  title: string
  description: string
  category: string
  priority: string
  status: string
  assigned_to: string | null
  resolved_at: string | null
  created_at: string
  updated_at: string
  user_profile?: { full_name: string; display_name: string | null; email: string }
  assigned_profile?: { full_name: string; display_name: string | null } | null
  comment_count?: number
  attachment_count?: number
}

export interface ITTicketComment {
  id: string
  ticket_id: string
  user_id: string
  body: string
  is_internal: boolean
  created_at: string
  user_profile?: { full_name: string; display_name: string | null; avatar_url?: string | null }
}

export interface ITTicketAttachment {
  id: string
  ticket_id: string
  comment_id: string | null
  user_id: string
  file_name: string
  file_path: string
  file_size: number | null
  mime_type: string | null
  created_at: string
}

async function getNextTicketNumber(): Promise<number> {
  const db = await getMongoDb()
  const res = await db
    .collection<{ _id: string; seq: number }>('hr_counters')
    .findOneAndUpdate(
      { _id: 'it_ticket_number' },
      { $inc: { seq: 1 } },
      { upsert: true, returnDocument: 'after' }
    )
  return res?.seq ?? 1
}

async function getProfileMap(userIds: string[]) {
  const unique = [...new Set(userIds.filter(Boolean))]
  if (unique.length === 0) return new Map<string, { full_name: string; display_name: string | null; email: string }>()
  const { data } = await supabaseAdmin
    .from('user_profiles')
    .select('id, full_name, display_name, email')
    .in('id', unique)
  const map = new Map<string, { full_name: string; display_name: string | null; email: string }>()
  for (const r of data ?? []) {
    map.set(r.id, {
      full_name: r.full_name,
      display_name: r.display_name,
      email: r.email,
    })
  }
  return map
}

async function getAdminEmail(): Promise<{ email: string; name: string } | null> {
  const { data } = await (supabaseAdmin as any)
    .from('user_roles')
    .select('user_id')
    .in('role', ['admin', 'it_admin'])
    .limit(1)
    .maybeSingle()
  if (!data) return null

  const { data: profile } = await (supabaseAdmin as any)
    .from('user_profiles')
    .select('email, full_name, display_name')
    .eq('id', data.user_id)
    .maybeSingle()

  if (!profile?.email) return null
  return {
    email: profile.email,
    name: profile.display_name || profile.full_name || 'IT Admin',
  }
}

// ── Fetch tickets (SECURITY: server-side RBAC, never trusts client showAll) ──

export async function getITTickets(requestAll = false): Promise<ITTicket[]> {
  const ctx = await getServerAccessContext()
  if (!ctx) return []

  const allowAll = requestAll && canManageItTickets(ctx.access.accessLevel)
  const db = await getMongoDb()

  const query = allowAll ? { deleted_at: null } : { deleted_at: null, user_id: ctx.userId }
  const rows = await db
    .collection<ITTicket & { deleted_at?: string | null }>('hr_it_tickets')
    .find(query, { projection: { _id: 0 } })
    .sort({ created_at: -1 })
    .limit(200)
    .toArray()

  if (rows.length === 0) return []

  const ticketIds = rows.map((t) => t.id)
  const userIds = rows.flatMap((t) => [t.user_id, t.assigned_to ?? '']).filter(Boolean)

  const [profileMap, commentCounts, attachCounts] = await Promise.all([
    getProfileMap(userIds),
    db
      .collection('hr_it_ticket_comments')
      .aggregate<{ _id: string; count: number }>([
        { $match: { ticket_id: { $in: ticketIds } } },
        { $group: { _id: '$ticket_id', count: { $sum: 1 } } },
      ])
      .toArray(),
    db
      .collection('hr_it_ticket_attachments')
      .aggregate<{ _id: string; count: number }>([
        { $match: { ticket_id: { $in: ticketIds } } },
        { $group: { _id: '$ticket_id', count: { $sum: 1 } } },
      ])
      .toArray(),
  ])

  const cMap = new Map(commentCounts.map((c) => [c._id, c.count]))
  const aMap = new Map(attachCounts.map((a) => [a._id, a.count]))

  return rows.map((t) => ({
    ...t,
    user_profile: profileMap.get(t.user_id),
    assigned_profile: t.assigned_to ? profileMap.get(t.assigned_to) ?? null : null,
    comment_count: cMap.get(t.id) ?? 0,
    attachment_count: aMap.get(t.id) ?? 0,
  }))
}

export async function getITTicket(id: string): Promise<ITTicket | null> {
  const ctx = await getServerAccessContext()
  if (!ctx) return null

  const db = await getMongoDb()
  const ticket = await db
    .collection<ITTicket & { deleted_at?: string | null }>('hr_it_tickets')
    .findOne({ id, deleted_at: null }, { projection: { _id: 0 } })

  if (!ticket) return null

  const canManage = canManageItTickets(ctx.access.accessLevel)
  if (!canManage && ticket.user_id !== ctx.userId) return null

  const profileMap = await getProfileMap([ticket.user_id, ticket.assigned_to ?? ''])
  return {
    ...ticket,
    user_profile: profileMap.get(ticket.user_id),
    assigned_profile: ticket.assigned_to ? profileMap.get(ticket.assigned_to) ?? null : null,
  }
}

export async function getITTicketComments(ticketId: string, _ignoredIsAdmin = false): Promise<ITTicketComment[]> {
  const ctx = await getServerAccessContext()
  if (!ctx) return []

  const db = await getMongoDb()
  const ticket = await db
    .collection<ITTicket>('hr_it_tickets')
    .findOne({ id: ticketId }, { projection: { _id: 0, user_id: 1 } })
  if (!ticket) return []

  const isItManager = canManageItTickets(ctx.access.accessLevel)
  if (!isItManager && ticket.user_id !== ctx.userId) return []

  const filter: Record<string, unknown> = { ticket_id: ticketId }
  if (!isItManager) filter.is_internal = false

  const rows = await db
    .collection<ITTicketComment>('hr_it_ticket_comments')
    .find(filter, { projection: { _id: 0 } })
    .sort({ created_at: 1 })
    .toArray()

  const profileMap = await getProfileMap(rows.map((r) => r.user_id))
  return rows.map((r) => ({
    ...r,
    user_profile: profileMap.get(r.user_id),
  }))
}

export async function getITTicketAttachments(ticketId: string): Promise<ITTicketAttachment[]> {
  const ctx = await getServerAccessContext()
  if (!ctx) return []

  const db = await getMongoDb()
  const ticket = await db
    .collection<ITTicket>('hr_it_tickets')
    .findOne({ id: ticketId }, { projection: { _id: 0, user_id: 1 } })
  if (!ticket) return []

  if (!canManageItTickets(ctx.access.accessLevel) && ticket.user_id !== ctx.userId) return []

  return db
    .collection<ITTicketAttachment>('hr_it_ticket_attachments')
    .find({ ticket_id: ticketId }, { projection: { _id: 0 } })
    .sort({ created_at: 1 })
    .toArray()
}

// ── Submit ticket ─────────────────────────────────────────────

export async function submitITTicket(formData: {
  title: string
  description: string
  category: string
  priority: string
}): Promise<{ success: boolean; ticketId?: string; ticketNumber?: number; error?: string }> {
  const ctx = await getServerAccessContext()
  if (!ctx) return { success: false, error: 'Unauthorized' }

  const title = formData.title.trim()
  const description = formData.description.trim()
  if (!title || !description) {
    return { success: false, error: 'Subject and description are required.' }
  }

  try {
    const db = await getMongoDb()
    const now = new Date().toISOString()
    const id = randomUUID()
    const ticketNumber = await getNextTicketNumber()

    await db.collection('hr_it_tickets').insertOne({
      id,
      ticket_number: ticketNumber,
      user_id: ctx.userId,
      title,
      description,
      category: formData.category || 'other',
      priority: formData.priority || 'medium',
      status: 'open',
      assigned_to: null,
      resolved_at: null,
      deleted_at: null,
      created_at: now,
      updated_at: now,
    })

    getAdminEmail()
      .then((admin) => {
        if (admin) {
          sendITTicketSubmittedEmail({
            adminEmail: admin.email,
            adminName: admin.name,
            submitterName: ctx.displayName,
            submitterEmail: ctx.email,
            ticketNumber,
            title,
            category: formData.category,
            priority: formData.priority,
            description,
          }).catch(() => {})
        }
      })
      .catch(() => {})

    revalidatePath('/it')
    revalidatePath('/admin/it')
    return { success: true, ticketId: id, ticketNumber }
  } catch (err: any) {
    return { success: false, error: err?.message || 'Failed to create IT ticket.' }
  }
}

// ── Add comment ───────────────────────────────────────────────

export async function addITTicketComment(
  ticketId: string,
  body: string,
  isInternal = false
): Promise<{ success: boolean; error?: string }> {
  const ctx = await getServerAccessContext()
  if (!ctx) return { success: false, error: 'Unauthorized' }
  if (!body.trim()) return { success: false, error: 'Comment cannot be empty' }

  const db = await getMongoDb()
  const ticket = await db
    .collection<ITTicket>('hr_it_tickets')
    .findOne({ id: ticketId }, { projection: { _id: 0 } })
  if (!ticket) return { success: false, error: 'Ticket not found' }

  const isItManager = canManageItTickets(ctx.access.accessLevel)
  if (!isItManager && ticket.user_id !== ctx.userId) {
    return { success: false, error: 'Forbidden' }
  }

  const safeInternal = isItManager ? isInternal : false
  const now = new Date().toISOString()

  await db.collection('hr_it_ticket_comments').insertOne({
    id: randomUUID(),
    ticket_id: ticketId,
    user_id: ctx.userId,
    body: body.trim(),
    is_internal: safeInternal,
    created_at: now,
  })
  await db.collection('hr_it_tickets').updateOne({ id: ticketId }, { $set: { updated_at: now } })

  if (!safeInternal) {
    Promise.resolve()
      .then(async () => {
        const profileMap = await getProfileMap([ticket.user_id])
        const owner = profileMap.get(ticket.user_id)
        const admin = await getAdminEmail()
        if (ctx.userId === ticket.user_id && admin) {
          await sendITTicketCommentEmail({
            to: admin.email,
            recipientName: admin.name,
            commenterName: ctx.displayName,
            ticketNumber: ticket.ticket_number,
            ticketTitle: ticket.title,
            commentBody: body.trim(),
          })
        } else if (owner?.email) {
          await sendITTicketCommentEmail({
            to: owner.email,
            recipientName: owner.display_name || owner.full_name || 'Employee',
            commenterName: ctx.displayName,
            ticketNumber: ticket.ticket_number,
            ticketTitle: ticket.title,
            commentBody: body.trim(),
          })
        }
      })
      .catch(() => {})
  }

  revalidatePath(`/it/${ticketId}`)
  return { success: true }
}

// ── Admin: update ticket status ───────────────────────────────

export async function updateITTicketStatus(
  ticketId: string,
  status: string
): Promise<{ success: boolean; error?: string }> {
  const ctx = await getServerAccessContext()
  if (!ctx || !canManageItTickets(ctx.access.accessLevel)) {
    return { success: false, error: 'Forbidden: IT Admin, Admin, or Director access required.' }
  }

  const db = await getMongoDb()
  const ticket = await db
    .collection<ITTicket>('hr_it_tickets')
    .findOne({ id: ticketId }, { projection: { _id: 0 } })
  if (!ticket) return { success: false, error: 'Ticket not found' }

  const now = new Date().toISOString()
  await db.collection('hr_it_tickets').updateOne(
    { id: ticketId },
    {
      $set: {
        status,
        resolved_at: status === 'resolved' || status === 'closed' ? now : null,
        updated_at: now,
      },
    }
  )

  Promise.resolve()
    .then(async () => {
      const profileMap = await getProfileMap([ticket.user_id])
      const owner = profileMap.get(ticket.user_id)
      if (owner?.email) {
        await sendITTicketStatusEmail({
          to: owner.email,
          recipientName: owner.display_name || owner.full_name || 'Employee',
          ticketNumber: ticket.ticket_number,
          ticketTitle: ticket.title,
          newStatus: status,
        })
      }
    })
    .catch(() => {})

  revalidatePath('/it')
  revalidatePath(`/it/${ticketId}`)
  revalidatePath('/admin/it')
  return { success: true }
}

// ── Admin: update priority or assignee ────────────────────────

export async function updateITTicketMeta(
  ticketId: string,
  updates: { priority?: string; assigned_to?: string | null }
): Promise<{ success: boolean; error?: string }> {
  const ctx = await getServerAccessContext()
  if (!ctx || !canManageItTickets(ctx.access.accessLevel)) {
    return { success: false, error: 'Forbidden: IT Admin, Admin, or Director access required.' }
  }

  const db = await getMongoDb()
  await db.collection('hr_it_tickets').updateOne(
    { id: ticketId },
    { $set: { ...updates, updated_at: new Date().toISOString() } }
  )

  revalidatePath(`/it/${ticketId}`)
  revalidatePath('/admin/it')
  return { success: true }
}

// ── Delete attachment ─────────────────────────────────────────

export async function deleteITAttachment(attachmentId: string): Promise<{ success: boolean }> {
  const ctx = await getServerAccessContext()
  if (!ctx) return { success: false }

  const db = await getMongoDb()
  const att = await db
    .collection<ITTicketAttachment>('hr_it_ticket_attachments')
    .findOne({ id: attachmentId }, { projection: { _id: 0 } })
  if (!att) return { success: false }

  if (!canManageItTickets(ctx.access.accessLevel) && att.user_id !== ctx.userId) {
    return { success: false }
  }

  await db.collection('hr_it_ticket_attachments').deleteOne({ id: attachmentId })
  revalidatePath(`/it/${att.ticket_id}`)
  return { success: true }
}

// ── Get IT staff list for assignee picker ─────────────────────

export async function getITStaffList(): Promise<{ id: string; name: string }[]> {
  const { data } = await supabaseAdmin
    .from('user_profiles')
    .select('id, full_name, display_name')
    .eq('is_active', true)
    .order('full_name')
  return (data ?? []).map((u: any) => ({
    id: u.id,
    name: u.display_name || u.full_name || 'Unknown',
  }))
}

// ── Admin stats ───────────────────────────────────────────────

export async function getITTicketStats(): Promise<{
  open: number
  in_progress: number
  waiting_on_user: number
  resolved: number
  total: number
}> {
  const ctx = await getServerAccessContext()
  if (!ctx || !canManageItTickets(ctx.access.accessLevel)) {
    return { open: 0, in_progress: 0, waiting_on_user: 0, resolved: 0, total: 0 }
  }

  const db = await getMongoDb()
  const rows = await db
    .collection<{ status: string }>('hr_it_tickets')
    .find({ deleted_at: null }, { projection: { _id: 0, status: 1 } })
    .toArray()

  return {
    open: rows.filter((t) => t.status === 'open').length,
    in_progress: rows.filter((t) => t.status === 'in_progress').length,
    waiting_on_user: rows.filter((t) => t.status === 'waiting_on_user').length,
    resolved: rows.filter((t) => t.status === 'resolved').length,
    total: rows.length,
  }
}

// ── Save attachment record ────────────────────────────────────

export async function saveAttachmentRecord(params: {
  ticketId: string
  commentId?: string | null
  fileName: string
  filePath: string
  fileSize: number
  mimeType: string
}): Promise<{ success: boolean; error?: string }> {
  const ctx = await getServerAccessContext()
  if (!ctx) return { success: false, error: 'Unauthorized' }

  const db = await getMongoDb()
  const ticket = await db
    .collection<ITTicket>('hr_it_tickets')
    .findOne({ id: params.ticketId }, { projection: { _id: 0, user_id: 1 } })
  if (!ticket) return { success: false, error: 'Ticket not found' }

  if (!canManageItTickets(ctx.access.accessLevel) && ticket.user_id !== ctx.userId) {
    return { success: false, error: 'Forbidden' }
  }

  await db.collection('hr_it_ticket_attachments').insertOne({
    id: randomUUID(),
    ticket_id: params.ticketId,
    comment_id: params.commentId ?? null,
    user_id: ctx.userId,
    file_name: params.fileName,
    file_path: params.filePath,
    file_size: params.fileSize,
    mime_type: params.mimeType,
    created_at: new Date().toISOString(),
  })

  revalidatePath(`/it/${params.ticketId}`)
  return { success: true }
}

export async function getAttachmentUrl(filePath: string): Promise<string | null> {
  if (filePath.startsWith('http://') || filePath.startsWith('https://')) return filePath
  const { data } = await supabaseAdmin.storage
    .from('it-attachments')
    .createSignedUrl(filePath, 3600)
  return data?.signedUrl ?? null
}
