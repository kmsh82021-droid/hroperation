// ============================================================
// Packed Monthly Attendance Store (MongoDB `zivic_hr_portal.hr_attendance_monthly`)
// Stores 1 single compact document per (user_id, YYYY-MM) with
// bitmap31 + IST minute punches + summary counters.
// Keeps Supabase 1 at ZERO attendance rows.
// ============================================================

import { getMongoDb } from '@/lib/mongodb'
import {
  expandMonthlyDocToRecords,
  isoToIstMinutes,
  istMinutesToIso,
  monthsInDateRange,
  parseCompositeAttendanceId,
  recomputeMonthlySummary,
  type AttendanceDayRecord,
  type MonthlyAttendanceDoc,
  type PackedDayMeta,
} from '@/lib/attendance-packed-codec'

export {
  expandMonthlyDocToRecords,
  isoToIstMinutes,
  istMinutesToIso,
  monthsInDateRange,
  parseCompositeAttendanceId,
  recomputeMonthlySummary,
  type AttendanceDayRecord,
  type MonthlyAttendanceDoc,
  type PackedDayMeta,
}

const COL = 'hr_attendance_monthly'
let indexesReady = false

async function ensureIndexes() {
  if (indexesReady) return
  try {
    const db = await getMongoDb()
    await Promise.all([
      db.collection(COL).createIndex({ user_id: 1, month: 1 }, { unique: true }),
      db.collection(COL).createIndex({ month: 1 }),
    ])
    indexesReady = true
  } catch {
    // Non-fatal
  }
}

export async function upsertMonthlyAttendanceDay(input: {
  user_id: string
  work_date: string
  clock_in?: string | null
  clock_out?: string | null
  break_start?: string | null
  break_end?: string | null
  total_hours?: number | null
  status?: string | null
  notes?: string | null
  early_leave?: boolean | null
}): Promise<AttendanceDayRecord> {
  await ensureIndexes()
  const month = input.work_date.slice(0, 7)
  const dayKey = String(Number(input.work_date.slice(8, 10)))
  const db = await getMongoDb()
  const col = db.collection<MonthlyAttendanceDoc>(COL)

  const existingDoc = await col.findOne(
    { user_id: input.user_id, month },
    { projection: { _id: 0 } }
  )

  const punches: Record<string, [number | null, number | null]> = {
    ...(existingDoc?.punches || {}),
  }
  const metaMap: Record<string, PackedDayMeta> = {
    ...(existingDoc?.meta || {}),
  }

  const prevPair: [number | null, number | null] = punches[dayKey] ?? [null, null]
  const prevMeta: PackedDayMeta = metaMap[dayKey] ?? {}

  const nextIn =
    input.clock_in !== undefined
      ? isoToIstMinutes(input.work_date, input.clock_in)
      : prevPair[0]
  const nextOut =
    input.clock_out !== undefined
      ? isoToIstMinutes(input.work_date, input.clock_out)
      : prevPair[1]

  if (nextIn !== null || nextOut !== null) {
    punches[dayKey] = [nextIn, nextOut]
  } else {
    delete punches[dayKey]
  }

  const nextMeta: PackedDayMeta = { ...prevMeta }
  if (input.status !== undefined) {
    if (input.status) nextMeta.s = input.status
    else delete nextMeta.s
  }
  if (input.total_hours !== undefined) {
    if (input.total_hours !== null && Number.isFinite(Number(input.total_hours))) {
      nextMeta.h = Math.round(Number(input.total_hours) * 100) / 100
    } else {
      delete nextMeta.h
    }
  }
  if (input.notes !== undefined) {
    if (input.notes) nextMeta.n = input.notes
    else delete nextMeta.n
  }
  if (input.early_leave !== undefined) {
    if (input.early_leave) nextMeta.el = true
    else delete nextMeta.el
  }
  if (input.break_start !== undefined) {
    const bs = isoToIstMinutes(input.work_date, input.break_start)
    if (bs !== null) nextMeta.bs = bs
    else delete nextMeta.bs
  }
  if (input.break_end !== undefined) {
    const be = isoToIstMinutes(input.work_date, input.break_end)
    if (be !== null) nextMeta.be = be
    else delete nextMeta.be
  }

  if (Object.keys(nextMeta).length > 0) {
    metaMap[dayKey] = nextMeta
  } else {
    delete metaMap[dayKey]
  }

  const summary = recomputeMonthlySummary(month, punches, metaMap)
  const updatedDoc: MonthlyAttendanceDoc = {
    user_id: input.user_id,
    month,
    ...summary,
    punches,
    ...(Object.keys(metaMap).length > 0 ? { meta: metaMap } : {}),
    updated_at: new Date().toISOString(),
  }

  await col.updateOne(
    { user_id: input.user_id, month },
    { $set: updatedDoc },
    { upsert: true }
  )

  const expanded = expandMonthlyDocToRecords(updatedDoc).find(
    (r) => r.work_date === input.work_date
  )
  return (
    expanded ?? {
      id: `${input.user_id}:${input.work_date}`,
      user_id: input.user_id,
      work_date: input.work_date,
      clock_in: istMinutesToIso(input.work_date, nextIn),
      clock_out: istMinutesToIso(input.work_date, nextOut),
      break_start: istMinutesToIso(input.work_date, nextMeta.bs ?? null),
      break_end: istMinutesToIso(input.work_date, nextMeta.be ?? null),
      total_hours: nextMeta.h ?? null,
      status: nextMeta.s ?? null,
      notes: nextMeta.n ?? null,
      early_leave: nextMeta.el ?? false,
    }
  )
}

