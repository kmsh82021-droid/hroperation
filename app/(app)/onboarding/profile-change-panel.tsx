"use client"

import { useEffect, useState } from "react"
import {
  MapPin,
  Phone,
  Send,
  CheckCircle2,
  XCircle,
  Clock,
  ShieldAlert,
  RefreshCw,
} from "lucide-react"
import { GeofenceMap } from "@/components/shared/geofence-map"
import { toast } from "sonner"

interface ChangeRequest {
  id: string
  user_id: string
  employee_name: string
  employee_email: string
  current_phone: string | null
  current_address: string | null
  new_phone: string | null
  new_work_address: string | null
  new_work_lat: number | null
  new_work_lng: number | null
  reason: string
  status: "pending" | "approved" | "rejected"
  reviewed_by_name: string | null
  review_note: string | null
  reviewed_at: string | null
  created_at: string
}

interface Props {
  hasLockedProfile: boolean
  onApproved?: () => void
}

export function ProfileChangePanel({ hasLockedProfile, onApproved }: Props) {
  const [loading, setLoading] = useState(true)
  const [missingTable, setMissingTable] = useState(false)
  const [myRequests, setMyRequests] = useState<ChangeRequest[]>([])
  const [pendingApprovals, setPendingApprovals] = useState<ChangeRequest[]>([])
  const [canApprove, setCanApprove] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)

  // Employee request form state
  const [showForm, setShowForm] = useState(false)
  const [newPhone, setNewPhone] = useState("")
  const [newAddress, setNewAddress] = useState("")
  const [newLat, setNewLat] = useState<number | null>(null)
  const [newLng, setNewLng] = useState<number | null>(null)
  const [capturingGps, setCapturingGps] = useState(false)
  const [reason, setReason] = useState("")
  const [submitting, setSubmitting] = useState(false)

  async function loadRequests() {
    setLoading(true)
    try {
      const res = await fetch("/api/profile-change-requests", { cache: "no-store" })
      if (!res.ok) return
      const data = await res.json()
      setMissingTable(Boolean(data.missingTable))
      setMyRequests(data.myRequests || [])
      setPendingApprovals(data.pendingApprovals || [])
      setCanApprove(Boolean(data.canApprove))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadRequests()
  }, [])

  function captureNewGps() {
    if (!navigator.geolocation) {
      toast.error("GPS Location is not supported on this browser.")
      return
    }
    setCapturingGps(true)
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = pos.coords.latitude
        const lng = pos.coords.longitude
        setNewLat(lat)
        setNewLng(lng)
        setCapturingGps(false)
        toast.success("New work location GPS captured!")
        if (!newAddress.trim()) {
          try {
            const res = await fetch(
              `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}&zoom=18`,
              { headers: { Accept: "application/json" } }
            )
            if (res.ok) {
              const geo = await res.json()
              if (geo?.display_name) setNewAddress(String(geo.display_name))
            }
          } catch {
            // Optional auto-fill
          }
        }
      },
      () => {
        setCapturingGps(false)
        toast.error("Could not capture GPS location. Please allow Location access.")
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 }
    )
  }

  async function handleSubmitRequest(e: React.FormEvent) {
    e.preventDefault()
    if (!newPhone.trim() && !newAddress.trim()) {
      toast.error("Enter a new phone number, a new work address, or both.")
      return
    }
    if (newAddress.trim() && (newLat === null || newLng === null)) {
      toast.error("Please capture the GPS location for your new work address.")
      return
    }
    setSubmitting(true)
    try {
      const res = await fetch("/api/profile-change-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          new_phone: newPhone.trim() || undefined,
          new_work_address: newAddress.trim() || undefined,
          new_work_lat: newAddress.trim() ? newLat : null,
          new_work_lng: newAddress.trim() ? newLng : null,
          reason: reason.trim(),
        }),
      })
      const data = await res.json()
      if (!res.ok) {
        toast.error(data.error || "Could not submit request.")
        return
      }
      toast.success("Update request submitted to your Manager for approval!")
      setShowForm(false)
      setNewPhone("")
      setNewAddress("")
      setNewLat(null)
      setNewLng(null)
      setReason("")
      await loadRequests()
    } finally {
      setSubmitting(false)
    }
  }

  async function handleReview(id: string, action: "approve" | "reject") {
    setBusyId(id)
    try {
      const res = await fetch("/api/profile-change-requests", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, action }),
      })
      const data = await res.json()
      if (!res.ok) {
        toast.error(data.error || "Action failed.")
        return
      }
      toast.success(
        action === "approve"
          ? "Approved! Employee's phone & work address updated live in DB ✓"
          : "Request rejected."
      )
      await loadRequests()
      if (action === "approve" && onApproved) onApproved()
    } finally {
      setBusyId(null)
    }
  }

  if (loading || missingTable) return null

  return (
    <div className="space-y-6">
      {/* Manager / Admin Approval Queue */}
      {canApprove && pendingApprovals.length > 0 && (
        <div className="rounded-2xl border border-amber-500/40 bg-amber-500/5 p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-extrabold uppercase tracking-wider text-amber-400 flex items-center gap-2">
              <ShieldAlert className="h-4 w-4" />
              Pending Phone / Work Address Update Requests ({pendingApprovals.length})
            </h2>
            <button
              type="button"
              onClick={loadRequests}
              className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
            >
              <RefreshCw className="h-3 w-3" /> Refresh
            </button>
          </div>

          <div className="space-y-4">
            {pendingApprovals.map((req) => (
              <div
                key={req.id}
                className="rounded-xl border border-border bg-card p-4 space-y-3"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <p className="font-bold text-sm text-foreground">{req.employee_name}</p>
                    <p className="text-xs text-muted-foreground">{req.employee_email}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={busyId === req.id}
                      onClick={() => handleReview(req.id, "approve")}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 px-3.5 py-2 text-xs font-bold text-white cursor-pointer disabled:opacity-60"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Approve &amp; Update DB ✓
                    </button>
                    <button
                      type="button"
                      disabled={busyId === req.id}
                      onClick={() => handleReview(req.id, "reject")}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-red-500/35 bg-red-500/10 hover:bg-red-500/20 px-3 py-2 text-xs font-semibold text-red-400 cursor-pointer disabled:opacity-60"
                    >
                      <XCircle className="h-3.5 w-3.5" />
                      Reject
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  {req.new_phone && (
                    <div className="rounded-lg border border-border bg-muted/30 p-3 space-y-1">
                      <p className="font-semibold text-muted-foreground">Phone Number Change</p>
                      <p className="line-through text-muted-foreground">{req.current_phone || "—"}</p>
                      <p className="font-bold text-emerald-400">→ {req.new_phone}</p>
                    </div>
                  )}
                  {req.new_work_address && (
                    <div className="rounded-lg border border-border bg-muted/30 p-3 space-y-1">
                      <p className="font-semibold text-muted-foreground">Work Address Change</p>
                      <p className="line-through text-muted-foreground">{req.current_address || "—"}</p>
                      <p className="font-bold text-emerald-400">→ {req.new_work_address}</p>
                    </div>
                  )}
                </div>

                <p className="text-xs text-muted-foreground">
                  <strong className="text-foreground">Reason:</strong> {req.reason}
                </p>

                {req.new_work_lat != null && req.new_work_lng != null && (
                  <GeofenceMap
                    workLat={req.new_work_lat}
                    workLng={req.new_work_lng}
                    radiusM={500}
                    heightClass="h-40"
                  />
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Employee: Request Phone or Work Address Update */}
      {hasLockedProfile && (
        <div className="rounded-2xl border border-border bg-card p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold">Need to Update Phone Number or Work Address?</h3>
              <p className="text-xs text-muted-foreground mt-0.5">
                Submit a change request here. Once your Manager approves it, your database profile &amp; 500m clock-in location update automatically.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowForm((s) => !s)}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-red-600 to-orange-500 px-4 py-2 text-xs font-bold text-white shrink-0 cursor-pointer"
            >
              <Send className="h-3.5 w-3.5" />
              {showForm ? "Close Form" : "Request Update"}
            </button>
          </div>

          {showForm && (
            <form onSubmit={handleSubmitRequest} className="space-y-4 pt-2 border-t border-border">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-muted-foreground mb-1">
                    New Phone Number (leave blank if unchanged)
                  </label>
                  <div className="relative">
                    <Phone className="h-3.5 w-3.5 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="tel"
                      value={newPhone}
                      onChange={(e) => setNewPhone(e.target.value)}
                      placeholder="+91 98765 43210"
                      className="w-full h-10 rounded-xl border border-border bg-background pl-9 pr-3 text-sm focus:border-orange-500 focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-muted-foreground mb-1">
                    New Work Address (leave blank if unchanged)
                  </label>
                  <input
                    type="text"
                    value={newAddress}
                    onChange={(e) => setNewAddress(e.target.value)}
                    placeholder="New House/Flat, Street, Area, City"
                    className="w-full h-10 rounded-xl border border-border bg-background px-3 text-sm focus:border-orange-500 focus:outline-none"
                  />
                </div>
              </div>

              {newAddress.trim() && (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs text-muted-foreground">
                      Capture GPS while at your new work location so your 500m circle updates accurately:
                    </span>
                    <button
                      type="button"
                      onClick={captureNewGps}
                      disabled={capturingGps}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 px-3.5 py-2 text-xs font-bold text-white shrink-0"
                    >
                      <MapPin className="h-3.5 w-3.5" />
                      {capturingGps
                        ? "Reading GPS..."
                        : newLat !== null
                        ? "Recapture New GPS"
                        : "Capture New Work GPS"}
                    </button>
                  </div>
                  {newLat !== null && newLng !== null && (
                    <GeofenceMap
                      workLat={newLat}
                      workLng={newLng}
                      radiusM={500}
                      liveLat={newLat}
                      liveLng={newLng}
                      heightClass="h-44"
                    />
                  )}
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-muted-foreground mb-1">
                  Reason for Update *
                </label>
                <input
                  type="text"
                  required
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="e.g. Shifted to new residence / Changed mobile number"
                  className="w-full h-10 rounded-xl border border-border bg-background px-3 text-sm focus:border-orange-500 focus:outline-none"
                />
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 px-5 py-2.5 text-xs font-bold text-white cursor-pointer disabled:opacity-60"
                >
                  <Send className="h-3.5 w-3.5" />
                  {submitting ? "Submitting..." : "Submit to Manager for Approval"}
                </button>
              </div>
            </form>
          )}

          {/* Employee's Own Request History */}
          {myRequests.length > 0 && (
            <div className="space-y-2 pt-2 border-t border-border">
              <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                My Update Requests
              </p>
              {myRequests.map((r) => (
                <div
                  key={r.id}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-xl border border-border bg-background/60 px-3.5 py-2.5 text-xs"
                >
                  <div className="space-y-0.5">
                    <p className="font-medium text-foreground">
                      {r.new_phone ? `Phone → ${r.new_phone}` : ""}
                      {r.new_phone && r.new_work_address ? " · " : ""}
                      {r.new_work_address ? `Address → ${r.new_work_address}` : ""}
                    </p>
                    <p className="text-muted-foreground">
                      Reason: {r.reason}
                      {r.reviewed_by_name ? ` · Reviewed by ${r.reviewed_by_name}` : ""}
                    </p>
                  </div>
                  <span
                    className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-bold shrink-0 w-fit ${
                      r.status === "approved"
                        ? "bg-emerald-500/15 text-emerald-400"
                        : r.status === "rejected"
                        ? "bg-red-500/15 text-red-400"
                        : "bg-amber-500/15 text-amber-400"
                    }`}
                  >
                    {r.status === "approved" ? (
                      <>
                        <CheckCircle2 className="h-3 w-3" /> Approved &amp; Updated
                      </>
                    ) : r.status === "rejected" ? (
                      <>
                        <XCircle className="h-3 w-3" /> Rejected
                      </>
                    ) : (
                      <>
                        <Clock className="h-3 w-3" /> Pending Manager Approval
                      </>
                    )}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
