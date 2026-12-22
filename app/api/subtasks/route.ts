import { randomUUID } from 'node:crypto'
import { NextResponse, type NextRequest } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { getServerAccessContext, listAllStaffAccessMap } from '@/lib/rbac-server'
import { isFounderEmail } from '@/lib/rbac'
import { getMongoDb } from '@/lib/mongodb'
import { getIstDateString } from '@/lib/payroll'
import { loadAllHierarchyNodes } from '@/lib/hierarchy-server'
import {
  getNextScheduledWorkDate,
  isSubjectToDailyTaskRules,
} from '@/lib/efficiency-engine'

export const dynamic = 'force-dynamic'

const SUBTASK_UI_TTL_MS = 24 * 60 * 60 * 1000 // 24 hours UI freshness
const SUBTASK_RETENTION_DAYS = 1095 // Retain evaluated records 3 years for intern certificates & 3-month PIP

export interface SubTaskDoc {
  id: string
  task_id: string
  user_id: string
  user_name?: string
  title: string
  target_date: string // YYYY-MM-DD (today's work log or tomorrow's daily plan)
  plan_approval_status: 'pending' | 'approved' | 'rejected'
  rejection_reason: string | null
  completion_verified: boolean | null // Manager end-of-day true/false verification
  reviewed_by_user_id: string | null
  reviewed_by_name: string | null
  reviewed_at: string | null
  created_at: string
  expires_at: string
}

