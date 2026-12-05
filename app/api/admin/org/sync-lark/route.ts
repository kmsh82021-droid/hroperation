import { NextResponse } from 'next/server'
import { revalidatePath } from 'next/cache'
import { getServerAccessContext } from '@/lib/rbac-server'
import { canManageOrg } from '@/lib/rbac'
import { syncLarkDepartmentsToSupabase1 } from '@/lib/lark-sync'
import { writeAuditLog } from '@/lib/audit'

export const dynamic = 'force-dynamic'

export async function POST() {
  const caller = await getServerAccessContext()
  if (!caller) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  if (!canManageOrg(caller.access.accessLevel)) {
    return NextResponse.json(
      { error: 'Only Founder, Admin, Director & HR Admin can sync Lark departments.' },
      { status: 403 }
    )
  }

  const res = await syncLarkDepartmentsToSupabase1()
  if (!res.success) {
    return NextResponse.json({ error: res.error || 'Lark sync failed.' }, { status: 502 })
  }

  if (res.addedCount > 0) {
    await writeAuditLog({
      actorId: caller.userId,
      actorEmail: caller.email,
      action: 'department_created',
      entityTable: 'departments',
      entityId: caller.userId,
      afterData: { synced_from_lark: res.addedCount },
    }).catch(() => {})
  }

  revalidatePath('/admin/users')
  revalidatePath('/admin/org')
  revalidatePath('/hierarchy')
  revalidatePath('/directory')

  return NextResponse.json({
    success: true,
    addedCount: res.addedCount,
    departments: res.departments,
  })
}
