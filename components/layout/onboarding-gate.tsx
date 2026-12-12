"use client"

import { useEffect } from "react"
import { usePathname, useRouter } from "next/navigation"

export function OnboardingGate() {
  const pathname = usePathname()
  const router = useRouter()

  useEffect(() => {
    if (pathname.startsWith("/onboarding")) return
    // Run onboarding & photo sync ONCE per browser session (prevents 2 extra slow API calls on every mobile tab switch)
    try {
      if (sessionStorage.getItem("zn_onboarding_verified") === "1") return
    } catch {
      // sessionStorage unavailable in restricted iframes
    }

    let active = true
    ;(async () => {
      try {
        // Auto-sync passport photo from /careers as profile picture once per session
        fetch("/api/profile/photo", { cache: "no-store" }).catch(() => {})

        const res = await fetch("/api/onboarding", { cache: "no-store" })
        if (!res.ok || !active) return
        const data = (await res.json()) as {
          completed?: boolean
          isAdmin?: boolean
          missingTable?: boolean
        }
        // Enforce first-login registration for all non-admin employees once table exists
        if (!data.missingTable && !data.isAdmin && !data.completed) {
          router.replace("/onboarding")
        } else {
          try {
            sessionStorage.setItem("zn_onboarding_verified", "1")
          } catch {
            // ignore
          }
        }
      } catch {
        // Non-blocking fallback
      }
    })()

    return () => {
      active = false
    }
  }, [pathname, router])

  return null
}
