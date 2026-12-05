"use client"

import { useEffect, useState, useTransition } from "react"
import Link from "next/link"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Eye,
  EyeOff,
  Loader2,
  AlertCircle,
  ArrowRight,
  Mail,
  Lock,
  MonitorSmartphone,
  ShieldCheck,
  Clock,
  CalendarCheck2,
  Users,
} from "lucide-react"
import { signIn } from "@/lib/actions/auth"
import { beginSso } from "@/lib/actions/sso"

export default function LoginPage() {
  const [showPassword, setShowPassword] = useState(false)
  const [showEmailForm, setShowEmailForm] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [hint, setHint] = useState<string | null>(null)
  const [isPending, startTransition] = useTransition()
  const [larkAuthHref, setLarkAuthHref] = useState("/api/auth/lark/start")

  useEffect(() => {
    if (typeof window === "undefined") return
    const params = new URLSearchParams(window.location.search)
    const oauthError = params.get("error")
    if (oauthError) {
      setError(oauthError)
    }
    // If embedded inside zivicnexus.com/company iframe, return there after Lark OAuth
    if (window.self !== window.top) {
      setLarkAuthHref(
        "/api/auth/lark/start?returnTo=" + encodeURIComponent("https://zivicnexus.com/company")
      )
    }
  }, [])

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    setError(null)
    setHint(null)
    const formData = new FormData(e.currentTarget)
    const email = (formData.get("email") as string) ?? ""
    startTransition(async () => {
      // If the email domain has an SSO connection, route to the
      // identity provider instead of asking for a password.
      const sso = await beginSso(email)
      if (sso.error) {
        setError(sso.error)
        return
      }
      if (sso.kind !== "password" && sso.url) {
        window.location.href = sso.url
        return
      }

      const result = await signIn(formData)
      if (result?.error) {
        setError(result.error)
        if (result.code === "email_not_confirmed") {
          setHint("Need a new link? Go to the verify email page.")
        }
      }
    })
  }

  return (
    <div className="fixed inset-0 flex bg-white text-slate-900 overflow-hidden">
      {/* ── Left Elite Brand Panel (Desktop) ─────────────────── */}
      <div
        className="hidden lg:flex lg:w-[56%] relative flex-col justify-between overflow-hidden bg-[#0a0a0c] p-12 bg-cover bg-center"
        style={{
          backgroundImage:
            "url('https://images.pexels.com/photos/3747446/pexels-photo-3747446.jpeg?auto=compress&cs=tinysrgb&w=1920')",
        }}
      >
        {/* Cinematic dark red-orange gradient overlay */}
        <div
          className="absolute inset-0 z-0"
          style={{
            background:
              "linear-gradient(135deg, rgba(10,10,12,0.95) 0%, rgba(20,10,10,0.88) 55%, rgba(154,32,12,0.52) 100%)",
          }}
        />

        {/* Ambient red-orange glow orbs */}
        <div
          className="pointer-events-none absolute -top-24 -left-24 h-[460px] w-[460px] rounded-full opacity-35 blur-[130px] z-0"
          style={{ background: "radial-gradient(circle, #dc2626 0%, transparent 70%)" }}
        />
        <div
          className="pointer-events-none absolute -bottom-32 -right-16 h-[520px] w-[520px] rounded-full opacity-30 blur-[140px] z-0"
          style={{ background: "radial-gradient(circle, #f97316 0%, transparent 70%)" }}
        />

        {/* Subtle architectural grid */}
        <div
          className="pointer-events-none absolute inset-0 z-0 opacity-[0.06]"
          style={{
            backgroundImage:
              "linear-gradient(to right, #ffffff 1px, transparent 1px), linear-gradient(to bottom, #ffffff 1px, transparent 1px)",
            backgroundSize: "48px 48px",
          }}
        />

        {/* Top status badge */}
        <div className="relative z-10 flex items-center justify-between">
          <div className="inline-flex items-center gap-2.5 rounded-full border border-orange-500/30 bg-white/[0.06] px-4 py-1.5 backdrop-blur-md">
            <span className="h-2 w-2 rounded-full bg-orange-500 shadow-[0_0_10px_#f97316]" />
            <span className="text-[11px] font-semibold uppercase tracking-[0.22em] text-orange-200">
              Zivic Nexus Workspace
            </span>
          </div>
          <span className="text-xs font-medium text-white/40 tracking-wider uppercase">
            HR &amp; Interns Portal
          </span>
        </div>

        {/* Center hero brand showcase */}
        <div className="relative z-10 my-auto flex flex-col items-center text-center px-6">
          <img
            src="/zivicnexustext.png"
            alt="Zivic Nexus"
            className="w-[460px] max-w-full h-auto object-contain mb-8 drop-shadow-[0_12px_36px_rgba(234,88,12,0.35)]"
          />

          <div className="h-[3px] w-20 rounded-full bg-gradient-to-r from-red-600 via-orange-500 to-amber-400 mb-6" />

          <h1 className="text-xl font-semibold tracking-[0.28em] uppercase text-white/90 mb-3">
            Unified Staff &amp; Interns Portal
          </h1>
          <p className="max-w-md text-sm leading-relaxed text-white/60 mb-10">
            Centralized operations hub for Zivic Nexus employees and interns — attendance, leave approvals, team directory, and onboarding.
          </p>

          {/* Feature highlights */}
          <div className="grid grid-cols-3 gap-3 w-full max-w-lg">
            <div className="rounded-xl border border-white/10 bg-white/[0.05] px-3.5 py-3 backdrop-blur-md text-left">
              <Clock className="h-4 w-4 text-orange-400 mb-2" />
              <p className="text-xs font-semibold text-white">Attendance</p>
              <p className="text-[11px] text-white/50 mt-0.5">Live clock-in &amp; kiosk</p>
            </div>
            <div className="rounded-xl border border-white/10 bg-white/[0.05] px-3.5 py-3 backdrop-blur-md text-left">
              <CalendarCheck2 className="h-4 w-4 text-orange-400 mb-2" />
              <p className="text-xs font-semibold text-white">Leaves &amp; HR</p>
              <p className="text-[11px] text-white/50 mt-0.5">Instant approvals</p>
            </div>
            <div className="rounded-xl border border-white/10 bg-white/[0.05] px-3.5 py-3 backdrop-blur-md text-left">
              <Users className="h-4 w-4 text-orange-400 mb-2" />
              <p className="text-xs font-semibold text-white">Team &amp; Interns</p>
              <p className="text-[11px] text-white/50 mt-0.5">Verified org access</p>
            </div>
          </div>
        </div>

        {/* Bottom brand footnote */}
        <div className="relative z-10 flex items-center justify-between text-xs text-white/40 border-t border-white/10 pt-5">
          <span>Protected by Role-Based Access Control</span>
          <span className="text-orange-400/80 font-medium">zivicnexus.com</span>
        </div>
      </div>

      {/* ── Right Form Panel (Mobile + Desktop) ──────────────── */}
      <div className="relative flex-1 flex flex-col overflow-y-auto bg-gradient-to-br from-white via-[#fffaf7] to-orange-50/40 lg:border-l lg:border-orange-200/70">
        {/* Top red-orange accent ribbon on mobile */}
        <div className="lg:hidden h-1.5 w-full shrink-0 bg-gradient-to-r from-red-600 via-orange-500 to-amber-500" />

        <div className="flex-1 flex flex-col items-center justify-center px-5 py-8 sm:px-8 sm:py-12">
          {/* Mobile brand header — large, crisp & readable */}
          <div className="lg:hidden mb-6 flex flex-col items-center text-center w-full max-w-sm">
            <img
              src="/zivicnexustext.png"
              alt="Zivic Nexus"
              className="w-[230px] sm:w-[270px] max-w-[82%] h-auto object-contain mb-3 drop-shadow-sm"
            />
            <span className="inline-flex items-center gap-1.5 rounded-full border border-orange-200 bg-orange-50 px-3 py-1 text-[10px] font-bold uppercase tracking-[0.2em] text-orange-700">
              <span className="h-1.5 w-1.5 rounded-full bg-red-600" />
              Staff &amp; Interns Portal
            </span>
          </div>

          {/* Elevated crisp white login card */}
          <div className="w-full max-w-[400px] rounded-2xl border border-slate-200/80 bg-white p-6 sm:p-8 shadow-[0_20px_50px_-15px_rgba(15,23,42,0.08)]">
            {/* Heading */}
            <div className="mb-6">
              <div className="hidden lg:inline-flex items-center gap-1.5 rounded-full border border-orange-200/80 bg-orange-50 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-orange-700 mb-3">
                <ShieldCheck className="h-3 w-3 text-red-600" />
                Employee Sign In
              </div>
              <h2 className="text-2xl sm:text-[26px] font-extrabold tracking-tight text-slate-900">
                Welcome back
              </h2>
              <p className="text-sm text-slate-500 mt-1">
                Sign in to your Zivic Nexus Staff Portal account
              </p>
            </div>

            {/* Error banner */}
            {error && (
              <div className="flex items-start gap-3 rounded-xl border border-red-200 bg-red-50/80 p-3.5 mb-5">
                <AlertCircle className="h-5 w-5 shrink-0 text-red-600 mt-0.5" />
                <div>
                  <p className="text-sm font-medium text-red-700">{error}</p>
                  {hint && (
                    <p className="text-xs text-red-600/80 mt-0.5">
                      {hint}{" "}
                      <Link href="/verify-email" className="font-semibold underline">
                        Resend link
                      </Link>
                    </p>
                  )}
                </div>
              </div>
            )}

            {/* Primary 1-Click Lark SSO CTA */}
            <div className="space-y-3">
              <a
                href={larkAuthHref}
                target="_top"
                className="flex w-full h-12 items-center justify-center gap-2.5 rounded-xl font-bold text-sm text-white border-0 bg-gradient-to-r from-red-600 via-orange-600 to-orange-500 hover:from-red-700 hover:via-orange-700 hover:to-orange-600 shadow-[0_10px_24px_-6px_rgba(234,88,12,0.55)] transition-all"
              >
                <svg className="h-4 w-4 shrink-0 rounded-sm bg-white p-0.5" viewBox="0 0 24 24" fill="none">
                  <path d="M4.5 5.5L13.2 2.5L20 9.3L14.5 13.8L4.5 5.5Z" fill="#00D6B9" />
                  <path d="M4.5 5.5L14.5 13.8L11.2 21.5L4.5 14.8V5.5Z" fill="#3370FF" />
                  <path d="M14.5 13.8L20 9.3V15.5L11.2 21.5L14.5 13.8Z" fill="#133C9A" />
                </svg>
                <span>Sign in with Lark</span>
                <ArrowRight className="h-4 w-4" />
              </a>

              <p className="text-center text-[11px] text-slate-500">
                Use your{" "}
                <span className="font-semibold text-slate-700">@team.zivicnexus.com</span>{" "}
                Lark email &amp; password
              </p>

              <Button
                variant="outline"
                type="button"
                className="w-full h-11 rounded-xl border border-slate-200 !bg-white hover:!bg-orange-50/70 hover:border-orange-300 !text-slate-700 hover:!text-orange-700 font-semibold gap-2 transition-all"
                asChild
              >
                <Link href="/kiosk">
                  <MonitorSmartphone className="h-4 w-4 text-orange-600" />
                  <span>Office Attendance Kiosk (4-Digit PIN)</span>
                </Link>
              </Button>
            </div>

            {/* Collapsible Admin / Direct Email Password Login */}
            <div className="mt-5">
              <button
                type="button"
                onClick={() => setShowEmailForm((prev) => !prev)}
                className="w-full flex items-center justify-center gap-2 text-xs font-semibold text-slate-500 hover:text-orange-600 transition-colors cursor-pointer py-1"
              >
                <span>{showEmailForm ? "Hide admin email login" : "Admin / direct email login"}</span>
              </button>

              {showEmailForm && (
                <form onSubmit={handleSubmit} className="mt-4 pt-4 border-t border-slate-100 space-y-4">
                  <div className="space-y-1.5">
                    <Label htmlFor="email" className="text-xs font-semibold uppercase tracking-wide text-slate-700">
                      Work email
                    </Label>
                    <div className="relative">
                      <Mail className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                      <Input
                        id="email"
                        name="email"
                        type="email"
                        placeholder="admin@zivicnexus.com"
                        className="h-11 rounded-xl border border-slate-200 !bg-white pl-10 pr-3.5 text-sm font-medium !text-slate-900 placeholder:!text-slate-400 shadow-xs transition-all hover:border-slate-300 focus-visible:!border-orange-500 focus-visible:!ring-4 focus-visible:!ring-orange-500/15"
                        required
                        autoComplete="email"
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <Label htmlFor="password" className="text-xs font-semibold uppercase tracking-wide text-slate-700">
                        Password
                      </Label>
                      <Link
                        href="/forgot-password"
                        className="text-xs font-semibold text-orange-600 hover:text-red-600 transition-colors"
                      >
                        Forgot password?
                      </Link>
                    </div>
                    <div className="relative">
                      <Lock className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                      <Input
                        id="password"
                        name="password"
                        type={showPassword ? "text" : "password"}
                        placeholder="Enter your password"
                        className="h-11 rounded-xl border border-slate-200 !bg-white pl-10 pr-10 text-sm font-medium !text-slate-900 placeholder:!text-slate-400 shadow-xs transition-all hover:border-slate-300 focus-visible:!border-orange-500 focus-visible:!ring-4 focus-visible:!ring-orange-500/15"
                        required
                        autoComplete="current-password"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword(!showPassword)}
                        aria-label={showPassword ? "Hide password" : "Show password"}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-orange-600 transition-colors"
                      >
                        {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    </div>
                  </div>

                  <Button
                    type="submit"
                    className="w-full h-11 rounded-xl font-semibold gap-2 text-white bg-slate-900 hover:bg-slate-800 transition-all cursor-pointer"
                    disabled={isPending}
                  >
                    {isPending ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" /> Signing in…
                      </>
                    ) : (
                      <>
                        <span>Sign in with Email</span>
                        <ArrowRight className="h-4 w-4" />
                      </>
                    )}
                  </Button>
                </form>
              )}
            </div>

            {/* Footer links */}
            <div className="mt-6 pt-5 border-t border-slate-100 space-y-3 text-center">
              <p className="text-xs text-slate-500">
                Only{" "}
                <span className="font-semibold rounded-md px-1.5 py-0.5 bg-orange-50 text-orange-700 border border-orange-200/70">
                  verified Zivic Nexus staff
                </span>{" "}
                can access this portal
              </p>
              <a
                href="https://zivicnexus.com/careers"
                target="_top"
                className="flex w-full items-center justify-center gap-2 rounded-xl border border-orange-200/80 bg-gradient-to-r from-orange-50 to-red-50/70 hover:from-orange-100 hover:to-red-100/80 px-4 py-2.5 text-xs font-bold text-orange-800 transition-all"
              >
                <span>Want to join us? Apply on Careers</span>
                <ArrowRight className="h-3.5 w-3.5 text-red-600" />
              </a>
            </div>
          </div>

          {/* Footer credit */}
          <p className="mt-6 text-center text-xs text-slate-400">
            Designed and developed by{" "}
            <a
              href="https://zivicnexus.com"
              target="_blank"
              rel="noopener noreferrer"
              className="font-semibold text-slate-700 hover:text-orange-600 underline underline-offset-4 transition-colors"
            >
              Zivic Nexus
            </a>
          </p>
        </div>
      </div>
    </div>
  )
}
