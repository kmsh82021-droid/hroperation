import { redirect } from 'next/navigation'
import { getServerAccessContext } from '@/lib/rbac-server'
import { getNoticePosts } from '@/lib/actions/notice-board'
import NoticeBoardClient from './notice-board-client'
export const dynamic = 'force-dynamic'

export default async function NoticeBoardPage() {
  const caller = await getServerAccessContext()
  if (!caller) redirect('/login')
  if (caller.access.accessLevel === 'intern') redirect('/')
  const { posts } = await getNoticePosts()
  return <NoticeBoardClient initialPosts={posts} />
}
