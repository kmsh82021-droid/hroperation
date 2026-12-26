"use client"

import { useEffect, useState } from "react"
import { useParams } from "next/navigation"
import { CheckCircle2, XCircle, ShieldCheck, Clock, Calendar, FileText, AlertCircle, Download, Mail, Video, ExternalLink } from "lucide-react"

interface OfferData {
  id: string
  token?: string
  offer_ref?: string | null
  expires_at?: string | null
  created_at?: string | null
  candidate_name: string
  candidate_email: string
  candidate_phone?: string | null
  role_title: string
  track: string
  department: string
  location: string
  duration: string
  compensation_label: string
  monthly_salary: number
  daily_target_hours: number
  working_days_per_month: number
  work_timings: string
  notice_period_days: number
  casual_leaves: number
  holiday_leaves: number
  medical_leaves: number
  leave_clauses: string
  terms_conditions: string
  joined_date: string
  last_working_date?: string | null
  onboarding_date?: string | null
  onboarding_time?: string | null
  onboarding_meet_link?: string | null
  candidate_dob?: string | null
  employee_id?: string | null
  status: "sent" | "accepted" | "declined"
  signed_name: string | null
  accepted_at: string | null
}

export default function PublicOfferAcceptancePage() {
  const params = useParams<{ token: string }>()
  const token = params?.token || ""

  const [offer, setOffer] = useState<OfferData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [signedName, setSignedName] = useState("")
  const [candidateDob, setCandidateDob] = useState("")
  const [agreed, setAgreed] = useState(false)
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    if (!token) return
    ;(async () => {
      setLoading(true)
      try {
        const res = await fetch(`/api/offers/${encodeURIComponent(token)}`, { cache: "no-store" })
        const data = await res.json()
        if (!res.ok || !data.offer) {
          setError(data.error || "Offer link is invalid or expired.")
        } else {
          setOffer(data.offer)
          setSignedName(data.offer.candidate_name || "")
        }
      } catch {
        setError("Could not load offer details.")
      } finally {
        setLoading(false)
      }
    })()
  }, [token])

  async function handleDecision(decision: "accepted" | "declined") {
    if (!signedName.trim()) {
      setError("Please type your full name as your digital signature.")
      return
    }
    if (decision === "accepted" && !candidateDob.trim()) {
      setError("Please enter your Date of Birth (required to generate your official Employee ID).")
      return
    }
    if (decision === "accepted" && !agreed) {
      setError("Please check the box confirming you accept the Terms & Conditions.")
      return
    }
    setSubmitting(true)
    setError(null)
    try {
      const res = await fetch(`/api/offers/${encodeURIComponent(token)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          decision,
          signed_name: signedName.trim(),
          ...(decision === "accepted" && candidateDob.trim()
            ? { candidate_dob: candidateDob.trim() }
            : {}),
        }),
      })
      const data = await res.json()
      if (!res.ok) {
        setError(data.error || "Could not record your response.")
        return
      }
      setOffer(data.offer)
    } finally {
      setSubmitting(false)
    }
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-zinc-950 text-zinc-100 flex items-center justify-center p-6">
        <p className="text-sm text-zinc-400">Loading your Zivic Nexus offer letter...</p>
      </div>
    )
  }

  if (!offer) {
    return (
      <div className="min-h-screen bg-zinc-950 text-zinc-100 flex items-center justify-center p-6">
        <div className="max-w-md w-full rounded-2xl border border-red-500/30 bg-zinc-900 p-6 text-center space-y-2">
          <AlertCircle className="h-8 w-8 text-red-400 mx-auto" />
          <h1 className="text-lg font-bold">Offer Not Found</h1>
          <p className="text-sm text-zinc-400">{error || "This offer link is invalid."}</p>
        </div>
      </div>
    )
  }

  const totalLeaves =
    Number(offer.casual_leaves || 0) +
    Number(offer.holiday_leaves || 0) +
    Number(offer.medical_leaves || 0)

  const createdMs = offer.created_at ? new Date(offer.created_at).getTime() : null
  const expiryMs = offer.expires_at
    ? new Date(offer.expires_at).getTime()
    : createdMs != null && !Number.isNaN(createdMs)
    ? createdMs + 10 * 24 * 60 * 60 * 1000
    : null
  const validDays =
    createdMs != null &&
    expiryMs != null &&
    !Number.isNaN(createdMs) &&
    !Number.isNaN(expiryMs) &&
    expiryMs > createdMs
      ? Math.max(1, Math.round((expiryMs - createdMs) / (24 * 60 * 60 * 1000)))
      : 10
  const isExpired =
    offer.status === "sent" && expiryMs != null && !Number.isNaN(expiryMs) && Date.now() > expiryMs
  const expiryLabel =
    expiryMs != null && !Number.isNaN(expiryMs)
      ? new Date(expiryMs).toLocaleDateString("en-IN", {
          day: "numeric",
          month: "short",
          year: "numeric",
        })
      : null
  const pdfInlineUrl = `/api/offers/${encodeURIComponent(token)}/pdf`
  const pdfDownloadUrl = `/api/offers/${encodeURIComponent(token)}/pdf?download=1`
  const safeMeetLink = (() => {
    const raw = (offer.onboarding_meet_link || "").trim()
    if (!raw) return null
    try {
      const parsed = new URL(raw)
      return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.toString() : null
    } catch {
      return null
    }
  })()
  const mandatoryDeclaration =
    "I accept this offer in my full consciousness and agree to all terms, conditions, and company compliances."
  const applicationPhone =
    (offer.candidate_phone || "").trim() || "[Phone number used in application]"
  const mandatoryMailto = `mailto:contact@zivicnexus.com?subject=${encodeURIComponent(
    `Offer Acceptance — ${offer.role_title}${offer.offer_ref ? ` (${offer.offer_ref})` : ""}`
  )}&body=${encodeURIComponent(
    `Dear Zivic Nexus Team,\n\n${mandatoryDeclaration}\n\nFull Name: ${offer.candidate_name}\nApplication Email: ${offer.candidate_email}\nApplication Phone: ${applicationPhone}\nRole: ${offer.role_title}\nTrack: ${offer.track}${
      offer.offer_ref ? `\nOffer Reference: ${offer.offer_ref}` : ""
    }\nJoining Date: ${offer.joined_date}${
      offer.last_working_date ? `\nLast Date of Work: ${offer.last_working_date}` : ""
    }\n\nRegards,\n${offer.candidate_name}`
  )}`

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100 py-10 px-4">
      <div className="max-w-2xl mx-auto rounded-3xl border border-orange-500/25 bg-zinc-900 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="bg-gradient-to-r from-red-600 via-orange-600 to-orange-500 px-6 py-6 text-white">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-bold uppercase tracking-widest text-white/85">
              Zivic Nexus — Official Offer Cum Appointment Letter
            </p>
            {offer.offer_ref && (
              <span className="rounded-full bg-black/25 px-2.5 py-0.5 text-[11px] font-mono font-semibold text-white">
                {offer.offer_ref}
              </span>
            )}
          </div>
          <h1 className="text-2xl font-extrabold mt-1">{offer.role_title}</h1>
          <p className="text-sm text-white/90 mt-1">
            Prepared for <strong>{offer.candidate_name}</strong> ({offer.candidate_email})
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-2.5">
            <a
              href={pdfDownloadUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-xl bg-white text-zinc-950 hover:bg-zinc-100 px-3.5 py-2 text-xs font-extrabold shadow-sm"
            >
              <Download className="h-3.5 w-3.5" />
              {offer.status === "accepted"
                ? "Download Countersigned Offer PDF"
                : "Download Complete Offer Pack (PDF)"}
            </a>
            <a
              href={pdfInlineUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-xl bg-black/25 hover:bg-black/35 border border-white/25 px-3.5 py-2 text-xs font-bold text-white"
            >
              <FileText className="h-3.5 w-3.5" />
              Preview PDF
            </a>
            {expiryLabel && offer.status === "sent" && (
              <span className="text-[11px] font-semibold text-white/90 ml-auto">
                {isExpired ? `Expired on ${expiryLabel}` : `Valid until ${expiryLabel}`}
              </span>
            )}
          </div>
        </div>

        <div className="p-6 space-y-6">
          {/* Role Terms Summary */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
            <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-3.5">
              <p className="text-xs text-zinc-400">Track &amp; Department</p>
              <p className="font-bold mt-0.5">
                {offer.track} · {offer.department}
              </p>
            </div>
            <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-3.5">
              <p className="text-xs text-zinc-400">Compensation / Stipend</p>
              <p className="font-bold text-emerald-400 mt-0.5">{offer.compensation_label}</p>
            </div>
            <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-3.5">
              <p className="text-xs text-zinc-400 flex items-center gap-1">
                <Clock className="h-3.5 w-3.5 text-orange-400" /> Work Timings &amp; Pay Grade
              </p>
              <p className="font-semibold mt-0.5">
                {/10:00\s*AM\s*[-–—]\s*6:30\s*PM/i.test(offer.work_timings || "")
                  ? "Mon–Sat, 9:00 AM – 6:00 PM IST (incl. 45m + 30m breaks)"
                  : offer.work_timings}{" "}
                ({offer.daily_target_hours}h span/day)
              </p>
              <p className="text-[11px] text-zinc-400 mt-1 leading-relaxed">
                Fixed Core Hours (Mon–Sat, 9:00 AM – 6:00 PM IST, Sunday off) during probation &amp; by default, including two daily wellness/stretch breaks (45 min + 30 min = 7h 45m active/day, 46.5h/week). Flexible hours unlock only post-probation with &gt;90% verified efficiency, long-term autonomous work, written Manager approval &amp; 100% deadline adherence (auto-revoked &lt;90%). Max 9.0h span counted/day; min 8.5h required for a Full Day.
              </p>
            </div>
            <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-3.5">
              <p className="text-xs text-zinc-400 flex items-center gap-1">
                <Calendar className="h-3.5 w-3.5 text-orange-400" /> Joining &amp; Mandatory Notice
              </p>
              <p className="font-semibold mt-0.5">
                Joining: {offer.joined_date}
                {offer.last_working_date ? ` · Last Date: ${offer.last_working_date}` : ""} · Notice: {offer.notice_period_days} Days
              </p>
            </div>
            {(offer.onboarding_date || offer.onboarding_time || safeMeetLink) && (
              <div className="sm:col-span-2 rounded-xl border border-orange-500/30 bg-orange-500/5 p-3.5 space-y-1.5">
                <p className="text-xs text-orange-400 font-bold flex items-center gap-1.5">
                  <Video className="h-3.5 w-3.5" /> Onboarding Session Schedule
                </p>
                <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-zinc-200">
                  {offer.onboarding_date && (
                    <span>
                      <strong className="text-zinc-400">Onboarding Date:</strong>{" "}
                      {offer.onboarding_date}
                    </span>
                  )}
                  {offer.onboarding_time && (
                    <span>
                      <strong className="text-zinc-400">Timings:</strong>{" "}
                      {offer.onboarding_time}
                    </span>
                  )}
                </div>
                {safeMeetLink && (
                  <p className="text-xs pt-0.5 break-all">
                    <strong className="text-zinc-400">Meet Link:</strong>{" "}
                    <a
                      href={safeMeetLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-orange-400 hover:text-orange-300 underline font-semibold inline-flex items-center gap-1"
                    >
                      {safeMeetLink}
                      <ExternalLink className="h-3 w-3 shrink-0" />
                    </a>
                  </p>
                )}
              </div>
            )}
          </div>

          {/* Leave Policy */}
          <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-4 space-y-2 text-xs">
            <p className="font-bold text-zinc-200 uppercase tracking-wider">
              Leave Allowance ({totalLeaves} Total)
            </p>
            <div className="flex flex-wrap gap-2">
              <span className="rounded-md bg-orange-500/15 px-2.5 py-1 font-semibold text-orange-300">
                {offer.casual_leaves} Casual Leaves
              </span>
              <span className="rounded-md bg-emerald-500/15 px-2.5 py-1 font-semibold text-emerald-300">
                {offer.holiday_leaves} Holiday Leaves
              </span>
              <span className="rounded-md bg-red-500/15 px-2.5 py-1 font-semibold text-red-300">
                {offer.medical_leaves} Medical Leaves
              </span>
            </div>
            <p className="text-zinc-400 pt-1 leading-relaxed">
              <strong className="text-emerald-300">Festive &amp; National Holidays: </strong>
              Apart from your leave allowance above, Company Festive &amp; National Holidays (such as Republic Day, Holi, Independence Day, Diwali, etc.) are observed separately and are <strong>not</strong> counted or deducted from your leaves.
            </p>
            {offer.leave_clauses && (
              <p className="text-zinc-400 whitespace-pre-line pt-1 leading-relaxed">
                <strong className="text-zinc-200">Leave Clauses: </strong>
                {offer.leave_clauses}
              </p>
            )}
          </div>

          {/* Exact Job Terms & Conditions */}
          <div className="rounded-xl border border-orange-500/30 bg-zinc-950/80 p-4 space-y-2">
            <h2 className="text-xs font-bold uppercase tracking-wider text-orange-400 flex items-center gap-1.5">
              <FileText className="h-4 w-4" />
              Role Terms &amp; Conditions
            </h2>
            <p className="max-h-72 overflow-y-auto pr-2 text-xs sm:text-sm text-zinc-300 whitespace-pre-line leading-relaxed rounded-lg border border-zinc-800 bg-zinc-950/60 p-3 [scrollbar-width:thin]">
              {offer.terms_conditions ||
                "Standard Zivic Nexus internship/employment terms apply, including verified attendance, confidentiality, and adherence to company policies."}
            </p>
          </div>

          {error && (
            <div className="rounded-xl border border-red-500/40 bg-red-500/10 p-3 text-xs text-red-400">
              {error}
            </div>
          )}

          {/* Decision Area */}
          {offer.status === "accepted" ? (
            <div className="rounded-2xl border border-emerald-500/40 bg-emerald-500/10 p-5 text-center space-y-3">
              <CheckCircle2 className="h-10 w-10 text-emerald-400 mx-auto" />
              <h3 className="text-lg font-extrabold text-emerald-300">Offer Accepted ✓</h3>
              <p className="text-xs text-emerald-200/85">
                Digitally signed by <strong>{offer.signed_name}</strong> on{" "}
                {offer.accepted_at ? new Date(offer.accepted_at).toLocaleString("en-IN") : "recorded"}.
                A countersigned PDF copy has been emailed to you and archived with Zivic Nexus HR in Cloudflare D1.
              </p>
              {offer.employee_id && (
                <div className="inline-flex items-center gap-2 rounded-xl border border-indigo-400/40 bg-indigo-500/15 px-4 py-2 text-xs text-indigo-200">
                  <span>Official Employee ID:</span>
                  <strong className="font-mono text-sm text-white">{offer.employee_id}</strong>
                </div>
              )}
              <div className="rounded-xl border border-orange-500/40 bg-orange-500/10 p-4 text-left text-xs text-orange-100 space-y-1.5">
                <p className="font-bold text-orange-300 flex items-center gap-1.5">
                  <Video className="h-3.5 w-3.5" /> Joining &amp; Onboarding Schedule
                </p>
                <p>
                  <strong>Joining Date:</strong> {offer.joined_date}
                </p>
                {offer.last_working_date && (
                  <p>
                    <strong>Last Date of Work:</strong> {offer.last_working_date}
                  </p>
                )}
                {offer.onboarding_date && (
                  <p>
                    <strong>Onboarding Date:</strong> {offer.onboarding_date}
                  </p>
                )}
                {offer.onboarding_time && (
                  <p>
                    <strong>Onboarding Meeting Timings:</strong> {offer.onboarding_time}
                  </p>
                )}
                {safeMeetLink && (
                  <div className="pt-1 space-y-1.5">
                    <a
                      href={safeMeetLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-lg bg-orange-600 hover:bg-orange-500 px-3 py-1.5 text-xs font-bold text-white"
                    >
                      <Video className="h-3.5 w-3.5" />
                      Join Onboarding Meeting
                      <ExternalLink className="h-3 w-3" />
                    </a>
                    <p className="text-[11px] text-orange-200/80 break-all">
                      Join on {offer.onboarding_date || offer.joined_date}
                      {offer.onboarding_time ? ` at ${offer.onboarding_time}` : ""}: {safeMeetLink}
                    </p>
                  </div>
                )}
              </div>
              <div className="rounded-xl border border-sky-500/40 bg-sky-500/10 p-4 text-left text-xs text-sky-100 space-y-1.5">
                <p className="font-bold text-sky-300">What happens next</p>
                <p>
                  We will deliver you your <strong>official email ID and password</strong>. Using them, first log in
                  at{" "}
                  <a
                    href="https://www.larksuite.com/"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="underline font-semibold text-sky-300"
                  >
                    www.larksuite.com
                  </a>{" "}
                  in your browser, then open{" "}
                  <a
                    href="https://company.zivicnexus.com"
                    target="_top"
                    className="underline font-semibold text-sky-300"
                  >
                    company.zivicnexus.com
                  </a>{" "}
                  and sign in using <strong>Lark</strong>.
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
                <a
                  href={pdfDownloadUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 px-4 py-2 text-xs font-bold text-white"
                >
                  <Download className="h-3.5 w-3.5" />
                  Download Countersigned Offer Letter PDF
                </a>
                <a
                  href={mandatoryMailto}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-orange-600 hover:bg-orange-500 px-4 py-2 text-xs font-bold text-white"
                >
                  <Mail className="h-3.5 w-3.5" />
                  Send Mandatory Reply to contact@zivicnexus.com
                </a>
              </div>
              <p className="text-[11px] text-amber-300/90 pt-1">
                Reminder: Please also ensure you have emailed your mandatory compliance acceptance to{" "}
                <strong>contact@zivicnexus.com</strong>{expiryLabel ? ` before ${expiryLabel}` : ""}, including your{" "}
                <strong>Full Name</strong>, <strong>Application Email</strong>, and{" "}
                <strong>Phone Number</strong> used during your internship/full-time application submission.
              </p>
            </div>
          ) : offer.status === "declined" ? (
            <div className="rounded-2xl border border-red-500/40 bg-red-500/10 p-5 text-center space-y-2">
              <XCircle className="h-10 w-10 text-red-400 mx-auto" />
              <h3 className="text-lg font-extrabold text-red-300">Offer Declined</h3>
              <p className="text-xs text-red-200/80">
                Your response has been recorded. Thank you for your time.
              </p>
            </div>
          ) : isExpired ? (
            <div className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-5 text-center space-y-2">
              <AlertCircle className="h-10 w-10 text-amber-400 mx-auto" />
              <h3 className="text-lg font-extrabold text-amber-300">Offer Expired (Auto-Withdrawn)</h3>
              <p className="text-xs text-amber-200/85">
                This Offer Cum Appointment Letter was valid for {validDays} {validDays === 1 ? "day" : "days"} (until {expiryLabel}) and has automatically stood withdrawn. Please contact <strong>founder@team.zivicnexus.com</strong> if you need a re-issued offer.
              </p>
            </div>
          ) : (
            <div className="space-y-4 pt-2 border-t border-zinc-800">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-zinc-400 mb-1.5">
                    Digital Signature (Type Your Full Name) *
                  </label>
                  <input
                    type="text"
                    value={signedName}
                    onChange={(e) => setSignedName(e.target.value)}
                    placeholder="Type your full legal name"
                    className="w-full h-11 rounded-xl border border-zinc-700 bg-zinc-950 px-3.5 text-sm text-white focus:border-orange-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-zinc-400 mb-1.5">
                    Date of Birth (For Employee ID) *
                  </label>
                  <input
                    type="date"
                    value={candidateDob}
                    onChange={(e) => setCandidateDob(e.target.value)}
                    max="2020-12-31"
                    min="1930-01-01"
                    className="w-full h-11 rounded-xl border border-zinc-700 bg-zinc-950 px-3.5 text-sm text-white focus:border-orange-500 focus:outline-none"
                  />
                </div>
              </div>

              <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-3.5 text-xs space-y-1.5">
                <p className="font-bold text-amber-300">
                  Mandatory Email Reply Required{expiryLabel ? ` Before ${expiryLabel}` : ""}:
                </p>
                <p className="text-zinc-300 leading-relaxed">
                  Along with signing below, you must also send an acceptance email to{" "}
                  <strong className="text-white">contact@zivicnexus.com</strong> including your{" "}
                  <strong className="text-white">Full Name</strong>,{" "}
                  <strong className="text-white">Application Email</strong>, and{" "}
                  <strong className="text-white">Phone Number</strong> used during your internship/full-time application submission{offer.offer_ref ? ` (plus Offer Reference ${offer.offer_ref})` : ""}, stating:{" "}
                  <em className="text-amber-200">&ldquo;{mandatoryDeclaration}&rdquo;</em>
                </p>
                <a
                  href={mandatoryMailto}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-amber-500/40 px-3 py-1.5 text-[11px] font-bold text-amber-300"
                >
                  <Mail className="h-3.5 w-3.5" />
                  Open Pre-Filled Acceptance Email to contact@zivicnexus.com
                </a>
              </div>

              <label className="flex items-start gap-2.5 cursor-pointer text-xs text-zinc-300">
                <input
                  type="checkbox"
                  checked={agreed}
                  onChange={(e) => setAgreed(e.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-orange-500"
                />
                <span>
                  I have read and agree to the <strong>Terms &amp; Conditions</strong>, leave
                  policy, work timings, and <strong>{offer.notice_period_days}-day mandatory notice period</strong> stated above.
                </span>
              </label>

              <div className="flex flex-col sm:flex-row gap-3">
                <button
                  type="button"
                  disabled={submitting || !agreed || !signedName.trim()}
                  onClick={() => handleDecision("accepted")}
                  className="flex-1 h-11 rounded-xl bg-gradient-to-r from-emerald-600 to-green-500 hover:opacity-95 text-sm font-extrabold text-white inline-flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
                >
                  <ShieldCheck className="h-4 w-4" />
                  {submitting ? "Recording Acceptance..." : "Accept Offer & Sign ✓"}
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => handleDecision("declined")}
                  className="h-11 rounded-xl border border-red-500/40 bg-red-500/10 hover:bg-red-500/20 px-5 text-xs font-bold text-red-400 cursor-pointer"
                >
                  Decline Offer
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
