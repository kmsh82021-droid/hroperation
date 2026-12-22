// ============================================================
// Monthly Attendance Bitmap Archive Store (MongoDB `zivic_hr_portal`)
// Rolls up SB1 `attendance` rows older than 60 days into 1 compact
// 31-byte bitmap document per employee per month, then prunes
// archived rows from SB1 to keep Supabase 1 tiny forever.
// ============================================================

import { getMongoDb } from '@/lib/mongodb'
import { supabaseAdmin } from '@/lib/supabase/admin'
import {
  encodeMonthlyAttendanceBitmap,
  type DailyAttendanceInput,
  type MonthlyBitmapEncoded,
} from '@/lib/attendance-bitmap'
import { upsertMonthlyAttendanceDay } from '@/lib/attendance-monthly-mongo'

export interface MonthlyAttendanceArchiveDoc extends MonthlyBitmapEncoded {
  user_id: string
  archived_at: string
  source_row_count: number
}

const COL = 'hr_attendance_monthly_bitmaps'
let indexesReady = false

async function ensureIndexes() {
  if (indexesReady) return
  try {
    const db = await getMongoDb()
    await db.collection(COL).createIndex({ user_id: 1, month_key: 1 }, { unique: true })
    await db.collection(COL).createIndex({ month_key: 1 })
    indexesReady = true
  } catch {
    // Non-fatal
  }
}

export async function getMonthlyAttendanceBitmap(
  userId: string,
  monthKey: string
): Promise<MonthlyAttendanceArchiveDoc | null> {
  await ensureIndexes()
  const db = await getMongoDb()
  return db
    .collection<MonthlyAttendanceArchiveDoc>(COL)
    .findOne({ user_id: userId, month_key: monthKey }, { projection: { _id: 0 } })
}

export async function listMonthlyAttendanceBitmaps(
  userId: string,
  monthKeys?: string[]
): Promise<MonthlyAttendanceArchiveDoc[]> {
  await ensureIndexes()
  const db = await getMongoDb()
  const query: Record<string, unknown> = { user_id: userId }
  if (monthKeys && monthKeys.length > 0) {
    query.month_key = { $in: monthKeys }
  }
  return db
    .collection<MonthlyAttendanceArchiveDoc>(COL)
    .find(query, { projection: { _id: 0 } })
    .sort({ month_key: -1 })
    .limit(60)
    .toArray()
}

/**
 * Migrates any legacy SB1 `attendance` rows into MongoDB `hr_attendance_monthly`
 * (and `hr_attendance_monthly_bitmaps` archive), then safely prunes the migrated
 * daily rows from SB1. Pass `keepDays: 0` after deploy to drain SB1 to 0 rows.
 */
export async function archiveAndPruneOldAttendance(options?: {
  keepDays?: number
  dryRun?: boolean
}): Promise<{
  cutoffDate: string
  monthsArchived: number
  rowsScanned: number
  rowsPruned: number
  dryRun: boolean
}> {
  await ensureIndexes()
  const rawKeep = options?.keepDays !== undefined ? Number(options.keepDays) : 60
  const keepDays = Number.isFinite(rawKeep) ? Math.max(0, rawKeep) : 60
  const dryRun = Boolean(options?.dryRun)

  let cutoffDate: string
  if (keepDays === 0) {
    // Drain ALL legacy SB1 attendance rows into MongoDB `hr_attendance_monthly`
    cutoffDate = '9999-12-31'
  } else {
    const rawCutoff = new Date(Date.now() - keepDays * 24 * 60 * 60 * 1000)
    const monthStartCutoff = new Date(Date.UTC(rawCutoff.getUTCFullYear(), rawCutoff.getUTCMonth(), 1))
    cutoffDate = monthStartCutoff.toISOString().slice(0, 10)
  }

  const { data: oldRows, error } = await supabaseAdmin
    .from('attendance')
    .select('id, user_id, work_date, clock_in, clock_out, break_start, break_end, total_hours, status, notes, early_leave')
    .lt('work_date', cutoffDate)
    .order('work_date', { ascending: true })
    .limit(5000)

  if (error) {
    throw new Error(`Failed to fetch old SB1 attendance rows: ${error.message}`)
  }

  const rows = (oldRows ?? []) as Array<
    DailyAttendanceInput & {
      id: string
      user_id: string
      break_start?: string | null
      break_end?: string | null
      early_leave?: boolean | null
    }
  >
  if (rows.length === 0) {
    return { cutoffDate, monthsArchived: 0, rowsScanned: 0, rowsPruned: 0, dryRun }
  }

  // Group by user_id + YYYY-MM
  const buckets = new Map<string, typeof rows>()
  for (const r of rows) {
    if (!r.user_id || !r.work_date || r.work_date.length < 7) continue
    const key = `${r.user_id}::${r.work_date.slice(0, 7)}`
    const list = buckets.get(key) ?? []
    list.push(r)
    buckets.set(key, list)
  }

  const db = await getMongoDb()
  const col = db.collection<MonthlyAttendanceArchiveDoc>(COL)
  const nowIso = new Date().toISOString()

  let monthsArchived = 0
  let rowsPruned = 0

  for (const [key, bucketRows] of buckets.entries()) {
    const [userId, monthKey] = key.split('::')
    const [yStr, mStr] = monthKey.split('-')
    const year = Number(yStr)
    const month = Number(mStr)
    if (!year || !month) continue

    const encoded = encodeMonthlyAttendanceBitmap(year, month, bucketRows)
    const doc: MonthlyAttendanceArchiveDoc = {
      ...encoded,
      user_id: userId,
      archived_at: nowIso,
      source_row_count: bucketRows.length,
    }

    if (!dryRun) {
      // 1. Persist every row into the active packed monthly store (`hr_attendance_monthly`) FIRST
      for (const r of bucketRows) {
        await upsertMonthlyAttendanceDay({
          user_id: r.user_id,
          work_date: r.work_date,
          clock_in: r.clock_in ?? null,
          clock_out: r.clock_out ?? null,
          break_start: r.break_start ?? null,
          break_end: r.break_end ?? null,
          total_hours: r.total_hours ?? null,
          status: r.status ?? null,
          notes: r.notes ?? null,
          early_leave: r.early_leave ?? null,
        })
      }
      // 2. Also persist compressed 31-byte bitmap archive snapshot
      await col.updateOne(
        { user_id: userId, month_key: monthKey },
        { $set: doc },
        { upsert: true }
      )
      // 3. ONLY AFTER both MongoDB writes succeed, prune those daily rows from SB1
      const idsToDelete = bucketRows.map((r) => r.id).filter(Boolean)
      if (idsToDelete.length > 0) {
        const { error: delErr } = await supabaseAdmin
          .from('attendance')
          .delete()
          .in('id', idsToDelete)
        if (!delErr) {
          rowsPruned += idsToDelete.length
        }
      }
    }
    monthsArchived++
  }

  return {
    cutoffDate,
    monthsArchived,
    rowsScanned: rows.length,
    rowsPruned,
    dryRun,
  }
}
