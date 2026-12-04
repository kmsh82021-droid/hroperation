// Server-side Sanity.io Assets CDN client (100 GB free storage + 100 GB/mo bandwidth)
// Used for applicant passport photos & employee profile pictures.

const SANITY_API_VERSION = '2024-05-01'

function getSanityConfig() {
  const projectId = (process.env.SANITY_PROJECT_ID || '').trim()
  const dataset = (process.env.SANITY_DATASET || 'production').trim()
  const token = (process.env.SANITY_API_TOKEN || '').trim()
  return { projectId, dataset, token, configured: Boolean(projectId && token) }
}

export function normalizeSanityEmailKey(email: string): string {
  return email
    .trim()
    .toLowerCase()
    .replace(/@/g, '_at_')
    .replace(/[^a-z0-9._-]/g, '_')
}

export async function uploadPassportPhotoToSanity(params: {
  buffer: Buffer
  filename: string
  mimeType: string
  email: string
}): Promise<{ url: string; assetId: string }> {
  const cfg = getSanityConfig()
  if (!cfg.configured) {
    throw new Error('Sanity CDN (SANITY_PROJECT_ID / SANITY_API_TOKEN) is not configured.')
  }

  const ext = (params.filename.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg'
  const safeEmail = normalizeSanityEmailKey(params.email)
  const storedFilename = `${safeEmail}__passport__${Date.now()}.${ext}`

  const res = await fetch(
    `https://${cfg.projectId}.api.sanity.io/v${SANITY_API_VERSION}/assets/images/${cfg.dataset}?filename=${encodeURIComponent(storedFilename)}`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.token}`,
        'Content-Type': params.mimeType || 'image/jpeg',
      },
      body: new Uint8Array(params.buffer),
      cache: 'no-store',
    }
  )

  const json = (await res.json().catch(() => ({}))) as {
    document?: { _id?: string; url?: string }
    message?: string
  }

  if (!res.ok || !json.document?.url || !json.document?._id) {
    throw new Error(`Sanity image upload failed (${res.status}): ${json.message || res.statusText}`)
  }

  return { url: json.document.url, assetId: json.document._id }
}

/**
 * Uploads an employee onboarding verification document (PDF/JPG/PNG/WebP)
 * strictly to Sanity.io Assets CDN (nsc0bk6g).
 */
export async function uploadOnboardingDocumentToSanity(params: {
  buffer: Buffer
  filename: string
  mimeType: string
  email: string
  docType: string
}): Promise<{ url: string; assetId: string; filename: string }> {
  const cfg = getSanityConfig()
  if (!cfg.configured) {
    throw new Error('Sanity CDN (SANITY_PROJECT_ID / SANITY_API_TOKEN) is not configured.')
  }

  const isImage = (params.mimeType || '').toLowerCase().startsWith('image/')
  const endpoint = isImage ? 'images' : 'files'
  const ext =
    (params.filename.split('.').pop() || (isImage ? 'jpg' : 'pdf'))
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '') || (isImage ? 'jpg' : 'pdf')
  const safeEmail = normalizeSanityEmailKey(params.email)
  const safeDoc = params.docType.toLowerCase().replace(/[^a-z0-9_-]/g, '')
  const storedFilename = `${safeEmail}__doc_${safeDoc}__${Date.now()}.${ext}`

  const res = await fetch(
    `https://${cfg.projectId}.api.sanity.io/v${SANITY_API_VERSION}/assets/${endpoint}/${cfg.dataset}?filename=${encodeURIComponent(storedFilename)}`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.token}`,
        'Content-Type': params.mimeType || 'application/pdf',
      },
      body: new Uint8Array(params.buffer),
      cache: 'no-store',
    }
  )

  const json = (await res.json().catch(() => ({}))) as {
    document?: { _id?: string; url?: string }
    message?: string
  }

  if (!res.ok || !json.document?.url || !json.document?._id) {
    throw new Error(`Sanity document upload failed (${res.status}): ${json.message || res.statusText}`)
  }

  return {
    url: json.document.url,
    assetId: json.document._id,
    filename: params.filename || `${safeDoc}.${ext}`,
  }
}

/**
 * Fetches latest passport/profile photo URLs from Sanity indexed by normalized email key.
 */
