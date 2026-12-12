// ============================================================
// Vercel On-Demand Tagged Data Cache Helper (Next.js 16)
// Sits in front of Supabase 1, Supabase 2, Cloudflare D1, and
// MongoDB on Vercel's Mumbai (bom1) Data Cache.
// - Reads hit Vercel Data Cache (0 DB queries until TTL or tag bust).
// - Writes call bustCacheTags(...) for instant global invalidation.
// - Gracefully bypasses outside Next.js runtime (e.g. `npm test`).
// ============================================================

import { unstable_cache, revalidateTag } from 'next/cache'

export const CACHE_TAGS = {
  STAFF_RBAC: 'staff-rbac',
  ORG_HIERARCHY: 'org-hierarchy',
  CAREER_ROLES: 'career-roles',
  MONGO_REGULARIZATIONS: 'mongo-regularizations',
  MONGO_PIP: 'mongo-pip',
  MONGO_STATUTORY: 'mongo-statutory',
  ATTENDANCE: (userId: string) => `att-${userId}`,
  USER_RBAC: (userId: string) => `rbac-${userId}`,
  USER_STATUTORY: (userId: string) => `statutory-${userId}`,
} as const

export async function cachedQuery<T>(
  keyParts: string[],
  tags: string[],
  revalidateSeconds: number,
  fn: () => Promise<T>
): Promise<T> {
  try {
    const cachedFn = unstable_cache(fn, keyParts, {
      tags,
      revalidate: revalidateSeconds,
    })
    return await cachedFn()
  } catch {
    // Fallback cleanly outside Next.js incrementalCache context (e.g. unit tests / scripts)
    return fn()
  }
}

export function bustCacheTags(...tags: string[]): void {
  for (const tag of tags) {
    if (!tag) continue
    try {
      revalidateTag(tag, 'max')
    } catch {
      // Non-fatal outside Next.js request context
    }
  }
}
