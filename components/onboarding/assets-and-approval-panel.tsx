"use client"

import { useCallback, useEffect, useState } from "react"
import {
  CheckCircle2,
  Laptop,
  Loader2,
  MapPin,
  Plus,
  ShieldAlert,
  Trash2,
  XCircle,
} from "lucide-react"
import { toast } from "sonner"

interface IssuedAsset {
  id?: string
  title: string
  description: string
  cost_inr: number
  issued_date: string
  returned?: boolean
}

interface AssetsApiData {
  canManageAssets: boolean
  myAssets: {
    asset_count_declared: number
    assets: IssuedAsset[]
    liability_terms: string
    acknowledged_by_employee: boolean
    acknowledged_at: string | null
  }
  myAddressApproval: {
    work_address: string
    status: "pending" | "approved" | "rejected"
    reviewed_by_name: string | null
    rejection_reason: string | null
  } | null
  pendingAddressApprovals: Array<{
    user_id: string
    employee_name: string
    employee_email: string
    work_address: string
    work_lat: number | null
    work_lng: number | null
    status: string
  }>
  staffAssets: Array<{
    user_id: string
    name: string
    email: string
    asset_count_declared: number
    assets: IssuedAsset[]
    liability_terms: string
    acknowledged_by_employee: boolean
    updated_by_name: string | null
  }>
}