let indexReady = false
async function ensureSubTaskIndexes() {
  if (indexReady) return
  const db = await getMongoDb()
  await Promise.all([
    db.collection('hr_sub_tasks').createIndex({ id: 1 }, { unique: true }),
    db.collection('hr_sub_tasks').createIndex({ user_id: 1, target_date: 1 }),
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

    const todayIst = getIstDateString()
    const retentionCutoff = new Date(
      Date.now() - SUBTASK_RETENTION_DAYS * 86400_000
    ).toISOString()

    // Prune only records older than 45-day monthly efficiency window
    await col.deleteMany({
      created_at: { $lt: retentionCutoff },
    })

    const [
      { data: schedRow },
      { data: myApproverRow },
      { data: directReportRows },
      hierarchyState,
      staffAccess,
    ] = await Promise.all([
      supabaseAdmin
        .from('work_schedules')
        .select('work_days')
        .eq('user_id', caller.userId)
        .maybeSingle(),
      supabaseAdmin
        .from('user_approvers')
        .select('approver_id')
        .eq('user_id', caller.userId)
        .limit(1)
        .maybeSingle(),
      supabaseAdmin
        .from('user_approvers')
        .select('user_id')
        .eq('approver_id', caller.userId),
      loadAllHierarchyNodes(),
      listAllStaffAccessMap(),
    ])

    const callerNode = hierarchyState.nodesByUser.get(caller.userId)
    const isSubject = isSubjectToDailyTaskRules({
      hierarchyLevel: callerNode?.hierarchyLevel ?? 0,
      accessLevel: caller.access.accessLevel,
      isFounder: isFounderEmail(caller.email),
    })

    const tomorrowWorkDate = getNextScheduledWorkDate(
      todayIst,
      (schedRow as { work_days?: string[] } | null)?.work_days ?? null
    )

    const uiCutoffIso = new Date(Date.now() - SUBTASK_UI_TTL_MS).toISOString()
    const myRaw = await col
      .find(
        {
          user_id: caller.userId,
          $or: [
            { target_date: { $in: [todayIst, tomorrowWorkDate] } },
            { created_at: { $gte: uiCutoffIso } },
          ],
        },
        { projection: { _id: 0 } }
      )
      .sort({ target_date: 1, created_at: 1 })
      .toArray()

    const subtasks = myRaw.map((s) => ({
      ...s,
      target_date: s.target_date || s.created_at.slice(0, 10),
      plan_approval_status: s.plan_approval_status || 'approved',
      rejection_reason: s.rejection_reason ?? null,
      completion_verified: s.completion_verified ?? null,
    }))

    // Load direct reportees' daily tasks for Manager review (only IC / L1 / L2 reportees)
    const reporteeIds = ((directReportRows ?? []) as Array<{ user_id: string }>)
      .map((r) => r.user_id)
      .filter((uid) => {
        const node = hierarchyState.nodesByUser.get(uid)
        const profile = hierarchyState.profilesByUser.get(uid)
        const acc = staffAccess.accessByUserId.get(uid)?.accessLevel ?? 'employee'
        if (!profile?.is_active) return false
        return isSubjectToDailyTaskRules({
          hierarchyLevel: node?.hierarchyLevel ?? 0,
          accessLevel: acc,
          isFounder: isFounderEmail(profile.email),
        })
      })

    let teamDailyTasks: Array<SubTaskDoc & { employee_name: string; employee_email: string }> = []
    if (reporteeIds.length > 0) {
      const lookback7 = new Date(Date.now() - 7 * 86400_000).toISOString().slice(0, 10)
      const rawTeam = await col
        .find(
          {
            user_id: { $in: reporteeIds },
            target_date: { $gte: lookback7 },
          },
          { projection: { _id: 0 } }
        )
        .sort({ target_date: -1, created_at: 1 })
        .toArray()

      teamDailyTasks = rawTeam.map((t) => {
        const p = hierarchyState.profilesByUser.get(t.user_id)
        return {
          ...t,
          target_date: t.target_date || t.created_at.slice(0, 10),
          plan_approval_status: t.plan_approval_status || 'pending',
          rejection_reason: t.rejection_reason ?? null,
          completion_verified: t.completion_verified ?? null,
          employee_name: p ? p.display_name || p.full_name || p.email : t.user_name || 'Employee',
          employee_email: p?.email || '',
        }
      })
    }

    return NextResponse.json({
      subtasks,
      todayDate: todayIst,
      tomorrowWorkDate,
      isSubjectToDailyRules: isSubject,
      hasManager: Boolean((myApproverRow as { approver_id?: string } | null)?.approver_id),
      teamDailyTasks,
    })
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
    id?: string // provided when employee re-defines a rejected daily task
    task_id?: string
    title?: string
    target_date?: string
  }

  const title = String(body.title || '').trim()
  const taskId = String(body.task_id || 'daily_plan').trim() || 'daily_plan'
  if (!title) {
    return NextResponse.json({ error: 'Daily task / subtask title is required.' }, { status: 400 })
  }

  try {
    await ensureSubTaskIndexes()
    const db = await getMongoDb()
    const col = db.collection<SubTaskDoc>('hr_sub_tasks')
    const todayIst = getIstDateString()
    const targetDate =
      body.target_date && /^\d{4}-\d{2}-\d{2}$/.test(body.target_date.trim())
        ? body.target_date.trim()
        : todayIst

    const { nodesByUser } = await loadAllHierarchyNodes()
    const callerNode = nodesByUser.get(caller.userId)
    const subjectToRules = isSubjectToDailyTaskRules({
      hierarchyLevel: callerNode?.hierarchyLevel ?? 0,
      accessLevel: caller.access.accessLevel,
      isFounder: isFounderEmail(caller.email),
    })

    // Re-defining / resubmitting an existing rejected or pending daily task
    if (body.id) {
      const existing = await col.findOne({ id: body.id, user_id: caller.userId })
      if (!existing) {
        return NextResponse.json({ error: 'Daily task not found.' }, { status: 404 })
      }
      const nowIso = new Date().toISOString()
      await col.updateOne(
        { id: body.id, user_id: caller.userId },
        {
          $set: {
            title,
            plan_approval_status: subjectToRules ? 'pending' : 'approved',
            rejection_reason: null,
            reviewed_by_user_id: null,
            reviewed_by_name: null,
            reviewed_at: null,
            expires_at: new Date(Date.now() + SUBTASK_UI_TTL_MS).toISOString(),
            created_at: nowIso,
          },
        }
      )
      const updated = await col.findOne({ id: body.id }, { projection: { _id: 0 } })
      return NextResponse.json({ success: true, subtask: updated })
    }

    const nowMs = Date.now()
    // Today's self-declared work items wait for end-of-day completion verification;
    // Tomorrow's planned daily tasks start as 'pending' manager approval (for IC/L1/L2).
    const initialApproval: 'pending' | 'approved' =
      !subjectToRules ? 'approved' : targetDate > todayIst ? 'pending' : 'approved'

    const doc: SubTaskDoc = {
      id: randomUUID(),
      task_id: taskId,
      user_id: caller.userId,
      user_name: caller.displayName,
      title,
      target_date: targetDate,
      plan_approval_status: initialApproval,
      rejection_reason: null,
      completion_verified: null,
      reviewed_by_user_id: null,
      reviewed_by_name: null,
      reviewed_at: null,
      created_at: new Date(nowMs).toISOString(),
      expires_at: new Date(nowMs + SUBTASK_UI_TTL_MS).toISOString(),
    }

    await col.insertOne(doc as any)
    return NextResponse.json({ success: true, subtask: doc })
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to save daily task.' },
      { status: 500 }
    )
  }
}

