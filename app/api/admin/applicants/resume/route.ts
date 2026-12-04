import { NextResponse, type NextRequest } from 'next/server'
import { getSupabase2Admin } from '@/lib/supabase/admin2'
import { getLarkTenantAccessToken } from '@/lib/lark'
import { getServerAccessContext } from '@/lib/rbac-server'
import { canViewApplicants } from '@/lib/rbac'

const LARK_API_BASE = 'https://open.larksuite.com/open-apis'

export async function GET(request: NextRequest) {
  const caller = await getServerAccessContext()
  if (!caller) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  if (!canViewApplicants(caller.access.accessLevel)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const url = new URL(request.url)
  const fileToken = url.searchParams.get('file_token')?.trim()
  const filename = (url.searchParams.get('name') || 'resume.pdf').replace(/["\r\n]/g, '')

  if (!fileToken) {
    return NextResponse.json({ error: 'Missing file_token' }, { status: 400 })
  }

  try {
    // 1. Primary: Supabase 2 (wspinrmafrhwpgaegqni) private "resumes" bucket
    if (fileToken.startsWith('sb2:')) {
      const objectName = fileToken.slice(4)
      const sb2 = getSupabase2Admin()
      if (!sb2) {
        return NextResponse.json({ error: 'Supabase 2 is not configured' }, { status: 500 })
      }
      const { data: blob, error: dlErr } = await sb2.storage.from('resumes').download(objectName)
      if (dlErr || !blob) {
        return NextResponse.json(
          { error: dlErr?.message || 'Could not download resume from Supabase 2' },
          { status: 502 }
        )
      }
      const arrayBuffer = await blob.arrayBuffer()
      const contentType = blob.type || 'application/pdf'
      return new NextResponse(arrayBuffer, {
        status: 200,
        headers: {
          'Content-Type': contentType,
          'Content-Disposition': `inline; filename="${filename}"`,
        },
      })
    }

    // 2. Legacy fallback: Lark Drive
    const token = await getLarkTenantAccessToken()
    const res = await fetch(
      `${LARK_API_BASE}/drive/v1/medias/${encodeURIComponent(fileToken)}/download`,
      {
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store',
      }
    )

    if (!res.ok) {
      return NextResponse.json({ error: 'Could not download resume from Lark' }, { status: 502 })
    }

    const arrayBuffer = await res.arrayBuffer()
    const contentType = res.headers.get('content-type') || 'application/pdf'

    return new NextResponse(arrayBuffer, {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Content-Disposition': `inline; filename="${filename}"`,
      },
    })
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Download error' },
      { status: 500 }
    )
  }
}
