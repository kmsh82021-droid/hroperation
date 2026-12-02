// ============================================================
// Audit Log Helper — Server-side only
// Writes immutable audit entries to Cloudflare D1 (5 GB free)
// to keep Supabase 1 lean, with automatic fallback to Supabase.
// ============================================================

import { randomUUID } from 'node:crypto'
import { supabaseAdmin } from '@/lib/supabase/admin'
import type { AuditAction, Json } from '@/types/database'

interface AuditLogParams {
  actorId: string | null
  actorEmail?: string | null
  action: AuditAction
  entityTable: string
  entityId?: string | null
  beforeData?: Json
  afterData?: Json
  ipAddress?: string
  userAgent?: string
}

export interface AuditLogRow {
  id: string
  actor_id: string | null
  actor_email: string | null
  action: string
  entity_table: string
  entity_id: string | null
  before_data: unknown
  after_data: unknown
  ip_address: string | null
  user_agent: string | null
  created_at: string
}

function getCloudflareD1Config() {
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID?.trim()
  const dbId = process.env.CLOUDFLARE_DB_ID?.trim()
  const token = process.env.CLOUDFLARE_API_TOKEN?.trim()
  if (!accountId || !dbId || !token) return null
  return {
    url: `https://api.cloudflare.com/client/v4/accounts/${accountId}/d1/database/${dbId}/query`,
    token,
  }
}

async function queryCloudflareD1(sql: string, params: unknown[] = []) {
  const cfg = getCloudflareD1Config()
  if (!cfg) return null

  const res = await fetch(cfg.url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cfg.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ sql, params }),
    cache: 'no-store',
  })

  const data = (await res.json()) as {
    success?: boolean
    result?: Array<{ results?: unknown[] }>
    errors?: Array<{ message?: string }>
  }

  if (!res.ok || !data.success) {
    throw new Error(data.errors?.[0]?.message || `Cloudflare D1 error (${res.status})`)
  }
  return data.result?.[0]?.results ?? []
}

export async function writeAuditLog(params: AuditLogParams): Promise<void> {
  const nowIso = new Date().toISOString()

  if (getCloudflareD1Config()) {
    try {
      await queryCloudflareD1(
        `INSERT INTO audit_logs (id, actor_id, actor_email, action, entity_table, entity_id, before_data, after_data, ip_address, user_agent, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          randomUUID(),
          params.actorId ?? null,
          params.actorEmail ?? null,
          params.action,
          params.entityTable,
          params.entityId ?? null,
          params.beforeData !== undefined ? JSON.stringify(params.beforeData) : null,
          params.afterData !== undefined ? JSON.stringify(params.afterData) : null,
          params.ipAddress ?? null,
          params.userAgent ?? null,
          nowIso,
        ]
      )
      return
    } catch (err) {
      console.error('[AuditLog] Cloudflare D1 write failed, falling back to Supabase:', err)
    }
  }

  const { error } = await supabaseAdmin.from('audit_logs').insert({
    actor_id: params.actorId,
    actor_email: params.actorEmail ?? null,
    action: params.action,
    entity_table: params.entityTable,
    entity_id: params.entityId ?? null,
    before_data: params.beforeData ?? null,
    after_data: params.afterData ?? null,
    ip_address: params.ipAddress ?? null,
    user_agent: params.userAgent ?? null,
  })

  if (error) {
    console.error('[AuditLog] Failed to write audit log:', error.message)
  }
}

export async function readRecentAuditLogs(limit = 100): Promise<AuditLogRow[]> {
  if (getCloudflareD1Config()) {
    try {
      const rows = (await queryCloudflareD1(
        `SELECT id, actor_id, actor_email, action, entity_table, entity_id, before_data, after_data, ip_address, user_agent, created_at
         FROM audit_logs
         ORDER BY created_at DESC
         LIMIT ?`,
        [limit]
      )) as AuditLogRow[] | null
      if (rows && rows.length > 0) {
        return rows
      }
    } catch (err) {
      console.error('[AuditLog] Cloudflare D1 read failed, falling back to Supabase:', err)
    }
  }

  const { data } = await supabaseAdmin
    .from('audit_logs')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(limit)

  return (data ?? []) as AuditLogRow[]
}

export async function deleteAuditLog(id: string): Promise<void> {
  if (getCloudflareD1Config()) {
    try {
      await queryCloudflareD1(`DELETE FROM audit_logs WHERE id = ?`, [id])
    } catch (err) {
      console.error('[AuditLog] Cloudflare D1 delete failed:', err)
    }
  }
  await supabaseAdmin.from('audit_logs').delete().eq('id', id)
}

export async function clearAllAuditLogs(): Promise<void> {
  if (getCloudflareD1Config()) {
    try {
      await queryCloudflareD1(`DELETE FROM audit_logs`)
    } catch (err) {
      console.error('[AuditLog] Cloudflare D1 clear failed:', err)
    }
  }
  await supabaseAdmin.from('audit_logs').delete().neq('id', '00000000-0000-0000-0000-000000000000')
}
