import { supabaseAdmin } from '@/lib/supabase/admin'
import { listAttendanceDaysForUsers } from '@/lib/attendance-monthly-mongo'
import { getIstDateString } from '@/lib/payroll'
import OfficeCanvas from './office-canvas'
import type { OfficePerson } from './office-canvas'

export const dynamic = 'force-dynamic'

export default async function OfficePage() {
  const todayStr = getIstDateString()

  const todayRows = await listAttendanceDaysForUsers({
    startDate: todayStr,
    endDate: todayStr,
    order: 'asc',
  })
  const activeRows = todayRows
    .filter((r) => Boolean(r.clock_in) && !r.clock_out)
    .slice(0, 20)

  const userIds = Array.from(new Set(activeRows.map((r) => r.user_id)))
  const { data: profiles } =
    userIds.length > 0
      ? await supabaseAdmin
          .from('user_profiles')
          .select('id, full_name, display_name, gender')
          .in('id', userIds)
      : { data: [] }

  const profileMap = new Map((profiles ?? []).map((p: any) => [p.id, p]))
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

  return <OfficeCanvas persons={persons} />
}
