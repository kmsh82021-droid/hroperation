import { randomUUID } from 'node:crypto'
import { NextResponse, type NextRequest } from 'next/server'
import { getServerAccessContext } from '@/lib/rbac-server'
import { getMongoDb } from '@/lib/mongodb'

export const dynamic = 'force-dynamic'

const SUBTASK_TTL_MS = 24 * 60 * 60 * 1000 // 24 hours

export interface SubTaskDoc {
  id: string
  task_id: string
  user_id: string
  title: string
  created_at: string
  expires_at: string
}

let indexReady = false
async function ensureSubTaskIndexes() {
  if (indexReady) return
  const db = await getMongoDb()
  await Promise.all([
    db.collection('hr_sub_tasks').createIndex({ id: 1 }, { unique: true }),
    db.collection('hr_sub_tasks').createIndex({ user_id: 1, task_id: 1, created_at: 1 }),
  ])
  indexReady = true
}

export async function GET() {
  const caller = await getServerAccessContext()
  if (!caller) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    await ensureSubTaskIndexes()
    const db = await getMongoDb()
    const col = db.collection<SubTaskDoc>('hr_sub_tasks')

    // Simple on-load 24h expiry check (no polling, no cron):
    // delete any self-assigned subtasks older than 24 hours.
    const cutoffIso = new Date(Date.now() - SUBTASK_TTL_MS).toISOString()
    await col.deleteMany({
      user_id: caller.userId,
      created_at: { $lt: cutoffIso },
    })

    const subtasks = await col
      .find({ user_id: caller.userId }, { projection: { _id: 0 } })
      .sort({ created_at: 1 })
      .toArray()

    return NextResponse.json({ subtasks })
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to load subtasks.' },
      { status: 500 }
    )
  }
}

export async function POST(request: NextRequest) {
  const caller = await getServerAccessContext()
  if (!caller) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = (await request.json().catch(() => ({}))) as {
    task_id?: string
    title?: string
  }

  const taskId = String(body.task_id || '').trim()
  const title = String(body.title || '').trim()
  if (!taskId || !title) {
    return NextResponse.json(
      { error: 'task_id and subtask title are required.' },
      { status: 400 }
    )
  }

  try {
    await ensureSubTaskIndexes()
    const db = await getMongoDb()
    const nowMs = Date.now()
    const doc: SubTaskDoc = {
      id: randomUUID(),
      task_id: taskId,
      user_id: caller.userId,
      title,
      created_at: new Date(nowMs).toISOString(),
      expires_at: new Date(nowMs + SUBTASK_TTL_MS).toISOString(),
    }

    await db.collection<SubTaskDoc>('hr_sub_tasks').insertOne(doc as any)
    return NextResponse.json({ success: true, subtask: doc })
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to create subtask.' },
      { status: 500 }
    )
  }
}

export async function DELETE(request: NextRequest) {
  const caller = await getServerAccessContext()
  if (!caller) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const url = new URL(request.url)
  const id = url.searchParams.get('id')?.trim()
  if (!id) {
    return NextResponse.json({ error: 'Subtask id is required.' }, { status: 400 })
  }

  try {
    await ensureSubTaskIndexes()
    const db = await getMongoDb()
    await db.collection<SubTaskDoc>('hr_sub_tasks').deleteOne({
      id,
      user_id: caller.userId,
    })
    return NextResponse.json({ success: true })
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to delete subtask.' },
      { status: 500 }
    )
  }
}
