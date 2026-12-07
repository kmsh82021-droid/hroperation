import { randomUUID } from 'node:crypto'
import { getMongoDb } from '@/lib/mongodb'

export type RequisitionStatus =
  | 'submitted'
  | 'hr_review'
  | 'recruiting'
  | 'partially_placed'
  | 'fulfilled'
  | 'rejected'
  | 'cancelled'

export type PlacementStatus = 'pending_placement' | 'placed'

export interface HiringRequisitionDoc {
  id: string
  requisition_code: string
  department_id: string
  department_name: string
  requested_by_user_id: string
  requested_by_name: string
  requester_level: number
  role_title: string
  track: 'Full-Time' | 'Internship'
  target_hierarchy_level: number
  headcount: number
  suggested_manager_id: string | null
  suggested_manager_name: string | null
  skills_required: string | null
  justification: string
  urgency: 'low' | 'normal' | 'high' | 'urgent'
  status: RequisitionStatus
  linked_career_role_id: string | null
  hr_owner_user_id: string | null
  hr_notes: string | null
  created_at: string
  updated_at: string
}

export interface HiringRequisitionHireDoc {
  id: string
  requisition_id: string
  linked_offer_id: string | null
  hired_user_id: string
  hired_user_name: string
  hired_user_email: string
  assigned_manager_id: string | null
  assigned_manager_name: string | null
  placement_status: PlacementStatus
  placed_by_user_id: string | null
  placed_at: string | null
  created_at: string
}

let indexesReady = false

async function ensureRequisitionIndexes() {
  if (indexesReady) return
  const db = await getMongoDb()
  await Promise.all([
    db.collection('hr_hiring_requisitions').createIndex({ id: 1 }, { unique: true }),
    db.collection('hr_hiring_requisitions').createIndex({ department_id: 1, status: 1, created_at: -1 }),
    db.collection('hr_hiring_requisitions').createIndex({ requested_by_user_id: 1, created_at: -1 }),
    db.collection('hr_hiring_requisition_hires').createIndex({ id: 1 }, { unique: true }),
    db.collection('hr_hiring_requisition_hires').createIndex({ requisition_id: 1, placement_status: 1 }),
  ])
  indexesReady = true
}

async function nextRequisitionCode(): Promise<string> {
  const db = await getMongoDb()
  const res = await db
    .collection<{ _id: string; seq: number }>('hr_counters')
    .findOneAndUpdate(
      { _id: 'hiring_requisition_seq' },
      { $inc: { seq: 1 } },
      { upsert: true, returnDocument: 'after' }
    )
  const seq = res?.seq ?? 1
  const year = new Date().getUTCFullYear()
  return `REQ-${year}-${String(seq).padStart(4, '0')}`
}

export async function createHiringRequisitionInMongo(input: {
  departmentId: string
  departmentName: string
  requestedByUserId: string
  requestedByName: string
  requesterLevel: number
  roleTitle: string
  track: 'Full-Time' | 'Internship'
  targetHierarchyLevel: number
  headcount: number
  suggestedManagerId: string | null
  suggestedManagerName: string | null
  skillsRequired: string | null
  justification: string
  urgency: 'low' | 'normal' | 'high' | 'urgent'
}): Promise<HiringRequisitionDoc> {
  await ensureRequisitionIndexes()
  const db = await getMongoDb()
  const now = new Date().toISOString()
  const doc: HiringRequisitionDoc = {
    id: randomUUID(),
    requisition_code: await nextRequisitionCode(),
    department_id: input.departmentId,
    department_name: input.departmentName,
    requested_by_user_id: input.requestedByUserId,
    requested_by_name: input.requestedByName,
    requester_level: input.requesterLevel,
    role_title: input.roleTitle.trim(),
    track: input.track,
    target_hierarchy_level: input.targetHierarchyLevel,
    headcount: Math.min(50, Math.max(1, Math.round(input.headcount || 1))),
    suggested_manager_id: input.suggestedManagerId,
    suggested_manager_name: input.suggestedManagerName,
    skills_required: input.skillsRequired?.trim() || null,
    justification: input.justification.trim(),
    urgency: input.urgency,
    status: 'submitted',
    linked_career_role_id: null,
    hr_owner_user_id: null,
    hr_notes: null,
    created_at: now,
    updated_at: now,
  }

  await db.collection<HiringRequisitionDoc>('hr_hiring_requisitions').insertOne(doc as any)
  return doc
}

export async function listHiringRequisitionsFromMongo(params: {
  viewerId: string
  viewerDepartmentId: string | null
  isHrOrExec: boolean
}): Promise<Array<HiringRequisitionDoc & { hires: HiringRequisitionHireDoc[] }>> {
  await ensureRequisitionIndexes()
  const db = await getMongoDb()

  const filter: Record<string, unknown> = params.isHrOrExec
    ? {}
    : {
        $or: [
          { requested_by_user_id: params.viewerId },
          ...(params.viewerDepartmentId ? [{ department_id: params.viewerDepartmentId }] : []),
        ],
      }

  const reqs = await db
    .collection<HiringRequisitionDoc>('hr_hiring_requisitions')
    .find(filter, { projection: { _id: 0 } })
    .sort({ created_at: -1 })
    .limit(200)
    .toArray()

  if (reqs.length === 0) return []

  const reqIds = reqs.map((r) => r.id)
  const hires = await db
    .collection<HiringRequisitionHireDoc>('hr_hiring_requisition_hires')
    .find({ requisition_id: { $in: reqIds } }, { projection: { _id: 0 } })
    .sort({ created_at: 1 })
    .toArray()

  const hiresByReq = new Map<string, HiringRequisitionHireDoc[]>()
  for (const h of hires) {
    if (!hiresByReq.has(h.requisition_id)) hiresByReq.set(h.requisition_id, [])
    hiresByReq.get(h.requisition_id)!.push(h)
  }

  return reqs.map((r) => ({
    ...r,
    hires: hiresByReq.get(r.id) ?? [],
  }))
}

