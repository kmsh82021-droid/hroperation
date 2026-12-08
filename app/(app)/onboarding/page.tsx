"use client"

import { useEffect, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import {
  ShieldCheck,
  MapPin,
  Camera,
  Phone,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  Lock,
  RotateCcw,
  Users,
  ExternalLink,
  FileText,
  Upload,
} from "lucide-react"
import { captureFaceFromVideo, loadFaceApiModels } from "@/lib/face-id"
import { GeofenceMap } from "@/components/shared/geofence-map"
import { ProfileChangePanel } from "./profile-change-panel"
import { AssetsAndApprovalPanel } from "@/components/onboarding/assets-and-approval-panel"
import { toast } from "sonner"
import { useAuth } from "@/lib/providers"

type DocKey = "tenth" | "twelfth" | "graduation" | "aadhaar" | "pan" | "character"
type UploadedDocMap = Partial<Record<DocKey, { url: string; name: string }>>

const ONBOARDING_DOC_SLOTS: Array<{ key: DocKey; label: string; hint: string }> = [
  { key: "tenth", label: "10th Certificate / Marksheet", hint: "PDF, JPG, or PNG (max 5 MB)" },
  { key: "twelfth", label: "12th Certificate / Marksheet", hint: "PDF, JPG, or PNG (max 5 MB)" },
  { key: "graduation", label: "Graduation / Final Year Certificate", hint: "Degree or latest semester marksheet" },
  { key: "aadhaar", label: "Aadhaar Card (Proof of ID)", hint: "Front & back PDF or clear image" },
  { key: "pan", label: "PAN Card", hint: "Clear scan or photo (max 5 MB)" },
  { key: "character", label: "Character Certificate", hint: "From college / institution / authority" },
]

interface OnboardingRecord {
  user_id: string
  phone: string
  work_address: string
  work_lat: number
  work_lng: number
  allowed_radius_m: number
  face_photo_data_url: string | null
  documents?: UploadedDocMap | null
  terms_accepted: boolean
  terms_accepted_at: string | null
  is_locked: boolean
  updated_at: string
}

interface AdminStaffRow {
  user_id: string
  name: string
  email: string
  onboarding: OnboardingRecord | null
}

export default function OnboardingPage() {
  const router = useRouter()
  const { isFounder } = useAuth()
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const streamRef = useRef<MediaStream | null>(null)

  const [loading, setLoading] = useState(true)
  const [isAdmin, setIsAdmin] = useState(false)
  const [missingTable, setMissingTable] = useState(false)
  const [existing, setExisting] = useState<OnboardingRecord | null>(null)
  const [jobTerms, setJobTerms] = useState<{
    role_title?: string
    terms_conditions?: string
    leave_clauses?: string
    notice_period_days?: number
  } | null>(null)
  const [allProfiles, setAllProfiles] = useState<AdminStaffRow[]>([])
  const [activeTab, setActiveTab] = useState<"register" | "admin">("register")

  // Form state
  const [phone, setPhone] = useState("")
  const [workAddress, setWorkAddress] = useState("")
  const [workLat, setWorkLat] = useState<number | null>(null)
  const [workLng, setWorkLng] = useState<number | null>(null)
  const [gpsAccuracy, setGpsAccuracy] = useState<number | null>(null)
  const [capturingGps, setCapturingGps] = useState(false)

  // Camera & Face ID state
  const [cameraOn, setCameraOn] = useState(false)
  const [capturingFace, setCapturingFace] = useState(false)
  const [faceDescriptor, setFaceDescriptor] = useState<number[] | null>(null)
  const [facePhoto, setFacePhoto] = useState<string | null>(null)
  const [documents, setDocuments] = useState<UploadedDocMap>({})
  const [uploadingDocKey, setUploadingDocKey] = useState<DocKey | null>(null)
  const [termsAccepted, setTermsAccepted] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [busyUserId, setBusyUserId] = useState<string | null>(null)

  async function loadStatus() {
    setLoading(true)
    try {
      const res = await fetch("/api/onboarding?scope=all", { cache: "no-store" })
      if (!res.ok) return
      const data = await res.json()
      setIsAdmin(Boolean(data.isAdmin))
      setMissingTable(Boolean(data.missingTable))
      setExisting(data.profile ?? null)
      setJobTerms(data.jobTerms ?? null)
      setAllProfiles(data.allProfiles ?? [])
      if (data.profile) {
        setPhone(data.profile.phone || "")
        setWorkAddress(data.profile.work_address || "")
        setWorkLat(data.profile.work_lat ?? null)
        setWorkLng(data.profile.work_lng ?? null)
        setFacePhoto(data.profile.face_photo_data_url ?? null)
        setDocuments(data.profile.documents ?? {})
        setTermsAccepted(Boolean(data.profile.terms_accepted))
      }
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadStatus()
    return () => stopCamera()
  }, [])

  function stopCamera() {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop())
      streamRef.current = null
    }
    setCameraOn(false)
  }

  async function startCamera() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      })
      streamRef.current = stream
      setCameraOn(true)
      // Pre-warm Face ID AI models in parallel
      loadFaceApiModels().catch(() => {})
      setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream
          videoRef.current.play().catch(() => {})
        }
      }, 60)
    } catch {
      toast.error("Camera access denied. Please allow camera permission to register your Face ID.")
    }
  }

  async function handleCaptureFace() {
    if (!videoRef.current) return
    setCapturingFace(true)
    try {
      const result = await captureFaceFromVideo(videoRef.current)
      if (!result.ok) {
        toast.error(result.error)
        return
      }
      setFaceDescriptor(result.descriptor)
      setFacePhoto(result.photoDataUrl)
      stopCamera()
      toast.success("Face ID captured successfully!")
    } catch (err: any) {
      toast.error(err?.message || "Failed to process Face ID. Please try again.")
    } finally {
      setCapturingFace(false)
    }
  }

  function handleCaptureGps() {
    if (!navigator.geolocation) {
      toast.error("GPS Location is not supported on this browser.")
      return
    }
    setCapturingGps(true)
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = pos.coords.latitude
        const lng = pos.coords.longitude
        setWorkLat(lat)
        setWorkLng(lng)
        setGpsAccuracy(Math.round(pos.coords.accuracy))
        setCapturingGps(false)
        toast.success("Work GPS coordinates captured! Verify your pin on the map below.")

        // Auto-fill readable address if the employee hasn't typed one yet (free reverse geocode)
        if (!workAddress.trim()) {
          try {
            const res = await fetch(
              `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}&zoom=18&addressdetails=1`,
              { headers: { Accept: "application/json" } }
            )
            if (res.ok) {
              const geo = await res.json()
              if (geo?.display_name) {
                setWorkAddress(String(geo.display_name))
              }
            }
          } catch {
            // Optional helper; employee can always type manually
          }
        }
      },
      (err) => {
        setCapturingGps(false)
        toast.error(
          err.code === 1
            ? "Location permission denied. Please allow Location access in your browser."
            : "Could not read GPS location. Please try again."
        )
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 }
    )
  }

  async function handleDocumentUpload(docKey: DocKey, file: File | null) {
    if (!file) return
    setUploadingDocKey(docKey)
    try {
      const fd = new FormData()
      fd.append("docType", docKey)
      fd.append("file", file)
      const res = await fetch("/api/onboarding/document", { method: "POST", body: fd })
      const data = await res.json()
      if (!res.ok || !data.url) {
        toast.error(data.error || "Document upload failed.")
        return
      }
      setDocuments((prev) => ({
        ...prev,
        [docKey]: { url: data.url, name: data.name || file.name },
      }))
      toast.success("Document uploaded to Sanity!")
    } catch {
      toast.error("Network error while uploading document.")
    } finally {
      setUploadingDocKey(null)
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (workLat === null || workLng === null) {
      toast.error("Please capture your Work Location GPS first.")
      return
    }
    if (!faceDescriptor || faceDescriptor.length !== 128) {
      toast.error("Please capture your live Face ID photo first.")
      return
    }
    const missingDocs = isFounder ? [] : ONBOARDING_DOC_SLOTS.filter((slot) => !documents[slot.key]?.url)
    if (missingDocs.length > 0) {
      toast.error(`Please upload all required documents (missing: ${missingDocs[0].label}).`)
      return
    }
    if (!termsAccepted) {
      toast.error("Please accept the Terms & Conditions.")
      return
    }

    setSubmitting(true)
    try {
      const res = await fetch("/api/onboarding", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          phone: phone.trim(),
          work_address: workAddress.trim(),
          work_lat: workLat,
          work_lng: workLng,
          face_descriptor: faceDescriptor,
          face_photo_data_url: facePhoto,
          documents,
          terms_accepted: true,
        }),
      })
      const data = await res.json()
      if (!res.ok) {
        toast.error(data.error || "Could not save registration.")
        return
      }
      toast.success("Registration complete! Your Face ID & Work Location are now verified.")
      await loadStatus()
      router.push("/attendance")
    } finally {
      setSubmitting(false)
    }
  }

  async function handleAdminReset(userId: string) {
    setBusyUserId(userId)
    try {
      const res = await fetch("/api/onboarding", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ user_id: userId, action: "reset" }),
      })
      if (res.ok) {
        toast.success("Employee Face ID & Work Location reset. They will re-register on next login.")
        await loadStatus()
      }
    } finally {
      setBusyUserId(null)
    }
  }

  async function handleRadiusChange(userId: string, radius: number) {
    setBusyUserId(userId)
    try {
      const res = await fetch("/api/onboarding", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ user_id: userId, action: "update_radius", allowed_radius_m: radius }),
      })
      if (res.ok) {
        toast.success(`Allowed geofence updated to ${radius} m`)
        await loadStatus()
      }
    } finally {
      setBusyUserId(null)
    }
  }

  const isLockedForUser = Boolean(existing?.is_locked && !isAdmin)

  return (
    <div className="max-w-4xl mx-auto p-4 sm:p-6 space-y-6 pb-12">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight flex items-center gap-2.5">
            <ShieldCheck className="h-7 w-7 text-orange-500" />
            Employee Registration — Face ID &amp; Work Location
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Required one-time setup for verified attendance clock-in.
          </p>
        </div>

        {isAdmin && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setActiveTab("register")}
              className={`rounded-xl px-3.5 py-2 text-xs font-semibold border transition-colors ${
                activeTab === "register"
                  ? "border-orange-500 bg-orange-500/15 text-orange-400"
                  : "border-border bg-card text-muted-foreground"
              }`}
            >
              My Face ID Setup
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("admin")}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold border transition-colors ${
                activeTab === "admin"
                  ? "border-orange-500 bg-orange-500/15 text-orange-400"
                  : "border-border bg-card text-muted-foreground"
              }`}
            >
              <Users className="h-3.5 w-3.5" />
              All Staff ({allProfiles.filter((p) => p.onboarding).length}/{allProfiles.length})
            </button>
          </div>
        )}
      </div>

      <AssetsAndApprovalPanel />

      {missingTable && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-amber-300 flex items-start gap-2.5">
          <AlertTriangle className="h-5 w-5 shrink-0 mt-0.5" />
          <div>
            <strong>Database setup needed:</strong> Run{" "}
            <code>supabase/migrations/20261203_face_id_geofence_onboarding.sql</code> in Supabase 2
            (wspinrmafrhwpgaegqni) SQL Editor to activate Face ID &amp; Work Location verification.
          </div>
        </div>
      )}

      {/* Manager Approval Queue & Employee Phone/Address Update Request Panel */}
      {!missingTable && (
        <ProfileChangePanel
          hasLockedProfile={Boolean(existing)}
          onApproved={loadStatus}
        />
      )}

      {/* ADMIN VIEW: All Staff Registration Status */}
      {isAdmin && activeTab === "admin" ? (
        <div className="rounded-2xl border border-border bg-card overflow-hidden">
          <div className="px-5 py-3.5 border-b border-border flex items-center justify-between">
            <h2 className="text-sm font-bold">Registered Staff Face IDs &amp; Work Locations</h2>
            <button
              type="button"
              onClick={loadStatus}
              className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
            >
              <RefreshCw className="h-3.5 w-3.5" /> Refresh
            </button>
          </div>
          <div className="divide-y divide-border">
            {allProfiles.map((row) => (
              <div
                key={row.user_id}
                className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
              >
                <div className="flex items-start gap-3">
                  {row.onboarding?.face_photo_data_url ? (
                    <img
                      src={row.onboarding.face_photo_data_url}
                      alt={row.name}
                      className="h-12 w-12 rounded-xl object-cover border border-border shrink-0"
                    />
                  ) : (
                    <div className="h-12 w-12 rounded-xl bg-muted flex items-center justify-center text-xs font-bold text-muted-foreground shrink-0">
                      N/A
                    </div>
                  )}
                  <div className="space-y-0.5 text-xs">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-bold text-sm text-foreground">{row.name}</span>
                      {row.onboarding ? (
                        <span className="rounded-full bg-emerald-500/15 text-emerald-400 px-2 py-0.5 text-[10px] font-bold">
                          Verified &amp; Locked
                        </span>
                      ) : (
                        <span className="rounded-full bg-amber-500/15 text-amber-400 px-2 py-0.5 text-[10px] font-bold">
                          Pending Registration
                        </span>
                      )}
                    </div>
                    <p className="text-muted-foreground">{row.email}</p>
                    {row.onboarding && (
                      <>
                        <p className="text-foreground/90">
                          <strong>Phone:</strong> {row.onboarding.phone} ·{" "}
                          <strong>Work Address:</strong> {row.onboarding.work_address}
                        </p>
                        <a
                          href={`https://www.google.com/maps?q=${row.onboarding.work_lat},${row.onboarding.work_lng}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-orange-400 hover:underline"
                        >
                          <MapPin className="h-3 w-3" />
                          {row.onboarding.work_lat.toFixed(5)}, {row.onboarding.work_lng.toFixed(5)}
                          <ExternalLink className="h-3 w-3" />
                        </a>
                        {row.onboarding.documents && Object.keys(row.onboarding.documents).length > 0 && (
                          <div className="flex flex-wrap gap-1.5 pt-1.5">
                            {ONBOARDING_DOC_SLOTS.map((slot) => {
                              const doc = row.onboarding?.documents?.[slot.key]
                              if (!doc?.url) return null
                              return (
                                <a
                                  key={slot.key}
                                  href={doc.url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 rounded-md border border-border bg-background px-2 py-0.5 text-[10px] font-semibold text-foreground hover:border-orange-500 hover:text-orange-400"
                                >
                                  <FileText className="h-2.5 w-2.5 text-orange-500" />
                                  {slot.label.split(" ")[0]}
                                </a>
                              )
                            })}
                          </div>
                        )}
                      </>
                    )}
                  </div>
                </div>

                {row.onboarding && (
                  <div className="flex items-center gap-2 shrink-0">
                    <select
                      value={row.onboarding.allowed_radius_m}
                      disabled={busyUserId === row.user_id}
                      onChange={(e) => handleRadiusChange(row.user_id, Number(e.target.value))}
                      className="h-8 rounded-lg border border-border bg-background px-2 text-xs"
                    >
                      <option value={100}>100 m</option>
                      <option value={200}>200 m</option>
                      <option value={500}>500 m</option>
                      <option value={1000}>1 km</option>
                      <option value={2000}>2 km</option>
                    </select>
                    <button
                      type="button"
                      disabled={busyUserId === row.user_id}
                      onClick={() => handleAdminReset(row.user_id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-red-500/40 bg-red-500/10 px-2.5 py-1.5 text-xs font-semibold text-red-400 hover:bg-red-500/20"
                    >
                      <RotateCcw className="h-3.5 w-3.5" /> Reset
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      ) : loading ? (
        <div className="rounded-2xl border border-border bg-card p-10 text-center text-sm text-muted-foreground">
          Checking your registration status...
        </div>
      ) : isLockedForUser && existing ? (
        /* Already Registered & Locked View for Employee */
        <div className="rounded-2xl border border-emerald-500/35 bg-card p-6 space-y-4">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-full bg-emerald-500/15 text-emerald-400 flex items-center justify-center">
              <CheckCircle2 className="h-6 w-6" />
            </div>
            <div>
              <h2 className="font-bold text-base">Face ID &amp; Work Location Verified</h2>
              <p className="text-xs text-muted-foreground">
                Your profile is locked for attendance security. Contact Founder / Admin if your work
                address changes.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
            <div className="rounded-xl border border-border bg-background/60 p-4 space-y-1.5 text-sm">
              <p className="text-xs text-muted-foreground">Registered Phone</p>
              <p className="font-semibold">{existing.phone}</p>
              <p className="text-xs text-muted-foreground pt-2">Registered Work Address</p>
              <p className="font-semibold">{existing.work_address}</p>
              <p className="text-xs text-emerald-400 pt-1">
                Allowed Clock-In Radius: {existing.allowed_radius_m} meters
              </p>
              <div className="mt-3">
                <GeofenceMap
                  workLat={existing.work_lat}
                  workLng={existing.work_lng}
                  radiusM={existing.allowed_radius_m}
                  heightClass="h-44"
                />
              </div>
            </div>

            {existing.face_photo_data_url && (
              <div className="rounded-xl border border-border bg-background/60 p-4 flex flex-col items-center justify-center gap-2">
                <img
                  src={existing.face_photo_data_url}
                  alt="Registered Face ID"
                  className="h-32 w-32 rounded-2xl object-cover border-2 border-emerald-500/40"
                />
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-400">
                  <Lock className="h-3.5 w-3.5" /> Face ID Enrolled &amp; Locked
                </span>
              </div>
            )}
          </div>
        </div>
      ) : (
        /* First-Time Onboarding Form */
        <form onSubmit={handleSubmit} className="space-y-5">
          {/* Important Rule Banner */}
          <div className="rounded-2xl border border-orange-500/40 bg-orange-500/10 p-4 flex items-start gap-3">
            <AlertTriangle className="h-5 w-5 text-orange-400 shrink-0 mt-0.5" />
            <div className="text-xs sm:text-sm text-orange-200/95 space-y-1">
              <p className="font-bold text-orange-300">
                Important Attendance Rule — Read Before Submitting
              </p>
              <p>
                You will <strong>only be able to Clock In</strong> when you are physically at your
                submitted work address (within <strong>500 meters</strong>) <strong>AND</strong>{" "}
                your live camera photo matches your registered <strong>Face ID</strong>.
              </p>
            </div>
          </div>

          {/* Step 1: Phone & Work Address */}
          <div className="rounded-2xl border border-border bg-card p-5 space-y-4">
            <h2 className="text-sm font-bold flex items-center gap-2">
              <Phone className="h-4 w-4 text-orange-500" />
              1. Phone Number &amp; Work Address
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-muted-foreground mb-1.5">
                  Phone Number *
                </label>
                <input
                  type="tel"
                  required
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+91 98765 43210"
                  className="w-full h-10 rounded-xl border border-border bg-background px-3.5 text-sm focus:border-orange-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-muted-foreground mb-1.5">
                  Work Location / Full Address *
                </label>
                <input
                  type="text"
                  required
                  value={workAddress}
                  onChange={(e) => setWorkAddress(e.target.value)}
                  placeholder="House/Flat No, Street, Area, City, PIN"
                  className="w-full h-10 rounded-xl border border-border bg-background px-3.5 text-sm focus:border-orange-500 focus:outline-none"
                />
              </div>
            </div>
          </div>

          {/* Step 2: Capture Work GPS */}
          <div className="rounded-2xl border border-border bg-card p-5 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold flex items-center gap-2">
                  <MapPin className="h-4 w-4 text-orange-500" />
                  2. Lock Your Work Location GPS (500m Radius)
                </h2>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Click while sitting at your actual work desk / office so we record your exact GPS
                  coordinates.
                </p>
              </div>
              <button
                type="button"
                onClick={handleCaptureGps}
                disabled={capturingGps}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 px-4 py-2 text-xs font-bold text-white shrink-0 disabled:opacity-60"
              >
                <MapPin className="h-3.5 w-3.5" />
                {capturingGps
                  ? "Reading GPS..."
                  : workLat !== null
                  ? "Recapture Work GPS"
                  : "Capture Current Work Location"}
              </button>
            </div>

            {workLat !== null && workLng !== null && (
              <div className="space-y-3">
                <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-300 flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-semibold">
                    <CheckCircle2 className="h-4 w-4" />
                    GPS Captured: {workLat.toFixed(5)}, {workLng.toFixed(5)}
                    {gpsAccuracy ? ` (±${gpsAccuracy}m)` : ""}
                  </span>
                  <a
                    href={`https://www.google.com/maps?q=${workLat},${workLng}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="underline inline-flex items-center gap-1"
                  >
                    Open in Google Maps <ExternalLink className="h-3 w-3" />
                  </a>
                </div>

                {/* Live Circular 500m Geofence Map Preview (₹0 — Leaflet + OpenStreetMap) */}
                <GeofenceMap
                  workLat={workLat}
                  workLng={workLng}
                  radiusM={500}
                  liveLat={workLat}
                  liveLng={workLng}
                  heightClass="h-56"
                />
                <p className="text-[11px] text-muted-foreground">
                  The green circle shows your exact <strong>500-meter</strong> allowed Clock-In boundary. Daily Clock-In will turn <strong>GREEN</strong> inside this circle and <strong>RED</strong> outside.
                </p>
              </div>
            )}
          </div>

          {/* Step 3: Face ID Photo Capture */}
          <div className="rounded-2xl border border-border bg-card p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold flex items-center gap-2">
                  <Camera className="h-4 w-4 text-orange-500" />
                  3. Register Your Face ID Photo
                </h2>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Look directly into your camera in clear lighting. Your daily clock-in selfie must
                  match this Face ID.
                </p>
              </div>
              {!cameraOn ? (
                <button
                  type="button"
                  onClick={startCamera}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-violet-600 hover:bg-violet-700 px-4 py-2 text-xs font-bold text-white shrink-0"
                >
                  <Camera className="h-3.5 w-3.5" />
                  {faceDescriptor ? "Retake Face ID" : "Open Camera"}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleCaptureFace}
                  disabled={capturingFace}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 px-4 py-2 text-xs font-bold text-white shrink-0 disabled:opacity-60"
                >
                  <Camera className="h-3.5 w-3.5" />
                  {capturingFace ? "Scanning Face..." : "Capture Face ID Photo"}
                </button>
              )}
            </div>

            {cameraOn && (
              <div className="flex flex-col items-center gap-2">
                <video
                  ref={videoRef}
                  autoPlay
                  playsInline
                  muted
                  className="w-full max-w-sm rounded-2xl border-2 border-violet-500/50 bg-black aspect-video object-cover"
                />
                <p className="text-xs text-muted-foreground">
                  Center your face in the frame and click <strong>Capture Face ID Photo</strong>.
                </p>
              </div>
            )}

            {facePhoto && faceDescriptor && !cameraOn && (
              <div className="flex items-center gap-4 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3.5">
                <img
                  src={facePhoto}
                  alt="Captured Face ID"
                  className="h-16 w-16 rounded-xl object-cover border border-emerald-500/50"
                />
                <div className="text-xs text-emerald-300">
                  <p className="font-bold flex items-center gap-1.5">
                    <CheckCircle2 className="h-4 w-4" /> Face ID Signature Ready (128-point vector)
                  </p>
                  <p className="text-emerald-200/80 mt-0.5">
                    Your face was clearly detected and is ready to save.
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* Step 4: Mandatory Verification Documents (Sanity CDN) */}
          <div className="rounded-2xl border border-border bg-card p-5 space-y-4">
            <div>
              <h2 className="text-sm font-bold flex items-center gap-2">
                <FileText className="h-4 w-4 text-orange-500" />
                4. Upload Verification Documents (Required)
              </h2>
              <p className="text-xs text-muted-foreground mt-0.5">
                Upload clear PDF, JPG, or PNG copies (max 5 MB each) of your education &amp; identity documents.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {ONBOARDING_DOC_SLOTS.map((slot) => {
                const uploaded = documents[slot.key]
                const isBusy = uploadingDocKey === slot.key
                return (
                  <label
                    key={slot.key}
                    className={`flex items-center justify-between gap-3 rounded-xl border border-dashed p-3.5 cursor-pointer transition-colors ${
                      uploaded
                        ? "border-emerald-500/50 bg-emerald-500/10"
                        : "border-border bg-background/60 hover:border-orange-500/50"
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-bold text-foreground flex items-center gap-1.5">
                        {uploaded ? (
                          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                        ) : (
                          <Upload className="h-3.5 w-3.5 text-orange-500 shrink-0" />
                        )}
                        <span className="truncate">{slot.label} *</span>
                      </p>
                      <p className="text-[11px] text-muted-foreground truncate mt-0.5">
                        {isBusy
                          ? "Uploading..."
                          : uploaded
                          ? uploaded.name
                          : slot.hint}
                      </p>
                    </div>
                    <input
                      type="file"
                      accept=".pdf,application/pdf,image/jpeg,image/png,image/webp"
                      disabled={isBusy}
                      className="hidden"
                      onChange={(e) => {
                        handleDocumentUpload(slot.key, e.target.files?.[0] || null)
                        e.target.value = ""
                      }}
                    />
                    <span className="rounded-lg border border-border bg-card px-2.5 py-1 text-[11px] font-semibold shrink-0">
                      {isBusy ? "..." : uploaded ? "Replace" : "Upload"}
                    </span>
                  </label>
                )
              })}
            </div>
          </div>

          {/* Step 5: Terms & Conditions (Displays exact Terms & Conditions from the employee's assigned job) */}
          <div className="rounded-2xl border border-border bg-card p-5 space-y-3">
            {jobTerms?.terms_conditions && (
              <div className="rounded-xl border border-orange-500/30 bg-orange-500/5 p-3.5 space-y-2 text-xs">
                <p className="font-bold text-orange-400 uppercase tracking-wider">
                  Role Terms &amp; Conditions — {jobTerms.role_title}
                </p>
                <div className="max-h-64 overflow-y-auto pr-2 rounded-lg border border-orange-500/20 bg-background/60 p-3 [scrollbar-width:thin]">
                  <p className="whitespace-pre-line text-foreground/90 leading-relaxed">
                    {jobTerms.terms_conditions}
                  </p>
                </div>
                {jobTerms.leave_clauses && (
                  <p className="whitespace-pre-line text-muted-foreground pt-1">
                    <strong>Leave Clauses:</strong> {jobTerms.leave_clauses}
                  </p>
                )}
                {jobTerms.notice_period_days != null && jobTerms.notice_period_days > 0 && (
                  <p className="text-amber-400 font-semibold pt-0.5">
                    Mandatory Notice Period: {jobTerms.notice_period_days} Days
                  </p>
                )}
              </div>
            )}
            <label className="flex items-start gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={termsAccepted}
                onChange={(e) => setTermsAccepted(e.target.checked)}
                className="mt-1 h-4 w-4 rounded accent-orange-500"
              />
              <span className="text-xs sm:text-sm text-foreground/90 leading-relaxed">
                I accept the <strong>Zivic Nexus Employee Terms &amp; Conditions</strong>. I
                consent to storing my work address, GPS coordinates, and Face ID signature strictly
                for attendance verification, and I understand that daily Clock-In will only be
                marked when I am within <strong>500 meters</strong> of my registered work location
                and my live photo matches my Face ID.
              </span>
            </label>
          </div>

          <button
            type="submit"
            disabled={
              submitting ||
              !termsAccepted ||
              !faceDescriptor ||
              workLat === null ||
              (!isFounder && ONBOARDING_DOC_SLOTS.some((s) => !documents[s.key]?.url))
            }
            className="w-full h-12 rounded-2xl bg-gradient-to-r from-red-600 to-orange-500 hover:opacity-95 text-sm font-extrabold text-white shadow-lg disabled:opacity-50 transition-opacity cursor-pointer"
          >
            {submitting
              ? "Saving & Locking Profile..."
              : "Accept Terms & Complete Registration →"}
          </button>
        </form>
      )}
    </div>
  )
}
