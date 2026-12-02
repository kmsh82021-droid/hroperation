import { NextResponse, type NextRequest } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { getLarkTenantAccessToken } from '@/lib/lark'

const LARK_API_BASE = 'https://open.larksuite.com/open-apis'
const BASE_TOKEN = process.env.LARK_HIRING_BASE_TOKEN?.trim() || 'UPjZbxNA3asuOasy0AgjChX6pbf'
const ROLES_TABLE_ID = process.env.LARK_ROLES_TABLE_ID?.trim() || 'tbl7s973br0C8JFb'

/**
 * Strictly Founder / Admin only — HRBPs & regular employees cannot add/delete open roles.
 */
async function requireStrictAdmin() {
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
  if (!roles.includes('admin')) {
    return { ok: false as const, status: 403, error: 'Only Founder / Admin can manage open roles.' }
  }

  return { ok: true as const, user }
}

function readText(val: unknown): string {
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
  const guard = await requireStrictAdmin()
  if (!guard.ok) {
    return NextResponse.json({ error: guard.error }, { status: guard.status })
  }

  try {
    const token = await getLarkTenantAccessToken()
    const res = await fetch(
      `${LARK_API_BASE}/bitable/v1/apps/${BASE_TOKEN}/tables/${ROLES_TABLE_ID}/records?page_size=100`,
      { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' }
    )
    const data = (await res.json()) as {
      code: number
      msg?: string
      data?: { items?: Array<{ record_id: string; fields?: Record<string, unknown> }> }
    }

    if (!res.ok || data.code !== 0) {
      return NextResponse.json(
        { error: `Lark error (${data.code}): ${data.msg || res.statusText}` },
        { status: 502 }
      )
    }

    const roles = (data.data?.items || [])
      .map((r) => {
        const f = r.fields || {}
        const rawType = readText(f['Recruitment Type'])
        return {
          recordId: r.record_id,
          title: readText(f['Position']),
          track: rawType.toLowerCase().includes('full') ? 'Full-Time' : 'Internship',
          department: readText(f['Department']) || 'Operations',
          location: readText(f['City']) || 'Lucknow',
          duration: readText(f['Salary and benefits']) || (rawType.toLowerCase().includes('full') ? 'Full-Time' : '3 – 6 Months'),
          highlights: readText(f['Job description']),
          status: readText(f['Status']) || 'Recruiting',
        }
      })
      .filter((r) => Boolean(r.title))

    return NextResponse.json({ roles })
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to load open roles' },
      { status: 500 }
    )
  }
}

export async function POST(request: NextRequest) {
  const guard = await requireStrictAdmin()
  if (!guard.ok) {
    return NextResponse.json({ error: guard.error }, { status: guard.status })
  }

  try {
    const body = (await request.json()) as {
      title?: string
      track?: 'Internship' | 'Full-Time'
      department?: string
      location?: string
      duration?: string
      highlights?: string
    }

    const title = body.title?.trim()
    if (!title) {
      return NextResponse.json({ error: 'Role title is required.' }, { status: 400 })
    }

    const isFullTime = body.track === 'Full-Time'
    const fields: Record<string, string> = {
      Position: title,
      'Recruitment Type': isFullTime ? 'Full-time' : 'Intern',
      Department: body.department?.trim() || 'Operations',
      City: body.location?.trim() || 'Lucknow',
      'Salary and benefits': body.duration?.trim() || (isFullTime ? 'Full-Time' : '3 – 6 Months'),
      'Job description': body.highlights?.trim() || '',
      Status: 'Recruiting',
    }

    const token = await getLarkTenantAccessToken()
    const res = await fetch(
      `${LARK_API_BASE}/bitable/v1/apps/${BASE_TOKEN}/tables/${ROLES_TABLE_ID}/records`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ fields }),
        cache: 'no-store',
      }
    )

    const data = (await res.json()) as {
      code: number
      msg?: string
      data?: { record?: { record_id?: string } }
    }

    if (!res.ok || data.code !== 0) {
      return NextResponse.json(
        { error: `Lark create role failed (${data.code}): ${data.msg || res.statusText}` },
        { status: 502 }
      )
    }

    return NextResponse.json({ success: true, recordId: data.data?.record?.record_id })
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to create role' },
      { status: 500 }
    )
  }
}

export async function PATCH(request: NextRequest) {
  const guard = await requireStrictAdmin()
  if (!guard.ok) {
    return NextResponse.json({ error: guard.error }, { status: guard.status })
  }

  try {
    const body = (await request.json()) as { recordId?: string; status?: 'Recruiting' | 'Not recruiting' }
    if (!body.recordId || !body.status) {
      return NextResponse.json({ error: 'recordId and status are required' }, { status: 400 })
    }

    const token = await getLarkTenantAccessToken()
    const res = await fetch(
      `${LARK_API_BASE}/bitable/v1/apps/${BASE_TOKEN}/tables/${ROLES_TABLE_ID}/records/${encodeURIComponent(body.recordId)}`,
      {
        method: 'PUT',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ fields: { Status: body.status } }),
        cache: 'no-store',
      }
    )

    const data = (await res.json()) as { code: number; msg?: string }
    if (!res.ok || data.code !== 0) {
      return NextResponse.json({ error: data.msg || 'Update failed' }, { status: 502 })
    }

    return NextResponse.json({ success: true })
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to update role' },
      { status: 500 }
    )
  }
}

export async function DELETE(request: NextRequest) {
  const guard = await requireStrictAdmin()
  if (!guard.ok) {
    return NextResponse.json({ error: guard.error }, { status: guard.status })
  }

  const recordId = new URL(request.url).searchParams.get('recordId')?.trim()
  if (!recordId) {
    return NextResponse.json({ error: 'recordId is required' }, { status: 400 })
  }

  try {
    const token = await getLarkTenantAccessToken()
    const res = await fetch(
      `${LARK_API_BASE}/bitable/v1/apps/${BASE_TOKEN}/tables/${ROLES_TABLE_ID}/records/${encodeURIComponent(recordId)}`,
      {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store',
      }
    )
    const data = (await res.json()) as { code: number; msg?: string }
    if (!res.ok || data.code !== 0) {
      return NextResponse.json({ error: data.msg || 'Delete failed' }, { status: 502 })
    }

    return NextResponse.json({ success: true })
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to delete role' },
      { status: 500 }
    )
  }
}
