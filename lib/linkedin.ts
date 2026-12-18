// ============================================================
// Plug-and-Play LinkedIn Auto-Post Adapter (Free REST API)
// - Set LINKEDIN_ENABLE=1 + LINKEDIN_ACCESS_TOKEN + LINKEDIN_AUTHOR_URN
//   to automatically publish a hiring announcement post on your
//   Zivic Nexus LinkedIn Company Page whenever a role is created.
// - When LINKEDIN_ENABLE != 1, safely skips without blocking role creation.
// ============================================================

export interface LinkedInRolePostInput {
  title: string
  track: string
  location: string
  compensation?: string
  duration?: string
  highlights?: string
}

export async function publishRoleToLinkedIn(
  role: LinkedInRolePostInput
): Promise<{ posted: boolean; postId?: string; reason?: string }> {
  const enabled = process.env.LINKEDIN_ENABLE?.trim() === '1'
  const token = process.env.LINKEDIN_ACCESS_TOKEN?.trim() || ''
  const authorUrn = process.env.LINKEDIN_AUTHOR_URN?.trim() || ''

  if (!enabled || !token || !authorUrn) {
    return {
      posted: false,
      reason: 'LINKEDIN_ENABLE != 1 or missing LINKEDIN_ACCESS_TOKEN / LINKEDIN_AUTHOR_URN',
    }
  }

  const lines = [
    `We're Hiring: ${role.title} (${role.track}) at Zivic Nexus!`,
    '',
    `Location: ${role.location || 'Lucknow / Hybrid'}`,
    role.duration ? `Duration: ${role.duration}` : '',
    role.compensation ? `Compensation: ${role.compensation}` : '',
    role.highlights ? `\nKey Details: ${role.highlights}` : '',
    '',
    'Apply directly at: https://company.zivicnexus.com/careers',
    '#Hiring #ZivicNexus #Careers #Internship #LucknowJobs',
  ]
    .filter((l, idx, arr) => l !== '' || (idx > 0 && arr[idx - 1] !== ''))
    .join('\n')

  try {
    const res = await fetch('https://api.linkedin.com/v2/ugcPosts', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'X-Restli-Protocol-Version': '2.0.0',
      },
      body: JSON.stringify({
        author: authorUrn,
        lifecycleState: 'PUBLISHED',
        specificContent: {
          'com.linkedin.ugc.ShareContent': {
            shareCommentary: { text: lines },
            shareMediaCategory: 'ARTICLE',
            media: [
              {
                status: 'READY',
                originalUrl: 'https://company.zivicnexus.com/careers',
                title: { text: `${role.title} (${role.track}) — Zivic Nexus` },
              },
            ],
          },
        },
        visibility: {
          'com.linkedin.ugc.MemberNetworkVisibility': 'PUBLIC',
        },
      }),
      cache: 'no-store',
    })

    if (!res.ok) {
      const errText = await res.text().catch(() => '')
      return { posted: false, reason: `LinkedIn API error (${res.status}): ${errText.slice(0, 200)}` }
    }

    const postId = res.headers.get('x-restli-id') || undefined
    return { posted: true, postId }
  } catch (err) {
    return {
      posted: false,
      reason: err instanceof Error ? err.message : 'LinkedIn network error',
    }
  }
}
