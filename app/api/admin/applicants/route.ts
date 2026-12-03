import { NextResponse, type NextRequest } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { getSupabase2Admin } from '@/lib/supabase/admin2'
import { getLarkTenantAccessToken } from '@/lib/lark'
import { listSanityPassportPhotosMap, deleteSanityPassportPhotosByEmail } from '@/lib/sanity'

function normalizeEmailKey(email: string): string {
  return email
    .trim()
    .toLowerCase()
    .replace(/@/g, '_at_')
    .replace(/[^a-z0-9._-]/g, '_')
}

const LARK_API_BASE = 'https://open.larksuite.com/open-apis'
const BASE_TOKEN = process.env.LARK_HIRING_BASE_TOKEN?.trim() || 'UPjZbxNA3asuOasy0AgjChX6pbf'
const TABLE_ID = process.env.LARK_HIRING_TABLE_ID?.trim() || 'tblHU7E2Zrft5keP'

const ALLOWED_ROLES = new Set(['admin', 'director', 'manager'])

async function requireHrOrAdmin() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return { ok: false as const, status: 401, error: 'Unauthorized' }
  }

  const { data: roleRows } = await supabaseAdmin
    .from('user_roles')
    .select('role')
    .eq('user_id', user.id)

  const roles = (roleRows || []).map((r: { role: string }) => String(r.role).toLowerCase())
  const allowed = roles.some((r) => ALLOWED_ROLES.has(r))
  if (!allowed) {
    return { ok: false as const, status: 403, error: 'Restricted to Founder & HR admins only.' }
  }

  return { ok: true as const, user }
}

function readTextField(val: unknown): string {
  if (typeof val === 'string') return val.trim()
  if (Array.isArray(val)) {
    return val
      .map((item) => (typeof item === 'string' ? item : (item as { text?: string })?.text || ''))
      .filter(Boolean)
      .join(', ')
      .trim()
  }
  return ''
}

export async function GET() {
  const guard = await requireHrOrAdmin()
  if (!guard.ok) {
    return NextResponse.json({ error: guard.error }, { status: guard.status })
  }

  try {
    const token = await getLarkTenantAccessToken()
    const sb2 = getSupabase2Admin()

    const [res, sb2FilesRes, passportPhotoMap] = await Promise.all([
      fetch(
        `${LARK_API_BASE}/bitable/v1/apps/${BASE_TOKEN}/tables/${TABLE_ID}/records?page_size=100`,
        {
          headers: { Authorization: `Bearer ${token}` },
          cache: 'no-store',
        }
      ),
      sb2
        ? sb2.storage.from('resumes').list('', { limit: 500, sortBy: { column: 'created_at', order: 'desc' } })
        : Promise.resolve({ data: [], error: null }),
      listSanityPassportPhotosMap(),
    ])

    // Index Supabase 2 resumes by normalized candidate email prefix
    const sb2ResumesByEmail = new Map<string, Array<{ file_token: string; name: string; size: number }>>()
    for (const obj of sb2FilesRes.data ?? []) {
      const parts = obj.name.split('__')
      if (parts.length < 3) continue
      const emailKey = parts[0]
      const cleanName = parts.slice(2).join('__') || 'Resume.pdf'
      const list = sb2ResumesByEmail.get(emailKey) ?? []
      list.push({
        file_token: `sb2:${obj.name}`,
        name: cleanName,
        size: Number((obj.metadata as any)?.size) || 0,
      })
      sb2ResumesByEmail.set(emailKey, list)
    }

    const data = (await res.json()) as {
      code: number
      msg?: string
      data?: {
        items?: Array<{
          record_id: string
          fields?: Record<string, unknown>
        }>
      }
    }

    if (!res.ok || data.code !== 0) {
      return NextResponse.json(
        { error: `Lark Bitable error (${data.code}): ${data.msg || res.statusText}` },
        { status: 502 }
      )
    }

    const items = (data.data?.items || [])
      .map((rec) => {
        const f = rec.fields || {}
        const candidateName = readTextField(f['Candidate Name'])
        const email = readTextField(f['Email'])
        const phone = readTextField(f['Phone Number'])
        const sb2Resumes = email ? sb2ResumesByEmail.get(normalizeEmailKey(email)) ?? [] : []
        const resumesRaw = Array.isArray(f['Resume']) ? f['Resume'] : []
        const larkResumes = resumesRaw
          .map((r: unknown) => {
            const obj = r as { file_token?: string; name?: string; size?: number }
            return obj?.file_token
              ? { file_token: obj.file_token, name: obj.name || 'Resume.pdf', size: obj.size || 0 }
              : null
          })
          .filter(Boolean)
        const resumes = [...sb2Resumes, ...larkResumes]
        const passportPhotoUrl = email ? passportPhotoMap.get(normalizeEmailKey(email)) ?? null : null

        return {
          recordId: rec.record_id,
          candidateName,
          email,
          phone,
          passportPhotoUrl,
          channel: readTextField(f['Submission Channel']),
          resumeEvaluation: readTextField(f['Resume Evaluation']) || 'To be evaluated',
          interviewProgress: readTextField(f['Interview Progress']),
          offerStatus: readTextField(f['Offer Status']),
          hiringStatus: readTextField(f['Hiring Status']),
          verified: Boolean(f['Checkbox']),
          tags: Array.isArray(f['Multiple Options']) ? (f['Multiple Options'] as string[]) : [],
          resumes,
        }
      })
      .filter((row) => Boolean(row.candidateName || row.email || row.phone))
      .reverse()

    return NextResponse.json({
      applicants: items,
      baseUrl: `https://sjp924zz9ubo.jp.larksuite.com/base/${BASE_TOKEN}?table=${TABLE_ID}`,
    })
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to load applicants' },
      { status: 500 }
    )
  }
}

