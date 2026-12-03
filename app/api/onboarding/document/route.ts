import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { uploadOnboardingDocumentToSanity } from '@/lib/sanity'

export const dynamic = 'force-dynamic'

const ALLOWED_DOC_TYPES = new Set([
  'tenth',
  'twelfth',
  'graduation',
  'aadhaar',
  'pan',
  'character',
])

const ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
])

const MAX_DOC_BYTES = 5 * 1024 * 1024 // 5 MB

export async function POST(request: Request) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const formData = await request.formData()
  const file = formData.get('file') as File | null
  const docType = String(formData.get('docType') || '').trim().toLowerCase()

  if (!ALLOWED_DOC_TYPES.has(docType)) {
    return NextResponse.json({ error: 'Invalid document type.' }, { status: 400 })
  }

  if (!file || file.size === 0) {
    return NextResponse.json({ error: 'Please select a file to upload.' }, { status: 400 })
  }

  if (file.size > MAX_DOC_BYTES) {
    return NextResponse.json({ error: 'Document must be under 5 MB.' }, { status: 400 })
  }

  const mimeType = (file.type || 'application/pdf').toLowerCase()
  if (!ALLOWED_MIME_TYPES.has(mimeType)) {
    return NextResponse.json(
      { error: 'Only PDF, JPG, PNG, or WebP files are allowed.' },
      { status: 400 }
    )
  }

  try {
    const buffer = Buffer.from(await file.arrayBuffer())
    const uploaded = await uploadOnboardingDocumentToSanity({
      buffer,
      filename: file.name || `${docType}.pdf`,
      mimeType,
      email: user.email || user.id,
      docType,
    })

    return NextResponse.json({
      success: true,
      docType,
      url: uploaded.url,
      name: uploaded.filename,
    })
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to upload document to Sanity.' },
      { status: 500 }
    )
  }
}
