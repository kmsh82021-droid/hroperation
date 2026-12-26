import { redirect } from 'next/navigation'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { getServerAccessContext } from '@/lib/rbac-server'
import { listAttendanceDaysForUsers } from '@/lib/attendance-monthly-mongo'
import { getIstDateString } from '@/lib/payroll'
import OfficeCanvas from './office-canvas'
import type { OfficePerson, OfficeRosterSeat } from './office-canvas'

export const dynamic = 'force-dynamic'

export default async function OfficePage() {
  const caller = await getServerAccessContext()
  if (!caller) redirect('/login')
  if (caller.access.accessLevel === 'intern') redirect('/')

  const todayStr = getIstDateString()

  const [todayRows, { data: allActiveProfiles }] = await Promise.all([
    listAttendanceDaysForUsers({
      startDate: todayStr,
      endDate: todayStr,
      order: 'asc',
    }),
    supabaseAdmin
      .from('user_profiles')
      .select('id, full_name, display_name, gender')
      .eq('is_active', true)
      .order('full_name', { ascending: true }),
  ])

  const activeRows = todayRows
    .filter((r) => Boolean(r.clock_in) && !r.clock_out)
    .slice(0, 20)

  const profileMap = new Map((allActiveProfiles ?? []).map((p: any) => [p.id, p]))
  const roster: OfficeRosterSeat[] = (allActiveProfiles ?? []).map((p: any) => {
    const fullName: string = p.display_name || p.full_name || 'Staff'
    return {
      id: p.id,
      name: fullName.split(' ')[0],
    }
  })

  let femaleIdx = 0,
    maleIdx = 0
  const persons: OfficePerson[] = activeRows.map((a) => {
    const profile = profileMap.get(a.user_id)
    const fullName: string = profile?.display_name || profile?.full_name || 'Staff'
    const firstName = fullName.split(' ')[0]
    const gender: string = (profile?.gender ?? 'male').toLowerCase()
    const isFemale = gender === 'female'
    const sprite = isFemale ? femaleIdx++ % 3 : 3 + (maleIdx++ % 3)
    return { id: a.user_id, name: firstName, sprite, gender }
  })

  return <OfficeCanvas persons={persons} roster={roster} />
}