async function purgeRejectedCandidate(recordId: string, emailHint?: string) {
  const token = await getLarkTenantAccessToken()
  let candidateEmail = (emailHint || '').trim().toLowerCase()

  // 1. If email not provided, read it from Lark record before deleting
  if (!candidateEmail) {
    try {
      const getRes = await fetch(
        `${LARK_API_BASE}/bitable/v1/apps/${BASE_TOKEN}/tables/${TABLE_ID}/records/${encodeURIComponent(recordId)}`,
        { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' }
      )
      if (getRes.ok) {
        const getJson = (await getRes.json()) as { data?: { record?: { fields?: Record<string, unknown> } } }
        candidateEmail = readTextField(getJson.data?.record?.fields?.['Email']).toLowerCase()
      }
    } catch {
      // Proceed with deletion
    }
  }

  // 2. Delete candidate record from Lark Base (removes Name, Email, Phone, Channel, Evaluation, etc.)
  const delRes = await fetch(
    `${LARK_API_BASE}/bitable/v1/apps/${BASE_TOKEN}/tables/${TABLE_ID}/records/${encodeURIComponent(recordId)}`,
    {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
      cache: 'no-store',
    }
  )
  const delJson = (await delRes.json().catch(() => ({}))) as { code?: number; msg?: string }
  if (!delRes.ok || (delJson.code !== undefined && delJson.code !== 0)) {
    throw new Error(`Lark delete failed (${delJson.code}): ${delJson.msg || delRes.statusText}`)
  }

  let deletedResumes = 0
  let deletedPhotos = 0

  if (candidateEmail) {
    const emailPrefix = `${normalizeEmailKey(candidateEmail)}__`
    const sb2 = getSupabase2Admin()

    // 3. Delete all candidate resume files from Supabase 2 private "resumes" bucket
    if (sb2) {
      try {
        const { data: files } = await sb2.storage.from('resumes').list('', { limit: 500 })
        const matching = (files ?? [])
          .map((f) => f.name)
          .filter((name) => name.startsWith(emailPrefix))
        if (matching.length > 0) {
          await sb2.storage.from('resumes').remove(matching)
          deletedResumes = matching.length
        }
      } catch {
        // Best-effort cleanup
      }

      // 4. Delete any unlinked job assignment row for this rejected email
      try {
        await sb2
          .from('employee_job_assignments')
          .delete()
          .eq('employee_email', candidateEmail)
          .is('user_id', null)
      } catch {
        // Table may not exist yet
      }
    }

    // 5. Delete candidate's passport photo(s) from Sanity CDN
    deletedPhotos = await deleteSanityPassportPhotosByEmail(candidateEmail)
  }

  return { purged: true, email: candidateEmail, deletedResumes, deletedPhotos }
}

export async function PATCH(request: NextRequest) {
  const guard = await requireHrOrAdmin()
  if (!guard.ok) {
    return NextResponse.json({ error: guard.error }, { status: guard.status })
  }

  try {
    const body = (await request.json()) as {
      recordId?: string
      email?: string
      resumeEvaluation?: string
      interviewProgress?: string
      offerStatus?: string
      hiringStatus?: string
    }

    if (!body.recordId) {
      return NextResponse.json({ error: 'recordId is required' }, { status: 400 })
    }

    // When Admin/HR rejects a candidate -> permanently purge ALL associated data (Name, Email, Phone, Resume, Photo)
    if (body.resumeEvaluation === 'Rejected' || body.hiringStatus === 'Not hired') {
      const result = await purgeRejectedCandidate(body.recordId, body.email)
      return NextResponse.json({ success: true, ...result })
    }

    const fields: Record<string, string> = {}
    if (body.resumeEvaluation !== undefined) fields['Resume Evaluation'] = body.resumeEvaluation
    if (body.interviewProgress !== undefined) fields['Interview Progress'] = body.interviewProgress
    if (body.offerStatus !== undefined) fields['Offer Status'] = body.offerStatus
    if (body.hiringStatus !== undefined) fields['Hiring Status'] = body.hiringStatus

    const token = await getLarkTenantAccessToken()
    const res = await fetch(
      `${LARK_API_BASE}/bitable/v1/apps/${BASE_TOKEN}/tables/${TABLE_ID}/records/${encodeURIComponent(body.recordId)}`,
      {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ fields }),
        cache: 'no-store',
      }
    )

    const data = (await res.json()) as { code: number; msg?: string }
    if (!res.ok || data.code !== 0) {
      return NextResponse.json(
        { error: `Lark update failed (${data.code}): ${data.msg || res.statusText}` },
        { status: 502 }
      )
    }

    return NextResponse.json({ success: true, purged: false })
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to update applicant' },
      { status: 500 }
    )
  }
}

export async function DELETE(request: NextRequest) {
  const guard = await requireHrOrAdmin()
  if (!guard.ok) {
    return NextResponse.json({ error: guard.error }, { status: guard.status })
  }

  try {
    const url = new URL(request.url)
    const recordId = url.searchParams.get('recordId')?.trim()
    const email = url.searchParams.get('email')?.trim() || undefined
    if (!recordId) {
      return NextResponse.json({ error: 'recordId is required' }, { status: 400 })
    }
    const result = await purgeRejectedCandidate(recordId, email)
    return NextResponse.json({ success: true, ...result })
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to purge applicant' },
      { status: 500 }
    )
  }
}
