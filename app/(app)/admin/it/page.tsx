import { redirect } from 'next/navigation'
import { getITTickets, getITTicketStats, getITStaffList } from '@/lib/actions/it-tickets'
import { getServerAccessContext } from '@/lib/rbac-server'
import { canManageItTickets } from '@/lib/rbac'
import ITAdminClient from './it-admin-client'

export const dynamic = 'force-dynamic'

export default async function ITAdminPage() {
  const caller = await getServerAccessContext()
  if (!caller) redirect('/login')
  if (!canManageItTickets(caller.access.accessLevel)) redirect('/it')

  const [tickets, stats, staffList] = await Promise.all([
    getITTickets(true),
    getITTicketStats(),
    getITStaffList(),
  ])

  return <ITAdminClient tickets={tickets} stats={stats} staffList={staffList} userId={caller.userId} />
}