export async function getHiringRequisitionByIdFromMongo(
  id: string
): Promise<(HiringRequisitionDoc & { hires: HiringRequisitionHireDoc[] }) | null> {
  await ensureRequisitionIndexes()
  const db = await getMongoDb()
  const req = await db
    .collection<HiringRequisitionDoc>('hr_hiring_requisitions')
    .findOne({ id }, { projection: { _id: 0 } })
  if (!req) return null

  const hires = await db
    .collection<HiringRequisitionHireDoc>('hr_hiring_requisition_hires')
    .find({ requisition_id: id }, { projection: { _id: 0 } })
    .sort({ created_at: 1 })
    .toArray()

  return { ...req, hires }
}

export async function updateHiringRequisitionInMongo(
  id: string,
  patch: Partial<
    Pick<
      HiringRequisitionDoc,
      'status' | 'linked_career_role_id' | 'hr_owner_user_id' | 'hr_notes'
    >
  >
): Promise<HiringRequisitionDoc | null> {
  await ensureRequisitionIndexes()
  const db = await getMongoDb()
  const now = new Date().toISOString()
  const res = await db
    .collection<HiringRequisitionDoc>('hr_hiring_requisitions')
    .findOneAndUpdate(
      { id },
      { $set: { ...patch, updated_at: now } },
      { returnDocument: 'after', projection: { _id: 0 } }
    )
  return res ?? null
}

export async function recordHireAgainstRequisitionInMongo(input: {
  requisitionId: string
  linkedOfferId: string | null
  hiredUserId: string
  hiredUserName: string
  hiredUserEmail: string
  interimManagerId: string | null
  interimManagerName: string | null
}): Promise<HiringRequisitionHireDoc | null> {
  await ensureRequisitionIndexes()
  const db = await getMongoDb()
  const req = await db
    .collection<HiringRequisitionDoc>('hr_hiring_requisitions')
    .findOne({ id: input.requisitionId }, { projection: { _id: 0 } })
  if (!req) return null

  const now = new Date().toISOString()
  const existing = await db
    .collection<HiringRequisitionHireDoc>('hr_hiring_requisition_hires')
    .findOne(
      { requisition_id: input.requisitionId, hired_user_id: input.hiredUserId },
      { projection: { _id: 0 } }
    )
  if (existing) return existing

  const hireDoc: HiringRequisitionHireDoc = {
    id: randomUUID(),
    requisition_id: input.requisitionId,
    linked_offer_id: input.linkedOfferId,
    hired_user_id: input.hiredUserId,
    hired_user_name: input.hiredUserName,
    hired_user_email: input.hiredUserEmail,
    assigned_manager_id: input.interimManagerId,
    assigned_manager_name: input.interimManagerName,
    placement_status: 'pending_placement',
    placed_by_user_id: null,
    placed_at: null,
    created_at: now,
  }

  await db.collection<HiringRequisitionHireDoc>('hr_hiring_requisition_hires').insertOne(hireDoc as any)
  await db.collection<HiringRequisitionDoc>('hr_hiring_requisitions').updateOne(
    { id: input.requisitionId },
    {
      $set: {
        status: 'partially_placed',
        updated_at: now,
      },
    }
  )

  return hireDoc
}

export async function markHirePlacedInMongo(params: {
  requisitionId: string
  hiredUserId: string
  assignedManagerId: string
  assignedManagerName: string
  placedByUserId: string
}): Promise<{ ok: boolean; newStatus: RequisitionStatus }> {
  await ensureRequisitionIndexes()
  const db = await getMongoDb()
  const now = new Date().toISOString()

  await db.collection<HiringRequisitionHireDoc>('hr_hiring_requisition_hires').updateOne(
    { requisition_id: params.requisitionId, hired_user_id: params.hiredUserId },
    {
      $set: {
        assigned_manager_id: params.assignedManagerId,
        assigned_manager_name: params.assignedManagerName,
        placement_status: 'placed',
        placed_by_user_id: params.placedByUserId,
        placed_at: now,
      },
    }
  )

  const [req, placedCount] = await Promise.all([
    db
      .collection<HiringRequisitionDoc>('hr_hiring_requisitions')
      .findOne({ id: params.requisitionId }, { projection: { _id: 0, headcount: 1 } }),
    db.collection<HiringRequisitionHireDoc>('hr_hiring_requisition_hires').countDocuments({
      requisition_id: params.requisitionId,
      placement_status: 'placed',
    }),
  ])

  const targetHeadcount = req?.headcount ?? 1
  const newStatus: RequisitionStatus = placedCount >= targetHeadcount ? 'fulfilled' : 'partially_placed'

  await db.collection<HiringRequisitionDoc>('hr_hiring_requisitions').updateOne(
    { id: params.requisitionId },
    { $set: { status: newStatus, updated_at: now } }
  )

  return { ok: true, newStatus }
}
