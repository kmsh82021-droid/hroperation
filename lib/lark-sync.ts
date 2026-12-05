import { supabaseAdmin } from '@/lib/supabase/admin'
import { listLarkDepartments } from '@/lib/lark'

export async function syncLarkDepartmentsToSupabase1(): Promise<{
  success: boolean
  addedCount: number
  departments: Array<{ id: string; name: string; description?: string | null }>
  error?: string
}> {
  const larkRes = await listLarkDepartments()
  if (!larkRes.success) {
    return {
      success: false,
      addedCount: 0,
      departments: [],
      error: larkRes.error || 'Could not fetch departments from Lark.',
    }
  }

  const { data: existingRows, error: fetchErr } = await supabaseAdmin
    .from('departments')
    .select('id, name, description')
    .order('name')

  if (fetchErr) {
    return {
      success: false,
      addedCount: 0,
      departments: [],
      error: fetchErr.message,
    }
  }

  const existingNames = new Set(
    (existingRows ?? []).map((d: any) => String(d.name || '').trim().toLowerCase())
  )

  const toInsert = larkRes.departments
    .map((d) => d.name.trim())
    .filter((name, idx, arr) => {
      const lower = name.toLowerCase()
      return (
        Boolean(lower) &&
        !existingNames.has(lower) &&
        arr.findIndex((x) => x.toLowerCase() === lower) === idx
      )
    })
    .map((name) => ({
      name,
      description: 'Synced from Lark Organization',
    }))

  if (toInsert.length > 0) {
    const { error: insertErr } = await supabaseAdmin.from('departments').insert(toInsert)
    if (insertErr) {
      return {
        success: false,
        addedCount: 0,
        departments: existingRows ?? [],
        error: insertErr.message,
      }
    }
  }

  const { data: finalRows } = await supabaseAdmin
    .from('departments')
    .select('id, name, description')
    .order('name')

  return {
    success: true,
    addedCount: toInsert.length,
    departments: finalRows ?? existingRows ?? [],
  }
}
