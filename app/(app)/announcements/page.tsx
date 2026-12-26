import { redirect } from 'next/navigation'
import { getServerAccessContext } from '@/lib/rbac-server'
import { getAnnouncements } from '@/lib/actions/announcements'
import AnnouncementsClient from './announcements-client'

export default async function AnnouncementsPage() {
  const caller = await getServerAccessContext()
  if (!caller) redirect('/login')
  if (caller.access.accessLevel === 'intern') redirect('/')
  const history = (await getAnnouncements()) as any[]
  return <AnnouncementsClient history={history} />
}