export async function listSanityPassportPhotosMap(): Promise<Map<string, string>> {
  const map = new Map<string, string>()
  const cfg = getSanityConfig()
  if (!cfg.configured) return map

  try {
    const query = `*[_type == "sanity.imageAsset" && originalFilename match "*__passport__*"] | order(_createdAt desc) [0...300] { originalFilename, url }`
    const res = await fetch(
      `https://${cfg.projectId}.api.sanity.io/v${SANITY_API_VERSION}/data/query/${cfg.dataset}?query=${encodeURIComponent(query)}`,
      {
        headers: { Authorization: `Bearer ${cfg.token}` },
        cache: 'no-store',
      }
    )
    if (!res.ok) return map
    const json = (await res.json()) as {
      result?: Array<{ originalFilename?: string; url?: string }>
    }
    for (const item of json.result ?? []) {
      if (!item.originalFilename || !item.url) continue
      const emailKey = item.originalFilename.split('__passport__')[0]
      if (emailKey && !map.has(emailKey)) {
        map.set(emailKey, item.url)
      }
    }
  } catch {
    // Non-blocking fallback
  }

  return map
}

export async function findSanityPassportPhotoByEmail(email: string): Promise<string | null> {
  const cfg = getSanityConfig()
  if (!cfg.configured || !email) return null

  try {
    const emailKey = normalizeSanityEmailKey(email)
    const query = `*[_type == "sanity.imageAsset" && originalFilename match "${emailKey}__passport__*"] | order(_createdAt desc) [0] { url }`
    const res = await fetch(
      `https://${cfg.projectId}.api.sanity.io/v${SANITY_API_VERSION}/data/query/${cfg.dataset}?query=${encodeURIComponent(query)}`,
      {
        headers: { Authorization: `Bearer ${cfg.token}` },
        cache: 'no-store',
      }
    )
    if (!res.ok) return null
    const json = (await res.json()) as { result?: { url?: string } | null }
    return json.result?.url || null
  } catch {
    return null
  }
}

/**
 * Deletes all Sanity passport photo assets belonging to a rejected applicant email.
 */
export async function deleteSanityPassportPhotosByEmail(email: string): Promise<number> {
  const cfg = getSanityConfig()
  if (!cfg.configured || !email) return 0

  try {
    const emailKey = normalizeSanityEmailKey(email)
    const query = `*[_type == "sanity.imageAsset" && originalFilename match "${emailKey}__passport__*"]._id`
    const res = await fetch(
      `https://${cfg.projectId}.api.sanity.io/v${SANITY_API_VERSION}/data/query/${cfg.dataset}?query=${encodeURIComponent(query)}`,
      {
        headers: { Authorization: `Bearer ${cfg.token}` },
        cache: 'no-store',
      }
    )
    if (!res.ok) return 0
    const json = (await res.json()) as { result?: string[] }
    const ids = (json.result ?? []).filter(Boolean)
    if (ids.length === 0) return 0

    await fetch(
      `https://${cfg.projectId}.api.sanity.io/v${SANITY_API_VERSION}/data/mutate/${cfg.dataset}`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${cfg.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ mutations: ids.map((id) => ({ delete: { id } })) }),
        cache: 'no-store',
      }
    )
    return ids.length
  } catch {
    return 0
  }
}

/**
 * Deletes raw onboarding KYC documents (Aadhaar / PAN) from Sanity CDN
 * per Aadhaar Act §29 & Zivic Nexus Privacy Policy §5(b).
 */
export async function deleteSanityOnboardingDoc(params: {
  email?: string | null
  docType: string
  assetUrl?: string | null
}): Promise<number> {
  const cfg = getSanityConfig()
  if (!cfg.configured) return 0

  try {
    const safeDoc = params.docType.toLowerCase().replace(/[^a-z0-9_-]/g, '')
    const filters: string[] = []
    if (params.assetUrl && params.assetUrl.startsWith('https://cdn.sanity.io/')) {
      const escapedUrl = params.assetUrl.replace(/"/g, '\\"')
      filters.push(`url == "${escapedUrl}"`)
    }
    if (params.email) {
      const emailKey = normalizeSanityEmailKey(params.email)
      filters.push(`originalFilename match "${emailKey}__doc_${safeDoc}__*"`)
    }
    if (filters.length === 0) return 0

    const query = `*[_type in ["sanity.imageAsset", "sanity.fileAsset"] && (${filters.join(' || ')})]._id`
    const res = await fetch(
      `https://${cfg.projectId}.api.sanity.io/v${SANITY_API_VERSION}/data/query/${cfg.dataset}?query=${encodeURIComponent(query)}`,
      {
        headers: { Authorization: `Bearer ${cfg.token}` },
        cache: 'no-store',
      }
    )
    if (!res.ok) return 0
    const json = (await res.json()) as { result?: string[] }
    const ids = (json.result ?? []).filter(Boolean)
    if (ids.length === 0) return 0

    await fetch(
      `https://${cfg.projectId}.api.sanity.io/v${SANITY_API_VERSION}/data/mutate/${cfg.dataset}`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${cfg.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ mutations: ids.map((id) => ({ delete: { id } })) }),
        cache: 'no-store',
      }
    )
    return ids.length
  } catch {
    return 0
  }
}
