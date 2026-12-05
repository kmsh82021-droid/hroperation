// ============================================================
// Lark Open Platform Client — Server-side only
// Handles tenant token caching, Bot notifications, Contacts,
// and Tasks for Zivic Nexus unified-hr-portal.
// NEVER import in client components.
// ============================================================

const LARK_API_BASE = 'https://open.larksuite.com/open-apis'

let cachedToken: { token: string; expiresAt: number } | null = null

export function isLarkConfigured(): boolean {
  return Boolean(process.env.LARK_APP_ID && process.env.LARK_APP_SECRET)
}

export async function getLarkTenantAccessToken(): Promise<string> {
  if (!isLarkConfigured()) {
    throw new Error('[Lark] LARK_APP_ID and LARK_APP_SECRET are not configured')
  }

  const now = Date.now()
  if (cachedToken && cachedToken.expiresAt > now + 60_000) {
    return cachedToken.token
  }

  const res = await fetch(`${LARK_API_BASE}/auth/v3/tenant_access_token/internal`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      app_id: process.env.LARK_APP_ID,
      app_secret: process.env.LARK_APP_SECRET,
    }),
    cache: 'no-store',
  })

  const data = (await res.json()) as {
    code: number
    msg: string
    tenant_access_token?: string
    expire?: number
  }

  if (!res.ok || data.code !== 0 || !data.tenant_access_token) {
    throw new Error(`[Lark] Token fetch failed (${data.code}): ${data.msg || res.statusText}`)
  }

  cachedToken = {
    token: data.tenant_access_token,
    expiresAt: now + (data.expire ?? 7200) * 1000,
  }

  return cachedToken.token
}

export interface LarkBotCardResult {
  success: boolean
  messageId?: string
  error?: string
}

/**
 * Sends a clean interactive card notification directly to a Lark user by email.
 * Uses receive_id_type=email so no manual Lark user_id mapping is required.
 */
export async function sendLarkBotCardToEmail(
  recipientEmail: string,
  title: string,
  markdownBody: string,
  headerColor: 'blue' | 'green' | 'orange' | 'red' | 'wathet' = 'blue'
): Promise<LarkBotCardResult> {
  if (!isLarkConfigured()) {
    return { success: false, error: 'Lark not configured' }
  }

  const cleanEmail = recipientEmail.trim().toLowerCase()
  if (!cleanEmail || !cleanEmail.includes('@')) {
    return { success: false, error: 'Invalid recipient email' }
  }

  try {
    const token = await getLarkTenantAccessToken()
    const card = {
      config: { wide_screen_mode: true },
      header: {
        template: headerColor,
        title: { tag: 'plain_text', content: title.slice(0, 120) },
      },
      elements: [
        {
          tag: 'div',
          text: {
            tag: 'lark_md',
            content: markdownBody.slice(0, 2000),
          },
        },
        {
          tag: 'note',
          elements: [
            { tag: 'plain_text', content: 'Zivic Nexus HR Portal' },
          ],
        },
      ],
    }

    const res = await fetch(`${LARK_API_BASE}/im/v1/messages?receive_id_type=email`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        receive_id: cleanEmail,
        msg_type: 'interactive',
        content: JSON.stringify(card),
      }),
      cache: 'no-store',
    })

    const data = (await res.json()) as {
      code: number
      msg: string
      data?: { message_id?: string }
    }

    if (!res.ok || data.code !== 0) {
      return { success: false, error: `Lark IM error (${data.code}): ${data.msg}` }
    }

    return { success: true, messageId: data.data?.message_id }
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Unknown Lark error',
    }
  }
}

export interface LarkDirectoryUser {
  open_id: string
  user_id?: string
  name: string
  email?: string
  mobile?: string
  job_title?: string
  status?: { is_activated?: boolean; is_resigned?: boolean }
}

/**
 * Lists active users in the Lark organization (root department_id = 0).
 */
export async function listLarkOrgUsers(): Promise<{
  success: boolean
  users: LarkDirectoryUser[]
  error?: string
}> {
  if (!isLarkConfigured()) {
    return { success: false, users: [], error: 'Lark not configured' }
  }

  try {
    const token = await getLarkTenantAccessToken()
    const res = await fetch(
      `${LARK_API_BASE}/contact/v3/users/find_by_department?department_id=0&page_size=50`,
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store',
      }
    )

    const data = (await res.json()) as {
      code: number
      msg: string
      data?: { items?: LarkDirectoryUser[] }
    }

    if (!res.ok || data.code !== 0) {
      return { success: false, users: [], error: `Lark Contacts error (${data.code}): ${data.msg}` }
    }

    return { success: true, users: data.data?.items ?? [] }
  } catch (err) {
    return {
      success: false,
      users: [],
      error: err instanceof Error ? err.message : 'Unknown Lark error',
    }
  }
}

export interface LarkDepartment {
  open_department_id: string
  department_id?: string
  name: string
  parent_department_id?: string
  leader_user_id?: string
  member_count?: number
  status?: { is_deleted?: boolean }
}

/**
 * Lists all active departments in the Lark organization (recursively from root 0).
 */
export async function listLarkDepartments(): Promise<{
  success: boolean
  departments: LarkDepartment[]
  error?: string
}> {
  if (!isLarkConfigured()) {
    return { success: false, departments: [], error: 'Lark not configured' }
  }

  try {
    const token = await getLarkTenantAccessToken()
    const departments: LarkDepartment[] = []
    let pageToken: string | undefined

    for (let page = 0; page < 10; page++) {
      const qs = new URLSearchParams({
        department_id_type: 'open_department_id',
        fetch_child: 'true',
        page_size: '50',
      })
      if (pageToken) qs.set('page_token', pageToken)

      const res = await fetch(
        `${LARK_API_BASE}/contact/v3/departments/0/children?${qs.toString()}`,
        {
          method: 'GET',
          headers: { Authorization: `Bearer ${token}` },
          cache: 'no-store',
        }
      )

      const data = (await res.json()) as {
        code: number
        msg: string
        data?: {
          items?: LarkDepartment[]
          has_more?: boolean
          page_token?: string
        }
      }

      if (!res.ok || data.code !== 0) {
        return {
          success: false,
          departments: [],
          error: `Lark Departments error (${data.code}): ${data.msg}`,
        }
      }

      for (const item of data.data?.items ?? []) {
        if (item.name && !item.status?.is_deleted) {
          departments.push(item)
        }
      }

      if (!data.data?.has_more || !data.data?.page_token) break
      pageToken = data.data.page_token
    }

    return { success: true, departments }
  } catch (err) {
    return {
      success: false,
      departments: [],
      error: err instanceof Error ? err.message : 'Unknown Lark error',
    }
  }
}
