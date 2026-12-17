import { redirect } from 'next/navigation'
import { getServerAccessContext } from '@/lib/rbac-server'
import HolidaysAdminClient from './holidays-client'

export const dynamic = 'force-dynamic'

export default async function AdminHolidaysPage() {
  const caller = await getServerAccessContext()
  if (!caller) redirect('/login')

  const allowed = ['founder', 'admin', 'director', 'hr_admin'].includes(
    caller.access.accessLevel
  )
  if (!allowed) redirect('/')

  const nowYear = new Date().getFullYear()
  // In Nov/Dec default to next year so Founder/Admin can set up upcoming Jan 1 calendar immediately
  const defaultYear = new Date().getMonth() >= 10 ? nowYear + 1 : nowYear

  return (
    <HolidaysAdminClient
      initialYear={defaultYear}
      adminEmail={caller.email}
    />
  )
}