export async function PATCH(request: NextRequest) {
  const caller = await getServerAccessContext()
  if (!caller) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const body = (await request.json().catch(() => ({}))) as {
      id?: string
      action?: 'review_plan' | 'verify_completion'
      decision?: 'approved' | 'rejected'
      rejection_reason?: string
      completed?: boolean
    }

    const id = String(body.id || '').trim()
    if (!id || !body.action) {
      return NextResponse.json({ error: 'id and action are required.' }, { status: 400 })
    }

    await ensureSubTaskIndexes()
    const db = await getMongoDb()
    const col = db.collection<SubTaskDoc>('hr_sub_tasks')
    const existing = await col.findOne({ id }, { projection: { _id: 0 } })
    if (!existing) {
      return NextResponse.json({ error: 'Daily task not found.' }, { status: 404 })
    }

    // Strictly verify caller is the employee's Direct Reporting Manager (or Founder)
    const { data: approverRow } = await supabaseAdmin
      .from('user_approvers')
      .select('user_id')
      .eq('user_id', existing.user_id)
      .eq('approver_id', caller.userId)
      .maybeSingle()

    if (!approverRow && !isFounderEmail(caller.email)) {
      return NextResponse.json(
        { error: 'Only the employee’s Direct Reporting Manager can approve or verify their daily tasks.' },
        { status: 403 }
      )
    }

    const nowIso = new Date().toISOString()

    if (body.action === 'review_plan') {
      if (body.decision !== 'approved' && body.decision !== 'rejected') {
        return NextResponse.json({ error: 'decision must be "approved" or "rejected".' }, { status: 400 })
      }
      const reason = String(body.rejection_reason || '').trim()
      if (body.decision === 'rejected' && !reason) {
        return NextResponse.json(
          { error: 'Please provide a rejection reason so the employee knows how to redefine the daily task.' },
          { status: 400 }
        )
      }

      await col.updateOne(
        { id },
        {
          $set: {
            plan_approval_status: body.decision,
            rejection_reason: body.decision === 'rejected' ? reason : null,
            reviewed_by_user_id: caller.userId,
            reviewed_by_name: caller.displayName,
            reviewed_at: nowIso,
          },
        }
      )
      const updated = await col.findOne({ id }, { projection: { _id: 0 } })
      return NextResponse.json({ success: true, subtask: updated })
    }

    if (body.action === 'verify_completion') {
      if (typeof body.completed !== 'boolean') {
        return NextResponse.json(
          { error: 'completed (true or false) is required for end-of-day verification.' },
          { status: 400 }
        )
      }
      await col.updateOne(
        { id },
        {
          $set: {
            completion_verified: body.completed,
            reviewed_by_user_id: caller.userId,
            reviewed_by_name: caller.displayName,
            reviewed_at: nowIso,
          },
        }
      )
      const updated = await col.findOne({ id }, { projection: { _id: 0 } })
      return NextResponse.json({
        success: true,
        subtask: updated
          ? { ...updated, completion_verified: updated.completion_verified ?? body.completed }
          : null,
      })
    }

    return NextResponse.json({ error: 'Unsupported action.' }, { status: 400 })
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to update daily task.' },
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
