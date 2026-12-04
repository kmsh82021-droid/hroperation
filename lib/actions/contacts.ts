"use server"

import { revalidatePath } from "next/cache"
import {
  getServerAccessContext,
  addExternalContactInD1,
  updateExternalContactInD1,
  deleteExternalContactInD1,
} from "@/lib/rbac-server"
import { canManageOrg } from "@/lib/rbac"
import { writeAuditLog } from "@/lib/audit"

export async function addContact(data: {
  name: string
  email?: string
  phone?: string
  company?: string
  job_title?: string
  notes?: string
}) {
  const ctx = await getServerAccessContext()
  if (!ctx) return { success: false, error: "Not authenticated" }
  if (!data.name?.trim()) return { success: false, error: "Name is required" }

  const res = await addExternalContactInD1({
    added_by: ctx.userId,
    name: data.name,
    email: data.email || null,
    phone: data.phone || null,
    company: data.company || null,
    job_title: data.job_title || null,
    notes: data.notes || null,
  })

  if (!res.ok) return { success: false, error: res.error ?? "Failed to save contact" }

  await writeAuditLog({
    actorId: ctx.userId,
    actorEmail: ctx.email,
    action: "contact_created",
    entityTable: "external_contacts",
    entityId: res.id ?? null,
    afterData: { name: data.name, company: data.company ?? null },
  })

  revalidatePath("/directory")
  return { success: true }
}

export async function updateContact(
  id: string,
  data: {
    name: string
    email?: string
    phone?: string
    company?: string
    job_title?: string
    notes?: string
  }
) {
  const ctx = await getServerAccessContext()
  if (!ctx) return { success: false, error: "Not authenticated" }

  const res = await updateExternalContactInD1(
    id,
    ctx.userId,
    canManageOrg(ctx.access.accessLevel),
    {
      name: data.name,
      email: data.email || null,
      phone: data.phone || null,
      company: data.company || null,
      job_title: data.job_title || null,
      notes: data.notes || null,
    }
  )

  if (!res.ok) return { success: false, error: res.error ?? "Failed to update contact" }
  revalidatePath("/directory")
  return { success: true }
}

export async function deleteContact(id: string) {
  const ctx = await getServerAccessContext()
  if (!ctx) return { success: false, error: "Not authenticated" }

  const res = await deleteExternalContactInD1(id, ctx.userId, canManageOrg(ctx.access.accessLevel))
  if (!res.ok) return { success: false, error: res.error ?? "Failed to delete contact" }

  await writeAuditLog({
    actorId: ctx.userId,
    actorEmail: ctx.email,
    action: "contact_deleted",
    entityTable: "external_contacts",
    entityId: id,
  })

  revalidatePath("/directory")
  return { success: true }
}
