"use client"

import { useState, useEffect, useRef, useTransition } from "react"
import { useRouter } from "next/navigation"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { StatusBadge } from "@/components/shared/status-badge"
import { EmptyState } from "@/components/shared/empty-state"
import { Clock, LogIn, LogOut, Coffee, AlertCircle, Camera, MapPin, ShieldCheck, CheckCircle2, X } from "lucide-react"
import { toast } from "sonner"
import Link from "next/link"
import { createClient } from "@/lib/supabase/client"
import { toggleWfh, submitEarlyLeave, logRunningLate, checkWfhClockInBlock } from "@/lib/actions/attendance"
import { captureFaceFromCanvas, captureStillFrameCanvas, loadFaceApiModels } from "@/lib/face-id"
import { GeofenceMap } from "@/components/shared/geofence-map"

type AttendanceRecord = {
    id: string
    work_date: string
    clock_in: string | null
    clock_out: string | null
    break_start: string | null
    break_end: string | null
    status: string
    total_hours: number | null
    running_late?: boolean | null
    late_reason?: string | null
}

interface Props {
    records: AttendanceRecord[]
    todayRecord: AttendanceRecord | null
    userId: string
    wfhToday: boolean
    wfhReason: string | null
    wfhType: 'full' | 'half_am' | 'half_pm' | null
    canBypassVerification?: boolean
    missingCerts?: string[]
}