export async function deleteMonthlyAttendanceDay(
  userId: string,
  workDate: string
): Promise<boolean> {
  await ensureIndexes()
  const month = workDate.slice(0, 7)
  const dayKey = String(Number(workDate.slice(8, 10)))
  const db = await getMongoDb()
  const col = db.collection<MonthlyAttendanceDoc>(COL)

  const existingDoc = await col.findOne({ user_id: userId, month }, { projection: { _id: 0 } })
  if (!existingDoc) return false

  const punches = { ...(existingDoc.punches || {}) }
  const metaMap = { ...(existingDoc.meta || {}) }
  delete punches[dayKey]
  delete metaMap[dayKey]

  const summary = recomputeMonthlySummary(month, punches, metaMap)
  await col.updateOne(
    { user_id: userId, month },
    {
      $set: {
        ...summary,
        punches,
        meta: metaMap,
        updated_at: new Date().toISOString(),
      },
    }
  )
  return true
}

export async function getMonthlyAttendanceDay(
  userId: string,
  workDate: string
): Promise<AttendanceDayRecord | null> {
  await ensureIndexes()
  const month = workDate.slice(0, 7)
  const db = await getMongoDb()
  const doc = await db
    .collection<MonthlyAttendanceDoc>(COL)
    .findOne({ user_id: userId, month }, { projection: { _id: 0 } })
  if (!doc) return null
  return expandMonthlyDocToRecords(doc).find((r) => r.work_date === workDate) ?? null
}

export async function listAttendanceDaysForUser(
  userId: string,
  options?: {
    startDate?: string
    endDate?: string
    order?: 'asc' | 'desc'
    limit?: number
  }
): Promise<AttendanceDayRecord[]> {
  await ensureIndexes()
  const db = await getMongoDb()
  const query: Record<string, unknown> = { user_id: userId }
  if (options?.startDate && options?.endDate) {
    const months = monthsInDateRange(options.startDate, options.endDate)
    if (months.length === 0) return []
    query.month = { $in: months }
  } else if (options?.startDate) {
    query.month = { $gte: options.startDate.slice(0, 7) }
  } else if (options?.endDate) {
    query.month = { $lte: options.endDate.slice(0, 7) }
  }

  const docs = await db
    .collection<MonthlyAttendanceDoc>(COL)
    .find(query, { projection: { _id: 0 } })
    .sort({ month: options?.order === 'asc' ? 1 : -1 })
    .toArray()

  let rows: AttendanceDayRecord[] = []
  for (const doc of docs) {
    rows.push(...expandMonthlyDocToRecords(doc))
  }

  if (options?.startDate) {
    rows = rows.filter((r) => r.work_date >= options.startDate!)
  }
  if (options?.endDate) {
    rows = rows.filter((r) => r.work_date <= options.endDate!)
  }

  rows.sort((a, b) =>
    options?.order === 'asc'
      ? a.work_date.localeCompare(b.work_date)
      : b.work_date.localeCompare(a.work_date)
  )

  if (options?.limit && options.limit > 0) {
    rows = rows.slice(0, options.limit)
  }
  return rows
}

export async function listAttendanceDaysForUsers(options: {
  userIds?: string[] | null
  startDate: string
  endDate: string
  order?: 'asc' | 'desc'
}): Promise<AttendanceDayRecord[]> {
  await ensureIndexes()
  const months = monthsInDateRange(options.startDate, options.endDate)
  if (months.length === 0) return []
  if (options.userIds && options.userIds.length === 0) return []

  const db = await getMongoDb()
  const query: Record<string, unknown> = { month: { $in: months } }
  if (options.userIds) {
    query.user_id = { $in: options.userIds }
  }

  const docs = await db
    .collection<MonthlyAttendanceDoc>(COL)
    .find(query, { projection: { _id: 0 } })
    .toArray()

  const rows: AttendanceDayRecord[] = []
  for (const doc of docs) {
    for (const r of expandMonthlyDocToRecords(doc)) {
      if (r.work_date >= options.startDate && r.work_date <= options.endDate) {
        rows.push(r)
      }
    }
  }

  rows.sort((a, b) =>
    options.order === 'asc'
      ? a.work_date.localeCompare(b.work_date)
      : b.work_date.localeCompare(a.work_date)
  )
  return rows
}

export async function listMonthlyAttendanceDocs(options: {
  userId?: string
  userIds?: string[]
  month?: string
  months?: string[]
}): Promise<MonthlyAttendanceDoc[]> {
  await ensureIndexes()
  const db = await getMongoDb()
  const query: Record<string, unknown> = {}
  if (options.userId) query.user_id = options.userId
  else if (options.userIds) query.user_id = { $in: options.userIds }
  if (options.month) query.month = options.month
  else if (options.months) query.month = { $in: options.months }

  return db
    .collection<MonthlyAttendanceDoc>(COL)
    .find(query, { projection: { _id: 0 } })
    .sort({ month: -1 })
    .toArray()
}
