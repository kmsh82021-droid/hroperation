"use client"

// ============================================================
// Real Supabase Auth Provider with Canonical RBAC Context
// ============================================================

import React, { createContext, useContext, useEffect, useState } from "react"
import { usePathname } from "next/navigation"
import { createClient } from "@/lib/supabase/client"
import { getMyProfileAndRoles } from "@/lib/actions/auth"
import type { User, Session } from "@supabase/supabase-js"
import type { UserRole } from "@/types/database"
import { type AccessLevel, type GranularPermission, hasPermission } from "@/lib/rbac"

interface UserProfile {
  id: string
  email: string
  full_name: string
  display_name: string | null
  job_title: string | null
  department_id: string | null
  location_id: string | null
  desk_extension: string | null
  avatar_url: string | null
  employee_id?: string | null
  is_active: boolean
}

interface AuthContextType {
  user: User | null
  session: Session | null
  profile: UserProfile | null
  roles: UserRole[]
  accessLevel: AccessLevel
  permissions: GranularPermission[]
  isFounder: boolean
  isAdmin: boolean
  isDirector: boolean
  isHrAdmin: boolean
  isHrExecutive: boolean
  isAccounts: boolean
  isItAdmin: boolean
  isReception: boolean
  isManager: boolean
  can: (perm: GranularPermission) => boolean
  loading: boolean
  refreshProfile: () => Promise<void>
}

const AuthContext = createContext<AuthContextType>({
  user: null,
  session: null,
  profile: null,
  roles: [],
  accessLevel: "employee",
  permissions: [],
  isFounder: false,
  isAdmin: false,
  isDirector: false,
  isHrAdmin: false,
  isHrExecutive: false,
  isAccounts: false,
  isItAdmin: false,
  isReception: false,
  isManager: false,
  can: () => false,
  loading: true,
  refreshProfile: async () => {},
})

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const supabase = createClient()
  const pathname = usePathname()
  const [user, setUser] = useState<User | null>(null)
  const [session, setSession] = useState<Session | null>(null)
  const [profile, setProfile] = useState<UserProfile | null>(null)
  const [roles, setRoles] = useState<UserRole[]>([])
  const [accessLevel, setAccessLevel] = useState<AccessLevel>("employee")
  const [permissions, setPermissions] = useState<GranularPermission[]>([])
  const [isFounder, setIsFounder] = useState(false)
  const [loading, setLoading] = useState(true)

  const loadProfile = async () => {
    try {
      const res = await getMyProfileAndRoles()
      if (res.profile) setProfile(res.profile as UserProfile)
      if (res.roles) setRoles((res.roles as { role: UserRole }[]).map(r => r.role))
      if (res.accessLevel) setAccessLevel(res.accessLevel as AccessLevel)
      if (res.permissions) setPermissions(res.permissions as GranularPermission[])
      setIsFounder(Boolean(res.isFounder))
    } catch (e) {
      console.error("Failed to load profile:", e)
    }
  }

  useEffect(() => {
    supabase.auth.getUser().then(({ data: { user: currentUser } }) => {
      setUser(currentUser)
      if (currentUser) {
        supabase.auth.getSession().then(({ data: { session } }) => setSession(session))
        if (!profile || profile.id !== currentUser.id) {
          loadProfile().finally(() => setLoading(false))
        } else {
          setLoading(false)
        }
      } else {
        setProfile(null)
        setRoles([])
        setAccessLevel("employee")
        setPermissions([])
        setIsFounder(false)
        setLoading(false)
      }
    })

    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      (_event, session) => {
        setSession(session)
        setUser(session?.user ?? null)
        if (session?.user) {
          loadProfile()
        } else {
          setProfile(null)
          setRoles([])
          setAccessLevel("employee")
          setPermissions([])
          setIsFounder(false)
        }
      }
    )

    return () => subscription.unsubscribe()
  }, [pathname])

  return (
    <AuthContext.Provider
      value={{
        user,
        session,
        profile,
        roles,
        accessLevel,
        permissions,
        isFounder,
        isAdmin: isFounder || accessLevel === "admin" || roles.includes("admin"),
        isDirector: accessLevel === "director" || roles.includes("director"),
        isHrAdmin: accessLevel === "hr_admin",
        isHrExecutive: accessLevel === "hr_executive",
        isAccounts: accessLevel === "accounts" || roles.includes("accounts"),
        isItAdmin: accessLevel === "it_admin",
        isReception: accessLevel === "reception" || roles.includes("reception"),
        isManager: accessLevel === "manager" || roles.includes("manager"),
        can: (perm: GranularPermission) => hasPermission({ accessLevel, permissions }, perm),
        loading,
        refreshProfile: async () => {
          if (user) await loadProfile()
        },
      }}
    >
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  return useContext(AuthContext)
}

export function useDisplayName(): string {
  const { profile, user } = useAuth()
  if (profile?.display_name) return profile.display_name
  if (profile?.full_name) return profile.full_name
  if (user?.email) return user.email.split("@")[0]
  return "User"
}