export default function AttendanceClient({
    records,
    todayRecord,
    userId,
    wfhToday,
    wfhReason,
    wfhType: wfhTypeProp,
    canBypassVerification = false,
    missingCerts = [],
}: Props) {
    const [currentTime, setCurrentTime] = useState(new Date())
    const [clockedIn, setClockedIn] = useState(!!todayRecord?.clock_in && !todayRecord?.clock_out)
    const [onBreak, setOnBreak] = useState(!!todayRecord?.break_start && !todayRecord?.break_end)
    const [isPending, startTransition] = useTransition()
    const [isWfh, setIsWfh] = useState(wfhToday)
    const [currentWfhType, setCurrentWfhType] = useState<'full' | 'half_am' | 'half_pm'>(wfhTypeProp ?? 'full')
    const [showWfhModal, setShowWfhModal] = useState(false)
    const [wfhReasonInput, setWfhReasonInput] = useState("")
    const [wfhTypeInput, setWfhTypeInput] = useState<'full' | 'half_am' | 'half_pm'>('full')
    const [showEarlyLeaveModal, setShowEarlyLeaveModal] = useState(false)
    const [earlyLeaveReason, setEarlyLeaveReason] = useState("")
    const [showLateModal, setShowLateModal] = useState(false)
    const [lateReason, setLateReason] = useState("")

    // Face ID + GPS Verified Clock-In Modal State
    const router = useRouter()
    const verifyVideoRef = useRef<HTMLVideoElement | null>(null)
    const verifyStreamRef = useRef<MediaStream | null>(null)
    const [showVerifyModal, setShowVerifyModal] = useState(false)
    const [registeredWorkZone, setRegisteredWorkZone] = useState<{ lat: number; lng: number; radiusM: number } | null>(null)
    const [verifyLoc, setVerifyLoc] = useState<{ lat: number; lng: number; accuracy: number } | null>(null)
    const [verifyLocError, setVerifyLocError] = useState<string | null>(null)
    const [verifyCamError, setVerifyCamError] = useState<string | null>(null)
    const [capturedPhotoUrl, setCapturedPhotoUrl] = useState<string | null>(null)
    const [verifying, setVerifying] = useState(false)
    const [verifyError, setVerifyError] = useState<string | null>(null)
    const [certBlockError, setCertBlockError] = useState<string | null>(null)

    const supabase = createClient()

    const stopVerifyCamera = () => {
        if (verifyStreamRef.current) {
            verifyStreamRef.current.getTracks().forEach(t => t.stop())
            verifyStreamRef.current = null
        }
        if (verifyVideoRef.current) {
            verifyVideoRef.current.srcObject = null
        }
    }

    const startVerifyCamera = async () => {
        setVerifyCamError(null)
        try {
            const stream = await navigator.mediaDevices.getUserMedia({
                video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 } },
                audio: false,
            })
            verifyStreamRef.current = stream
            setTimeout(() => {
                if (verifyVideoRef.current) {
                    verifyVideoRef.current.srcObject = stream
                    verifyVideoRef.current.play().catch(() => {})
                }
            }, 60)
        } catch {
            setVerifyCamError("Camera permission denied. Allow Camera access to verify Face ID.")
        }
    }

    useEffect(() => {
        const interval = setInterval(() => setCurrentTime(new Date()), 1000)
        return () => {
            clearInterval(interval)
            stopVerifyCamera()
        }
    }, [])

    const today = new Date().toISOString().split("T")[0]
    const clockInTime = todayRecord?.clock_in
        ? new Date(todayRecord.clock_in).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })
        : null

    const closeVerifyModal = () => {
        stopVerifyCamera()
        setCapturedPhotoUrl(null)
        setShowVerifyModal(false)
        setVerifyError(null)
    }

    const handleClockIn = () => {
        startTransition(async () => {
            const block = await checkWfhClockInBlock(userId, today)
            if (block) { toast.error(block); return }

            // Mandatory certificate upload check for all non-Founder users
            if (missingCerts.length > 0) {
                const msg = `You must upload all required certificates (${missingCerts.join(", ")}) before clocking in.`
                setCertBlockError(msg)
                toast.error("Required certificates missing — upload them on Onboarding first.")
                return
            }

            // Privileged tiers (Founder, Portal Admin, Director, HR Admin) clock in directly without photo or GPS
            if (canBypassVerification) {
                try {
                    const res = await fetch("/api/attendance/verify-clock-in", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ direct: true }),
                    })
                    const json = await res.json().catch(() => ({}))
                    if (!res.ok) {
                        if (json.needsCertificates || json.needsOnboarding) {
                            setCertBlockError(json.error || "Please upload your required certificates first.")
                        }
                        toast.error(json.error || "Clock-in failed")
                        if (json.needsTeamTaskReview) {
                            router.push("/tasks")
                        }
                        return
                    }
                    setCertBlockError(null)
                    setClockedIn(true)
                    toast.success("Clocked in successfully!")
                    router.refresh()
                } catch {
                    toast.error("Network error while clocking in.")
                }
                return
            }

            setCertBlockError(null)
            setVerifyError(null)
            setVerifyLoc(null)
            setVerifyLocError(null)
            setVerifyCamError(null)
            setCapturedPhotoUrl(null)
            setShowVerifyModal(true)

            // 1. Pre-warm Face ID AI models & fetch registered work zone for circular map preview
            loadFaceApiModels().catch(() => {})
            fetch("/api/onboarding", { cache: "no-store" })
                .then(r => (r.ok ? r.json() : null))
                .then(d => {
                    if (d?.profile?.work_lat != null && d?.profile?.work_lng != null) {
                        setRegisteredWorkZone({
                            lat: Number(d.profile.work_lat),
                            lng: Number(d.profile.work_lng),
                            radiusM: Number(d.profile.allowed_radius_m) || 500,
                        })
                    }
                })
                .catch(() => {})

            // 2. Capture live GPS
            if (!navigator.geolocation) {
                setVerifyLocError("GPS Location is not supported on this browser.")
            } else {
                navigator.geolocation.getCurrentPosition(
                    p => setVerifyLoc({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: Math.round(p.coords.accuracy) }),
                    err => setVerifyLocError(err.code === 1 ? "Location permission denied. Allow Location to clock in." : "Could not read GPS location."),
                    { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 }
                )
            }

            // 3. Start front-facing webcam
            await startVerifyCamera()
        })
    }

    const handleRetakePhoto = async () => {
        setCapturedPhotoUrl(null)
        setVerifyError(null)
        await startVerifyCamera()
    }

    const handleVerifyAndClockIn = async () => {
        if (!verifyLoc) {
            setVerifyError("Waiting for live GPS location. Please allow Location access.")
            return
        }
        if (!verifyVideoRef.current) {
            setVerifyError("Camera is not ready yet.")
            return
        }

        // Capture still frame immediately, display it, and stop the live camera right away.
        // No clock-in photo is ever uploaded or saved.
        const stillFrame = captureStillFrameCanvas(verifyVideoRef.current)
        if (!stillFrame) {
            setVerifyError("Camera is still initializing. Please wait a second and try again.")
            return
        }

        setCapturedPhotoUrl(stillFrame.previewUrl)
        stopVerifyCamera()
        setVerifying(true)
        setVerifyError(null)
        try {
            const faceRes = await captureFaceFromCanvas(stillFrame.canvas)
            if (!faceRes.ok) {
                setVerifyError(faceRes.error)
                return
            }

            const res = await fetch("/api/attendance/verify-clock-in", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    lat: verifyLoc.lat,
                    lng: verifyLoc.lng,
                    face_descriptor: faceRes.descriptor,
                }),
            })
            const data = await res.json()
            if (!res.ok) {
                if (data.needsOnboarding) {
                    closeVerifyModal()
                    toast.error(data.error)
                    router.push("/onboarding")
                    return
                }
                if (data.needsTeamTaskReview) {
                    closeVerifyModal()
                    toast.error(data.error)
                    router.push("/tasks")
                    return
                }
                setVerifyError(data.error || "Verification failed.")
                toast.error(data.error || "Verification failed.")
                return
            }

            closeVerifyModal()
            setClockedIn(true)
            toast.success(`Clocked in! Face ID & Work Location verified (${data.distanceM}m away) ✓`)
            router.refresh()
        } catch (err: any) {
            setVerifyError(err?.message || "Could not verify Face ID. Please try again.")
        } finally {
            setVerifying(false)
        }
    }

    const handleClockOut = () => {
        startTransition(async () => {
            try {
                const res = await fetch("/api/attendance/clock-out", {
                    method: "POST",
                })
                const data = await res.json().catch(() => ({}))
                if (!res.ok) {
                    toast.error(data.error || "Could not clock out.")
                    if (data.needsTomorrowTasks) {
                        router.push("/tasks")
                    }
                    return
                }
                setClockedIn(false)
                toast.success("Clocked out!")
                router.refresh()
            } catch {
                toast.error("Network error while clocking out.")
            }
        })
    }

    const handleBreak = () => {
        startTransition(async () => {
            try {
                const res = await fetch("/api/attendance/break", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                        action: onBreak ? "end" : "start",
                        work_date: todayRecord?.work_date || today,
                    }),
                })
                const json = await res.json().catch(() => ({}))
                if (!res.ok) { toast.error(json.error || "Could not update break"); return }
                setOnBreak(!onBreak)
                toast.success(onBreak ? "Break ended" : "Break started")
                router.refresh()
            } catch {
                toast.error("Network error while updating break")
            }
        })
    }

    const currentHour = currentTime.getHours()
    const wfhBlocksClockIn = isWfh && (
        currentWfhType === 'full' ||
        (currentWfhType === 'half_am' && currentHour < 12) ||
        (currentWfhType === 'half_pm' && currentHour >= 12)
    )

    const fmt = (iso: string | null) =>
        iso ? new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }) : "--:--"

    // Live time in office today (deducts breaks)
    const liveMinutes = (() => {
        if (!todayRecord?.clock_in || todayRecord?.clock_out) return null
        let ms = currentTime.getTime() - new Date(todayRecord.clock_in).getTime()
        if (todayRecord.break_start && todayRecord.break_end) {
            ms -= new Date(todayRecord.break_end).getTime() - new Date(todayRecord.break_start).getTime()
        } else if (todayRecord.break_start && onBreak) {
            ms -= currentTime.getTime() - new Date(todayRecord.break_start).getTime()
        }
        return Math.max(0, Math.floor(ms / 60000))
    })()
    const fmtDuration = (mins: number) => {
        const h = Math.floor(mins / 60)
        const m = mins % 60
        return h === 0 ? `${m}m` : `${h}h ${m}m`
    }

    const wfhTypeLabel = (t: 'full' | 'half_am' | 'half_pm') => {
        if (t === 'half_am') return 'Morning Only'
        if (t === 'half_pm') return 'Afternoon Only'
        return 'Full Day'
    }

    const handleWfhSubmit = () => {
        startTransition(async () => {
            const result = await toggleWfh(userId, today, true, wfhReasonInput.trim() || undefined, wfhTypeInput)
            if (result.error) { toast.error(result.error); return }
            setIsWfh(true)
            setCurrentWfhType(wfhTypeInput)
            setShowWfhModal(false)
            setWfhReasonInput("")
            setWfhTypeInput('full')
            const label = wfhTypeLabel(wfhTypeInput)
            toast.success(`WFH logged — ${label}`)
        })
    }

    const handleCancelWfh = () => {
        startTransition(async () => {
            const result = await toggleWfh(userId, today, false)
            if (result.error) { toast.error(result.error); return }
            setIsWfh(false)
            toast.success("WFH cancelled for today")
        })
    }

    const handleRunningLateSubmit = () => {
        startTransition(async () => {
            const result = await logRunningLate(userId, lateReason.trim() || undefined)
            if (result.error) { toast.error(result.error); return }
            setShowLateModal(false)
            setLateReason("")
            toast.success("Running late logged — see you when you get here!")
        })
    }

    const handleEarlyLeaveSubmit = () => {
        if (!earlyLeaveReason.trim()) {
            toast.error("Please provide a reason")
            return
        }
        startTransition(async () => {
            const result = await submitEarlyLeave(
                userId, today, earlyLeaveReason.trim(),
                todayRecord?.clock_in ?? null,
                todayRecord?.break_start ?? null,
                todayRecord?.break_end ?? null
            )
            if (result.error) { toast.error(result.error); return }
            setClockedIn(false)
            setShowEarlyLeaveModal(false)
            setEarlyLeaveReason("")
            toast.success("Clocked out (Early Leave logged)")
        })
    }

    return (
        <div className="space-y-6 p-4 md:p-6">
            <div>
                <h1 className="text-2xl font-bold text-foreground">Attendance</h1>
                <p className="text-sm text-muted-foreground">Track your daily clock-in, breaks, and clock-out</p>
            </div>

            <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
                {/* Clock Action Panel */}
                <Card className="rounded-2xl border-border shadow-sm lg:col-span-1">
                    <CardContent className="flex flex-col items-center gap-6 p-8">
                        <div className="text-center space-y-1">
                            <p className="text-4xl font-bold font-mono text-foreground tabular-nums">
                                {currentTime.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
                            </p>
                            <p className="text-sm text-muted-foreground">
                                {currentTime.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" })}
                            </p>
                        </div>

                        <div className="flex items-center gap-2">
                            <div className={`h-3 w-3 rounded-full ${clockedIn ? (onBreak ? "bg-yellow-500" : "bg-green-500") : "bg-muted-foreground"}`} />
                            <span className="text-sm font-medium text-foreground">
                                {clockedIn ? (onBreak ? "On Break" : "Clocked In") : "Not Clocked In"}
                            </span>
                        </div>

                        {!clockedIn && !todayRecord?.clock_out && (missingCerts.length > 0 || certBlockError) && (
                            <div className="w-full rounded-xl border border-rose-500/40 bg-rose-500/10 p-3.5 space-y-2.5">
                                <div className="flex items-start gap-2 text-xs text-rose-400">
                                    <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                                    <div className="space-y-1">
                                        <p className="font-semibold text-rose-300">
                                            Certificates Required Before Clock-In
                                        </p>
                                        <p>
                                            {certBlockError ||
                                                `Please upload your required certificates (${missingCerts.join(", ")}) before you can mark attendance.`}
                                        </p>
                                    </div>
                                </div>
                                <Button
                                    type="button"
                                    size="sm"
                                    className="w-full rounded-xl bg-rose-600 hover:bg-rose-500 text-white"
                                    onClick={() => router.push("/onboarding")}
                                >
                                    Go to Onboarding &amp; Upload Certificates →
                                </Button>
                            </div>
                        )}

                        <div className="grid w-full grid-cols-2 gap-3">
                            {!clockedIn && !todayRecord?.clock_out ? (
                                <>
                                    {wfhBlocksClockIn ? (
                                        <div className="col-span-2 rounded-2xl border border-indigo-200 bg-indigo-50 dark:bg-indigo-950/20 dark:border-indigo-900 px-4 py-4 text-center space-y-1">
                                            <p className="text-sm font-semibold text-indigo-700 dark:text-indigo-300">Working from home today</p>
                                            <p className="text-xs text-indigo-500 dark:text-indigo-400">Attendance has been recorded — no clock-in needed</p>
                                        </div>
                                    ) : (
                                        <Button className="col-span-1 h-14 rounded-2xl text-base gap-2" onClick={handleClockIn} disabled={isPending}>
                                            <LogIn className="h-5 w-5" />Clock In
                                        </Button>
                                    )}
                                    <Button variant={isWfh ? "default" : "outline"} className={`${wfhBlocksClockIn ? "col-span-2" : "col-span-1"} h-14 rounded-2xl text-sm gap-2 ${isWfh ? "bg-indigo-600 hover:bg-indigo-700 text-white" : ""}`} onClick={isWfh ? handleCancelWfh : () => setShowWfhModal(true)} disabled={isPending}>
                                        {isWfh ? `WFH · ${wfhTypeLabel(currentWfhType)} (tap to cancel)` : "Log WFH Day"}
                                    </Button>
                                    {!wfhBlocksClockIn && (todayRecord?.running_late ? (
                                        <div className="col-span-2 flex items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5">
                                            <Clock className="h-4 w-4 text-amber-500 shrink-0" />
                                            <span className="text-sm font-medium text-amber-600">Running Late Logged</span>
                                        </div>
                                    ) : (
                                        <Button variant="outline" className="col-span-2 h-11 rounded-2xl text-sm gap-2 border-amber-500/30 text-amber-600 hover:bg-amber-500/5 hover:border-amber-500/50" onClick={() => setShowLateModal(true)} disabled={isPending}>
                                            <Clock className="h-4 w-4" /> I&apos;m Running Late
                                        </Button>
                                    ))}
                                </>
                            ) : !clockedIn && todayRecord?.clock_out ? (
                                <>
                                    <div className="col-span-2 h-10 rounded-2xl border border-border bg-muted/30 flex items-center justify-center font-medium text-muted-foreground text-sm">
                                        Shift Completed Today
                                    </div>
                                    <Button
                                        variant={isWfh ? "default" : "outline"}
                                        className={`col-span-2 h-11 rounded-2xl text-sm gap-2 ${isWfh ? "bg-indigo-600 hover:bg-indigo-700 text-white" : ""}`}
                                        onClick={isWfh ? handleCancelWfh : () => { setWfhTypeInput('half_pm'); setShowWfhModal(true) }}
                                        disabled={isPending}
                                    >
                                        {isWfh ? `WFH · ${wfhTypeLabel(currentWfhType)} (tap to remove)` : "Log WFH for this afternoon"}
                                    </Button>
                                </>
                            ) : (
                                <>
                                    <Button
                                        variant={onBreak ? "default" : "outline"}
                                        className="h-14 rounded-2xl text-sm gap-2"
                                        onClick={handleBreak} disabled={isPending}
                                    >
                                        <Coffee className="h-4 w-4" />
                                        {onBreak ? "End Break" : "Start Break"}
                                    </Button>
                                    <Button
                                        variant="outline"
                                        className="col-span-1 h-14 rounded-2xl text-sm gap-2"
                                        onClick={() => setShowEarlyLeaveModal(true)} disabled={isPending}
                                    >
                                        <AlertCircle className="h-4 w-4 text-orange-500" /> Early Leave
                                    </Button>
                                    <Button
                                        variant="outline"
                                        className="col-span-2 h-14 rounded-2xl text-sm gap-2 border-destructive/30 text-destructive hover:bg-destructive/5"
                                        onClick={handleClockOut} disabled={isPending}
                                    >
                                        <LogOut className="h-4 w-4" />Clock Out
                                    </Button>
                                </>
                            )}
                        </div>

                        {/* WFH Modal */}
                        {showWfhModal && (
                            <div className="fixed inset-0 z-[60] flex items-center justify-center bg-background/80 backdrop-blur-sm">
                                <div className="w-full max-w-md rounded-3xl border border-border bg-card p-6 shadow-2xl animate-in zoom-in-95 duration-200">
                                    <h3 className="text-xl font-bold mb-2">Log Work From Home</h3>
                                    <p className="text-sm text-muted-foreground mb-4">Choose how much of today you&apos;re working from home.</p>
                                    <div className="grid grid-cols-3 gap-2 mb-4">
                                        {([['full', 'Full Day'], ['half_am', 'Morning Only'], ['half_pm', 'Afternoon Only']] as const).map(([val, label]) => (
                                            <button
                                                key={val}
                                                type="button"
                                                onClick={() => setWfhTypeInput(val)}
                                                className={`rounded-xl border px-3 py-2.5 text-sm font-medium transition-colors ${wfhTypeInput === val ? 'border-indigo-500 bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300' : 'border-border bg-muted/30 text-muted-foreground hover:border-indigo-300'}`}
                                            >
                                                {label}
                                            </button>
                                        ))}
                                    </div>
                                    <textarea
                                        className="w-full h-20 p-3 rounded-xl border border-border bg-muted/30 mb-4 focus:ring-2 focus:ring-primary outline-none resize-none"
                                        placeholder="e.g. Waiting for a delivery, unwell but able to work... (optional)"
                                        value={wfhReasonInput}
                                        onChange={(e) => setWfhReasonInput(e.target.value)}
                                    />
                                    <div className="flex gap-3 justify-end">
                                        <Button variant="outline" onClick={() => { setShowWfhModal(false); setWfhReasonInput(""); setWfhTypeInput('full') }} disabled={isPending}>Cancel</Button>
                                        <Button className="bg-indigo-600 hover:bg-indigo-700 text-white" onClick={handleWfhSubmit} disabled={isPending}>Confirm WFH</Button>
                                    </div>
                                </div>
                            </div>
                        )}

                        {/* Running Late Modal */}
                        {showLateModal && (
                            <div className="fixed inset-0 z-[60] flex items-center justify-center bg-background/80 backdrop-blur-sm">
                                <div className="w-full max-w-md rounded-3xl border border-border bg-card p-6 shadow-2xl animate-in zoom-in-95 duration-200">
                                    <h3 className="text-xl font-bold mb-2">Log Running Late</h3>
                                    <p className="text-sm text-muted-foreground mb-4">Your manager will be notified. Optionally let them know why.</p>
                                    <textarea
                                        className="w-full h-24 p-3 rounded-xl border border-border bg-muted/30 mb-4 focus:ring-2 focus:ring-amber-500 outline-none resize-none"
                                        placeholder="e.g. Delayed train, heavy traffic... (optional)"
                                        value={lateReason}
                                        onChange={(e) => setLateReason(e.target.value)}
                                    />
                                    <div className="flex gap-3 justify-end">
                                        <Button variant="outline" onClick={() => { setShowLateModal(false); setLateReason("") }} disabled={isPending}>Cancel</Button>
                                        <Button className="bg-amber-500 hover:bg-amber-600 text-white" onClick={handleRunningLateSubmit} disabled={isPending}>Confirm</Button>
                                    </div>
                                </div>
                            </div>
                        )}

                        {/* Early Leave Modal */}
                        {showEarlyLeaveModal && (
                            <div className="fixed inset-0 z-[60] flex items-center justify-center bg-background/80 backdrop-blur-sm">
                                <div className="w-full max-w-md rounded-3xl border border-border bg-card p-6 shadow-2xl animate-in zoom-in-95 duration-200">
                                    <h3 className="text-xl font-bold mb-2">Log Early Departure</h3>
                                    <p className="text-sm text-muted-foreground mb-4">Please provide a reason for clocking out before your shift normally ends.</p>
                                    <textarea
                                        className="w-full h-24 p-3 rounded-xl border border-border bg-muted/30 mb-4 focus:ring-2 focus:ring-primary outline-none resize-none"
                                        placeholder="Reason for early departure..."
                                        value={earlyLeaveReason}
                                        onChange={(e) => setEarlyLeaveReason(e.target.value)}
                                    />
                                    <div className="flex gap-3 justify-end">
                                        <Button variant="outline" onClick={() => setShowEarlyLeaveModal(false)} disabled={isPending}>Cancel</Button>
                                        <Button variant="destructive" onClick={handleEarlyLeaveSubmit} disabled={isPending}>Submit & Clock Out</Button>
                                    </div>
                                </div>
                            </div>
                        )}

                        {isWfh && (
                            <div className="w-full rounded-xl border border-indigo-200 bg-indigo-50 dark:bg-indigo-950/20 dark:border-indigo-900 p-3 space-y-1">
                                <div className="flex items-center justify-between">
                                    <p className="text-xs font-medium text-indigo-600 dark:text-indigo-400">WFH · {wfhTypeLabel(currentWfhType)}</p>
                                </div>
                                {wfhReason && <p className="text-sm text-foreground">{wfhReason}</p>}
                            </div>
                        )}

                        {todayRecord && (
                            <div className="w-full rounded-xl border border-border bg-muted/30 p-3 space-y-2">
                                <p className="text-xs font-medium text-muted-foreground">Today&apos;s Timeline</p>
                                <div className="space-y-2">
                                    {todayRecord.running_late && (
                                        <div className="flex items-center gap-2 text-sm">
                                            <Clock className="h-3.5 w-3.5 text-amber-500" />
                                            <span className="text-amber-600 font-medium">Running Late</span>
                                            {todayRecord.late_reason && <span className="ml-auto text-muted-foreground text-xs truncate max-w-[120px]">{todayRecord.late_reason}</span>}
                                        </div>
                                    )}
                                    {todayRecord.clock_in && (
                                        <div className="flex items-center gap-2 text-sm">
                                            <LogIn className="h-3.5 w-3.5 text-green-600" />
                                            <span>Clock In</span>
                                            <span className="ml-auto text-muted-foreground">{fmt(todayRecord.clock_in)}</span>
                                        </div>
                                    )}
                                    {todayRecord.break_start && (
                                        <div className="flex items-center gap-2 text-sm">
                                            <Coffee className="h-3.5 w-3.5 text-yellow-600" />
                                            <span>Break</span>
                                            <span className="ml-auto text-muted-foreground">
                                                {fmt(todayRecord.break_start)}{todayRecord.break_end ? ` – ${fmt(todayRecord.break_end)}` : " (active)"}
                                            </span>
                                        </div>
                                    )}
                                    {todayRecord.clock_out && (
                                        <div className="flex items-center gap-2 text-sm">
                                            <LogOut className="h-3.5 w-3.5 text-muted-foreground" />
                                            <span>Clock Out</span>
                                            <span className="ml-auto text-muted-foreground">{fmt(todayRecord.clock_out)}</span>
                                        </div>
                                    )}
                                </div>
                            </div>
                        )}
                    </CardContent>
                </Card>

                {/* Weekly Summary */}
                <div className="space-y-6 lg:col-span-2">
                    <Card className="rounded-2xl border-border shadow-sm">
                        <CardHeader className="pb-3">
                            <CardTitle className="text-base font-semibold">Current Status</CardTitle>
                        </CardHeader>
                        <CardContent>
                            <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                                {[
                                    { label: "Clock In", value: fmt(todayRecord?.clock_in ?? null) },
                                    { label: "Break", value: todayRecord?.break_start ? (onBreak ? "Active" : fmt(todayRecord.break_start)) : "—" },
                                    { label: "Clock Out", value: fmt(todayRecord?.clock_out ?? null) },
                                    { label: "Time In Office", value: todayRecord?.total_hours ? `${todayRecord.total_hours}h` : liveMinutes !== null ? fmtDuration(liveMinutes) : "—" },
                                ].map(({ label, value }) => (
                                    <div key={label} className={`rounded-xl border p-3 text-center ${label === "Time In Office" && liveMinutes !== null ? "border-emerald-200 bg-emerald-50 dark:bg-emerald-950/20 dark:border-emerald-900" : "border-border bg-muted/30"}`}>
                                        <p className="text-xs text-muted-foreground">{label}</p>
                                        <p className={`text-lg font-bold ${label === "Time In Office" && liveMinutes !== null ? "text-emerald-600 dark:text-emerald-400" : "text-foreground"}`}>{value}</p>
                                    </div>
                                ))}
                            </div>
                        </CardContent>
                    </Card>

                    <Card className="rounded-2xl border-border shadow-sm">
                        <CardHeader className="flex flex-row items-center justify-between pb-3">
                            <CardTitle className="text-base font-semibold">This Week</CardTitle>
                            <Button variant="ghost" size="sm" className="text-xs text-brand-taupe" asChild>
                                <Link href="/corrections">Request Correction</Link>
                            </Button>
                        </CardHeader>
                        <CardContent>
                            {records.length === 0 ? (
                                <EmptyState
                                    icon={<Clock className="h-7 w-7 text-muted-foreground" />}
                                    title="No attendance records"
                                    description="Clock in to start tracking your attendance."
                                />
                            ) : (
                                <div className="space-y-2">
                                    {records.map((day) => (
                                        <div key={day.id} className="flex items-center justify-between rounded-xl border border-border bg-muted/20 px-4 py-3">
                                            <div className="flex items-center gap-3">
                                                <div className="w-8 text-center">
                                                    <p className="text-xs font-medium text-muted-foreground">
                                                        {new Date(day.work_date).toLocaleDateString("en-GB", { weekday: "short" })}
                                                    </p>
                                                </div>
                                                <p className="text-sm text-foreground">
                                                    {day.clock_in ? `${fmt(day.clock_in)} – ${fmt(day.clock_out)}` : "—"}
                                                </p>
                                            </div>
                                            <div className="flex items-center gap-3">
                                                {day.total_hours && <span className="text-sm font-medium">{day.total_hours}h</span>}
                                                <StatusBadge status={day.status} />
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </CardContent>
                    </Card>
                </div>
            </div>

            {/* Face ID + Work Location Verification Modal */}
            {showVerifyModal && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm overflow-y-auto">
                    <div className="w-full max-w-lg rounded-2xl border border-border bg-card p-5 shadow-2xl space-y-4 my-auto">
                        <div className="flex items-center justify-between">
                            <div className="flex items-center gap-2">
                                <ShieldCheck className="h-5 w-5 text-orange-500" />
                                <h3 className="font-bold text-base">Verify Location &amp; Face ID</h3>
                            </div>
                            <button
                                type="button"
                                onClick={closeVerifyModal}
                                className="rounded-lg p-1 text-muted-foreground hover:bg-muted"
                            >
                                <X className="h-4 w-4" />
                            </button>
                        </div>

                        <p className="text-xs text-muted-foreground">
                            Attendance is marked only when your live GPS matches your registered work address (within 500m) and your live photo matches your Face ID.
                        </p>

                        {/* Live Circular Geofence Map with Green / Red Light */}
                        {registeredWorkZone ? (
                            <GeofenceMap
                                workLat={registeredWorkZone.lat}
                                workLng={registeredWorkZone.lng}
                                radiusM={registeredWorkZone.radiusM}
                                liveLat={verifyLoc?.lat ?? null}
                                liveLng={verifyLoc?.lng ?? null}
                                heightClass="h-44"
                            />
                        ) : (
                            <div className={`rounded-xl border px-3.5 py-2.5 text-xs flex items-center gap-2 ${
                                verifyLoc
                                    ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-400"
                                    : verifyLocError
                                    ? "border-red-500/35 bg-red-500/10 text-red-400"
                                    : "border-border bg-muted/40 text-muted-foreground"
                            }`}>
                                {verifyLoc ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <MapPin className="h-4 w-4 shrink-0" />}
                                <span>
                                    {verifyLoc
                                        ? `GPS Ready (${verifyLoc.lat.toFixed(4)}, ${verifyLoc.lng.toFixed(4)} ±${verifyLoc.accuracy}m)`
                                        : verifyLocError || "Reading your live GPS location..."}
                                </span>
                            </div>
                        )}

                        {/* Live Camera Feed OR Captured Still Snapshot */}
                        {verifyCamError ? (
                            <div className="rounded-xl border border-red-500/35 bg-red-500/10 p-4 text-xs text-red-400">
                                {verifyCamError}
                            </div>
                        ) : capturedPhotoUrl ? (
                            <div className="relative overflow-hidden rounded-2xl border-2 border-emerald-500/50 bg-black aspect-video">
                                <img
                                    src={capturedPhotoUrl}
                                    alt="Captured verification snapshot"
                                    className="h-full w-full object-cover"
                                />
                                <span className="absolute top-2.5 left-2.5 rounded-full bg-black/75 border border-emerald-500/40 px-2.5 py-0.5 text-[10px] font-bold text-emerald-300">
                                    Captured Still Photo · Camera Stopped
                                </span>
                            </div>
                        ) : (
                            <div className="relative overflow-hidden rounded-2xl border-2 border-orange-500/40 bg-black aspect-video">
                                <video
                                    ref={verifyVideoRef}
                                    autoPlay
                                    playsInline
                                    muted
                                    className="h-full w-full object-cover"
                                />
                            </div>
                        )}

                        {verifyError && (
                            <div className="rounded-xl border border-red-500/40 bg-red-500/10 p-3 text-xs text-red-400 flex items-start gap-2">
                                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                                <span>{verifyError}</span>
                            </div>
                        )}

                        <div className="flex items-center justify-end gap-2 pt-1">
                            <Button type="button" variant="outline" onClick={closeVerifyModal} disabled={verifying}>
                                Cancel
                            </Button>
                            {capturedPhotoUrl ? (
                                <Button
                                    type="button"
                                    onClick={handleRetakePhoto}
                                    disabled={verifying}
                                    className="bg-gradient-to-r from-red-600 to-orange-500 text-white hover:opacity-95 gap-1.5"
                                >
                                    <Camera className="h-4 w-4" />
                                    {verifying ? "Verifying Face & GPS..." : "Retake Photo"}
                                </Button>
                            ) : (
                                <Button
                                    type="button"
                                    onClick={handleVerifyAndClockIn}
                                    disabled={verifying || !verifyLoc || Boolean(verifyCamError)}
                                    className="bg-gradient-to-r from-red-600 to-orange-500 text-white hover:opacity-95 gap-1.5"
                                >
                                    <Camera className="h-4 w-4" />
                                    {verifying ? "Verifying Face & GPS..." : "Verify Face & Clock In"}
                                </Button>
                            )}
                        </div>
                    </div>
                </div>
            )}
        </div>
    )
}