export function AssetsAndApprovalPanel() {
  const [data, setData] = useState<AssetsApiData | null>(null)
  const [loading, setLoading] = useState(true)
  const [selectedUserId, setSelectedUserId] = useState("")
  const [draftAssets, setDraftAssets] = useState<IssuedAsset[]>([])
  const [draftTerms, setDraftTerms] = useState("")
  const [saving, setSaving] = useState(false)
  const [reviewingId, setReviewingId] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch("/api/onboarding/assets", { cache: "no-store" })
      if (res.ok) {
        const json = (await res.json()) as AssetsApiData
        setData(json)
        if (json.canManageAssets && json.staffAssets.length > 0) {
          setSelectedUserId((prev) => {
            const nextId = prev || json.staffAssets[0].user_id
            const found = json.staffAssets.find((s) => s.user_id === nextId)
            if (found) {
              setDraftAssets(found.assets || [])
              setDraftTerms(found.liability_terms || "")
            }
            return nextId
          })
        }
      }
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  function handleSelectStaff(userId: string) {
    setSelectedUserId(userId)
    const found = data?.staffAssets.find((s) => s.user_id === userId)
    if (found) {
      setDraftAssets(found.assets || [])
      setDraftTerms(found.liability_terms || "")
    }
  }

  async function handleSaveAssets() {
    if (!selectedUserId) return
    setSaving(true)
    try {
      const res = await fetch("/api/onboarding/assets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "save_assets",
          targetUserId: selectedUserId,
          assets: draftAssets,
          liabilityTerms: draftTerms,
        }),
      })
      const json = await res.json()
      if (!res.ok) {
        toast.error(json.error || "Failed to save assigned assets.")
      } else {
        toast.success(
          draftAssets.length === 0
            ? "Saved: 0 company assets assigned."
            : `Saved ${draftAssets.length} assigned company asset(s) in Cloudflare D1.`
        )
        await load()
      }
    } finally {
      setSaving(false)
    }
  }

  async function handleReviewAddress(targetUserId: string, decision: "approved" | "rejected") {
    let rejectionReason: string | undefined
    if (decision === "rejected") {
      rejectionReason = window.prompt("Reason for rejecting work address:") || "Address mismatch"
    }
    setReviewingId(targetUserId)
    try {
      const res = await fetch("/api/onboarding/assets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "review_address",
          targetUserId,
          decision,
          rejectionReason,
        }),
      })
      const json = await res.json()
      if (!res.ok) {
        toast.error(json.error || "Failed to review address.")
      } else {
        toast.success(
          decision === "approved"
            ? "Work address approved — employee can now mark attendance."
            : "Work address rejected & onboarding unlocked for re-submission."
        )
        await load()
      }
    } finally {
      setReviewingId(null)
    }
  }

  if (loading || !data) return null

  return (
    <div className="space-y-4">
      {/* 1. Employee's Own Address Approval Status Banner */}
      {data.myAddressApproval && (
        <div
          className={`rounded-xl border px-4 py-3 text-xs flex items-start gap-2.5 ${
            data.myAddressApproval.status === "approved"
              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
              : data.myAddressApproval.status === "rejected"
              ? "border-red-500/30 bg-red-500/10 text-red-300"
              : "border-amber-500/30 bg-amber-500/10 text-amber-300"
          }`}
        >
          <MapPin className="h-4 w-4 shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold">
              Work Address Manager Approval:{" "}
              <span className="uppercase">{data.myAddressApproval.status}</span>
            </p>
            <p className="opacity-90 mt-0.5">
              {data.myAddressApproval.status === "approved"
                ? `Approved by ${data.myAddressApproval.reviewed_by_name || "Manager"}. You are cleared to mark attendance.`
                : data.myAddressApproval.status === "rejected"
                ? `Rejected (${data.myAddressApproval.rejection_reason || "Address issue"}). Please update and re-submit your work address.`
                : "Your Reporting Manager must approve your onboarding work address before you can mark attendance."}
            </p>
          </div>
        </div>
      )}

      {/* 2. Employee's Own Assigned Company Assets Card */}
      <div className="rounded-2xl border border-border/60 bg-card p-5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Laptop className="h-4 w-4 text-cyan-400" />
            <h3 className="text-sm font-bold text-foreground">
              Assigned Company Assets ({data.myAssets.asset_count_declared})
            </h3>
          </div>
          {data.myAssets.acknowledged_by_employee && (
            <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-400">
              Acknowledged
            </span>
          )}
        </div>

        {data.myAssets.assets.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            <strong>0</strong> company assets assigned.
          </p>
        ) : (
          <div className="space-y-2">
            {data.myAssets.assets.map((a, idx) => (
              <div
                key={a.id || idx}
                className="rounded-lg border border-border/60 bg-muted/20 p-3 text-xs flex flex-wrap justify-between gap-2"
              >
                <div>
                  <p className="font-semibold text-foreground">{a.title}</p>
                  {a.description && <p className="text-muted-foreground mt-0.5">{a.description}</p>}
                </div>
                <div className="text-right">
                  <p className="font-mono font-semibold text-amber-400">
                    ₹{Math.round(Number(a.cost_inr) || 0).toLocaleString("en-IN")}
                  </p>
                  <p className="text-[11px] text-muted-foreground">Issued: {a.issued_date}</p>
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="rounded-lg border border-amber-500/25 bg-amber-500/5 p-3 text-[11px] text-muted-foreground flex items-start gap-2">
          <ShieldAlert className="h-4 w-4 text-amber-400 shrink-0 mt-0.5" />
          <p>{data.myAssets.liability_terms}</p>
        </div>
      </div>

      {/* 3. Manager / HR Pending Work Address Approvals */}
      {data.pendingAddressApprovals.length > 0 && (
        <div className="rounded-2xl border border-amber-500/30 bg-amber-500/5 p-5 space-y-3">
          <h3 className="text-sm font-bold text-amber-300 flex items-center gap-2">
            <MapPin className="h-4 w-4" />
            Pending Onboarding Work Address Approvals ({data.pendingAddressApprovals.length})
          </h3>
          <p className="text-xs text-muted-foreground">
            Employees cannot mark attendance until their Reporting Manager approves their onboarding work address.
          </p>
          <div className="space-y-2">
            {data.pendingAddressApprovals.map((a) => (
              <div
                key={a.user_id}
                className="rounded-xl border border-border/60 bg-card p-3.5 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="text-xs">
                  <p className="font-semibold text-foreground">
                    {a.employee_name} <span className="font-normal text-muted-foreground">({a.employee_email})</span>
                  </p>
                  <p className="text-muted-foreground mt-0.5">
                    Address: <span className="text-foreground">{a.work_address}</span>
                    {a.work_lat != null && a.work_lng != null
                      ? ` (${a.work_lat.toFixed(4)}, ${a.work_lng.toFixed(4)})`
                      : ""}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => handleReviewAddress(a.user_id, "approved")}
                    disabled={reviewingId === a.user_id}
                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Approve Address
                  </button>
                  <button
                    onClick={() => handleReviewAddress(a.user_id, "rejected")}
                    disabled={reviewingId === a.user_id}
                    className="inline-flex items-center gap-1 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-1.5 text-xs font-semibold text-red-300 hover:bg-red-500/20 disabled:opacity-50"
                  >
                    <XCircle className="h-3.5 w-3.5" />
                    Reject
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 4. IT Department / HR Asset Issuance Editor (Cloudflare D1) */}
      {data.canManageAssets && data.staffAssets.length > 0 && (
        <div className="rounded-2xl border border-cyan-500/30 bg-card p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-foreground flex items-center gap-2">
                <Laptop className="h-4 w-4 text-cyan-400" />
                IT / HR Company Asset Assignment Register (Cloudflare D1)
              </h3>
              <p className="text-xs text-muted-foreground mt-0.5">
                Assign exact company assets (or explicitly save 0 assets) with serial/description, ₹ cost, issue date, and mandatory full-recovery terms.
              </p>
            </div>
            <select
              value={selectedUserId}
              onChange={(e) => handleSelectStaff(e.target.value)}
              className="rounded-lg border border-border bg-background px-3 py-1.5 text-xs text-foreground"
            >
              {data.staffAssets.map((s) => (
                <option key={s.user_id} value={s.user_id}>
                  {s.name} ({s.asset_count_declared} assets)
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-2.5">
            {draftAssets.length === 0 ? (
              <div className="rounded-lg border border-dashed border-border p-3 text-xs text-muted-foreground">
                Currently <strong>0 assets</strong> listed. Click <strong>Save Assets</strong> to explicitly record 0 assets, or add an asset below.
              </div>
            ) : (
              draftAssets.map((item, idx) => (
                <div
                  key={item.id || idx}
                  className="grid grid-cols-1 gap-2 rounded-lg border border-border/70 bg-muted/20 p-3 sm:grid-cols-12"
                >
                  <input
                    type="text"
                    placeholder="Asset Title (e.g. Dell Latitude Laptop)"
                    value={item.title}
                    onChange={(e) =>
                      setDraftAssets((prev) =>
                        prev.map((a, i) => (i === idx ? { ...a, title: e.target.value } : a))
                      )
                    }
                    className="sm:col-span-3 rounded border border-border bg-background px-2.5 py-1.5 text-xs"
                  />
                  <input
                    type="text"
                    placeholder="Description / Serial No. / Condition"
                    value={item.description}
                    onChange={(e) =>
                      setDraftAssets((prev) =>
                        prev.map((a, i) => (i === idx ? { ...a, description: e.target.value } : a))
                      )
                    }
                    className="sm:col-span-4 rounded border border-border bg-background px-2.5 py-1.5 text-xs"
                  />
                  <input
                    type="number"
                    min={0}
                    placeholder="Cost (₹)"
                    value={item.cost_inr || ""}
                    onChange={(e) =>
                      setDraftAssets((prev) =>
                        prev.map((a, i) =>
                          i === idx ? { ...a, cost_inr: Number(e.target.value) || 0 } : a
                        )
                      )
                    }
                    className="sm:col-span-2 rounded border border-border bg-background px-2.5 py-1.5 text-xs"
                  />
                  <input
                    type="date"
                    value={item.issued_date}
                    onChange={(e) =>
                      setDraftAssets((prev) =>
                        prev.map((a, i) => (i === idx ? { ...a, issued_date: e.target.value } : a))
                      )
                    }
                    className="sm:col-span-2 rounded border border-border bg-background px-2.5 py-1.5 text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => setDraftAssets((prev) => prev.filter((_, i) => i !== idx))}
                    className="sm:col-span-1 inline-flex items-center justify-center rounded border border-red-500/30 bg-red-500/10 text-red-400 hover:bg-red-500/20"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))
            )}
          </div>

          <textarea
            rows={2}
            value={draftTerms}
            onChange={(e) => setDraftTerms(e.target.value)}
            placeholder="Mandatory Asset Responsibility & Full Recovery Terms..."
            className="w-full rounded-lg border border-border bg-background px-3 py-2 text-xs text-foreground"
          />

          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() =>
                setDraftAssets((prev) => [
                  ...prev,
                  {
                    title: "",
                    description: "",
                    cost_inr: 0,
                    issued_date: new Date().toISOString().slice(0, 10),
                  },
                ])
              }
              className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-3 py-1.5 text-xs font-semibold text-cyan-300 hover:bg-cyan-500/20"
            >
              <Plus className="h-3.5 w-3.5" />
              Add IT / Company Asset
            </button>

            <button
              type="button"
              onClick={handleSaveAssets}
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-cyan-500 disabled:opacity-50"
            >
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Save Assets ({draftAssets.length})
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
