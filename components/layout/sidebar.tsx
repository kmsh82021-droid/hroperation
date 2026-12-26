"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { cn } from "@/lib/utils"
import { useAuth } from "@/lib/providers"
import {
  LayoutDashboard,
  Clock,
  FileSpreadsheet,
  FileEdit,
  CalendarDays,
  Users,
  UserPlus,
  BookOpen,
  MessageSquare,
  AlertTriangle,
  Settings,
  Shield,
  Monitor,
  Tablet,
  ClipboardList,
  ChevronLeft,
  ChevronRight,
  ShieldAlert,
  FileText,
  Bell,
  BarChart2,
  Server,
  LogOut,
  HelpCircle,
  TableProperties,
  Receipt,
  Megaphone,
  Building2,
  BarChart3,
  Pin,
  Ticket,
  Heart,
  KeyRound,
  CalendarClock,
  ScrollText,
  Briefcase,
  CheckSquare,
  Trophy,
  Network,
  IndianRupee,
} from "lucide-react"
import { useState } from "react"
import { type AccessLevel, ACCESS_TIER_DEFINITIONS } from "@/lib/rbac"

type NavItem = {
  href: string
  label: string
  icon: React.ElementType
  tiers: AccessLevel[]
}
type NavGroup = { label: string; items: NavItem[] }

const ALL_TIERS: AccessLevel[] = [
  "founder",
  "admin",
  "director",
  "hr_admin",
  "hr_executive",
  "accounts",
  "it_admin",
  "reception",
  "manager",
  "employee",
  "intern",
]

const NON_INTERN_TIERS: AccessLevel[] = ALL_TIERS.filter((t) => t !== "intern")

const navGroups: NavGroup[] = [
  {
    label: "OVERVIEW",
    items: [{ href: "/", label: "Dashboard", icon: LayoutDashboard, tiers: ALL_TIERS }],
  },
  {
    label: "MY WORK",
    items: [
      { href: "/attendance", label: "Attendance", icon: Clock, tiers: ALL_TIERS },
      { href: "/payroll", label: "Pay & Job Terms", icon: IndianRupee, tiers: ALL_TIERS },
      { href: "/tasks", label: "Tasks", icon: CheckSquare, tiers: ALL_TIERS },
      { href: "/performance", label: "Performance", icon: Trophy, tiers: ALL_TIERS },
      {
        href: "/timesheets",
        label: "Timesheets",
        icon: FileSpreadsheet,
        tiers: ["director", "hr_admin", "hr_executive", "accounts", "it_admin", "reception", "manager", "employee", "intern"],
      },
      { href: "/admin/timesheets", label: "My Timesheet", icon: FileSpreadsheet, tiers: ["founder", "admin"] },
      { href: "/corrections", label: "Regularization", icon: FileEdit, tiers: ALL_TIERS },
      { href: "/leave", label: "Leave", icon: CalendarDays, tiers: ALL_TIERS },
      { href: "/diary", label: "Diary (Private)", icon: BookOpen, tiers: ALL_TIERS },
      { href: "/expenses", label: "Expenses", icon: Receipt, tiers: NON_INTERN_TIERS },
      { href: "/announcements", label: "Announcements", icon: Megaphone, tiers: NON_INTERN_TIERS },
      { href: "/it", label: "IT Support", icon: Ticket, tiers: NON_INTERN_TIERS },
      { href: "/wellness", label: "Wellness Hub", icon: Heart, tiers: ALL_TIERS },
    ],
  },
  {
    label: "TEAM",
    items: [
      { href: "/calendar", label: "Calendar", icon: CalendarDays, tiers: ALL_TIERS },
      { href: "/office", label: "Office Today", icon: Building2, tiers: NON_INTERN_TIERS },
      { href: "/polls", label: "Polls", icon: BarChart3, tiers: ALL_TIERS },
      { href: "/notice-board", label: "Notice Board", icon: Pin, tiers: NON_INTERN_TIERS },
      { href: "/directory", label: "Directory", icon: Users, tiers: NON_INTERN_TIERS },
      { href: "/hierarchy", label: "Org Hierarchy", icon: Network, tiers: NON_INTERN_TIERS },
      {
        href: "/manager/approvals",
        label: "Approvals",
        icon: ClipboardList,
        tiers: ["founder", "admin", "director", "hr_admin", "manager"],
      },
      {
        href: "/requisitions",
        label: "Hiring Requests",
        icon: UserPlus,
        tiers: ["founder", "admin", "director", "hr_admin", "hr_executive", "manager"],
      },
      {
        href: "/absconding",
        label: "Absconding & Misconduct",
        icon: ShieldAlert,
        tiers: ["founder", "admin", "director", "hr_admin", "hr_executive", "manager"],
      },
    ],
  },
  {
    label: "OFFICE & DESK",
    items: [
      { href: "/visitors", label: "Visitors", icon: UserPlus, tiers: NON_INTERN_TIERS },
      { href: "/reception", label: "Reception", icon: Monitor, tiers: ["founder", "admin", "reception"] },
      { href: "/admin/kiosk-settings", label: "Kiosk Settings", icon: Tablet, tiers: ["founder", "admin", "reception"] },
    ],
  },
  {
    label: "FEEDBACK",
    items: [
      { href: "/feedback", label: "Feedback", icon: MessageSquare, tiers: ALL_TIERS },
      { href: "/complaints", label: "Complaints", icon: AlertTriangle, tiers: ALL_TIERS },
    ],
  },
  {
    label: "GOVERNANCE",
    items: [
      { href: "/admin/users", label: "Access & Users", icon: Shield, tiers: ["founder", "admin", "director", "hr_admin"] },
      { href: "/admin/org", label: "Org & Departments", icon: Building2, tiers: ["founder", "admin", "director", "hr_admin"] },
      { href: "/admin/applicants", label: "Hiring & Applicants", icon: Briefcase, tiers: ["founder", "admin", "director", "hr_admin", "hr_executive", "manager"] },
      { href: "/admin/holidays", label: "Holiday Calendar", icon: CalendarDays, tiers: ["founder", "admin", "director", "hr_admin"] },
      { href: "/admin/leave", label: "Leave Allowances", icon: CalendarDays, tiers: ["founder", "admin", "director", "hr_admin", "accounts"] },
      { href: "/admin/leave-accrual", label: "Leave Accruals", icon: CalendarClock, tiers: ["founder", "admin", "accounts"] },
      { href: "/admin/leave-records", label: "Leave Records", icon: FileText, tiers: ["founder", "admin", "director", "hr_admin", "hr_executive", "accounts"] },
      { href: "/admin/staff-summary", label: "Staff Summary", icon: TableProperties, tiers: ["founder", "admin", "director", "hr_admin", "accounts"] },
      { href: "/admin/attendance", label: "Live Attendance", icon: ClipboardList, tiers: ["founder", "admin", "director", "hr_admin", "hr_executive", "reception"] },
      { href: "/admin/forgotten-clockouts", label: "Forgotten Clock-outs", icon: LogOut, tiers: ["founder", "admin", "director", "hr_admin", "reception"] },
      { href: "/analytics", label: "Analytics", icon: BarChart2, tiers: ["founder", "admin", "director", "hr_admin"] },
      { href: "/admin/wellness", label: "Wellness Trends", icon: Heart, tiers: ["founder", "admin", "director", "hr_admin"] },
      { href: "/admin/it", label: "IT Portal", icon: Ticket, tiers: ["founder", "admin", "it_admin"] },
      { href: "/admin/notifications", label: "Notifications", icon: Bell, tiers: ["founder", "admin"] },
      { href: "/admin/sso", label: "Single Sign-On", icon: KeyRound, tiers: ["founder"] },
      { href: "/admin/audit", label: "Audit Log", icon: ScrollText, tiers: ["founder"] },
      { href: "/admin/system", label: "System Status", icon: Server, tiers: ["founder", "admin", "director", "it_admin"] },
    ],
  },
  {
    label: "ACCOUNT",
    items: [
      { href: "/onboarding", label: "Face ID & Location", icon: Shield, tiers: ALL_TIERS },
      { href: "/settings", label: "Settings", icon: Settings, tiers: ALL_TIERS },
      { href: "/notifications", label: "Email Guide", icon: Bell, tiers: ALL_TIERS },
      { href: "/newsletters", label: "Newsletters", icon: BookOpen, tiers: ALL_TIERS },
      { href: "/help", label: "How It Works", icon: HelpCircle, tiers: ALL_TIERS },
    ],
  },
]

function getGovernanceLabel(level: AccessLevel): string {
  switch (level) {
    case "founder":
      return "FOUNDER & ADMIN"
    case "admin":
    case "director":
      return "ADMINISTRATION"
    case "hr_admin":
      return "HR OPERATIONS"
    case "hr_executive":
      return "RECRUITING & HR"
    case "accounts":
      return "ACCOUNTS & PAYROLL"
    case "it_admin":
      return "IT ADMINISTRATION"
    case "reception":
      return "FRONT DESK"
    case "manager":
      return "TEAM MANAGEMENT"
    default:
      return "ADMIN"
  }
}

export function AppSidebar() {
  const pathname = usePathname()
  const { accessLevel, profile } = useAuth()
  const [collapsed, setCollapsed] = useState(false)
  const [govOpen, setGovOpen] = useState(true)

  const tierDef = ACCESS_TIER_DEFINITIONS[accessLevel]
  const isOnAdminPage = pathname.startsWith("/admin") || pathname.startsWith("/analytics")

  const visibleGroups = navGroups
    .map(group => ({
      ...group,
      items: group.items.filter(item => item.tiers.includes(accessLevel)),
    }))
    .filter(group => group.items.length > 0 && group.label !== "GOVERNANCE")

  const govItems =
    navGroups.find(g => g.label === "GOVERNANCE")?.items.filter(item => item.tiers.includes(accessLevel)) ?? []

  const govLabel = getGovernanceLabel(accessLevel)

  return (
    <aside
      className={cn(
        "hidden md:flex flex-col border-r border-sidebar-border bg-sidebar transition-all duration-300 shrink-0 h-screen sticky top-0",
        collapsed ? "w-[68px]" : "w-[244px]"
      )}
    >
      {/* Logo + Active View Tier */}
      <div className="flex h-16 items-center justify-between border-b border-sidebar-border px-4">
        {!collapsed && (
          <Link href="/" className="flex items-center gap-2 min-w-0">
            <img src="/logo.svg" alt="StaffPortal" className="h-7 shrink-0" />
            <div className="min-w-0">
              <span className="font-semibold text-sidebar-foreground text-sm block leading-tight truncate">
                Zivic Nexus
              </span>
              <span className="text-[10px] font-semibold text-muted-foreground block leading-tight truncate">
                {tierDef.shortLabel} View
              </span>
              {profile?.employee_id && (
                <span className="text-[10px] font-mono font-bold text-indigo-400 block leading-tight truncate mt-0.5">
                  ID: {profile.employee_id}
                </span>
              )}
            </div>
          </Link>
        )}
        {collapsed && (
          <Link href="/" className="mx-auto">
            <img src="/logo.svg" alt="StaffPortal" className="h-6" />
          </Link>
        )}
      </div>

      {/* Nav */}
      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-4">
        {visibleGroups.map((group, groupIndex) => (
          <div key={group.label}>
            {collapsed && groupIndex > 0 && <div className="mb-3 h-px bg-sidebar-border/60 mx-1" />}
            {!collapsed && (
              <p className="px-3 mb-1 text-[10px] font-bold tracking-widest uppercase text-muted-foreground/50 select-none">
                {group.label}
              </p>
            )}
            <div className="space-y-0.5">
              {group.items.map(item => {
                const isActive =
                  item.href === "/"
                    ? pathname === "/"
                    : pathname === item.href || pathname.startsWith(`${item.href}/`)
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    title={collapsed ? item.label : undefined}
                    className={cn(
                      "group flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-all duration-200",
                      isActive
                        ? "bg-sidebar-accent text-primary"
                        : "text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                    )}
                  >
                    <item.icon
                      className={cn(
                        "h-[18px] w-[18px] shrink-0 transition-transform duration-200 group-hover:scale-105",
                        isActive ? "text-primary" : ""
                      )}
                    />
                    {!collapsed && <span>{item.label}</span>}
                  </Link>
                )
              })}
            </div>
          </div>
        ))}

        {/* Role-specific Governance / HR / Accounts / IT section */}
        {govItems.length > 0 && (
          <div>
            {collapsed && <div className="mb-3 h-px bg-sidebar-border/60 mx-1" />}
            {!collapsed && (
              <button
                onClick={() => setGovOpen(o => !o)}
                className="w-full flex items-center justify-between px-3 mb-1 text-[10px] font-bold tracking-widest uppercase text-muted-foreground/60 hover:text-muted-foreground transition-colors select-none"
              >
                <span>{govLabel}</span>
                <ChevronRight
                  className={cn("h-3 w-3 transition-transform duration-200", govOpen || isOnAdminPage ? "rotate-90" : "")}
                />
              </button>
            )}
            {(govOpen || isOnAdminPage || collapsed) && (
              <div className="space-y-0.5">
                {govItems.map(item => {
                  const isActive = pathname === item.href || pathname.startsWith(`${item.href}/`)
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      title={collapsed ? item.label : undefined}
                      className={cn(
                        "group flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-all duration-200",
                        isActive
                          ? "bg-sidebar-accent text-primary"
                          : "text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                      )}
                    >
                      <item.icon
                        className={cn(
                          "h-[18px] w-[18px] shrink-0 transition-transform duration-200 group-hover:scale-105",
                          isActive ? "text-primary" : ""
                        )}
                      />
                      {!collapsed && <span>{item.label}</span>}
                    </Link>
                  )
                })}
              </div>
            )}
          </div>
        )}
      </nav>

      {/* Collapse toggle */}
      <div className="border-t border-sidebar-border p-3">
        <button
          onClick={() => setCollapsed(!collapsed)}
          className="flex w-full items-center justify-center rounded-xl p-2 text-muted-foreground hover:bg-muted/60 hover:text-foreground transition-all duration-200"
        >
          {collapsed ? <ChevronRight className="h-3.5 w-3.5" /> : <ChevronLeft className="h-3.5 w-3.5" />}
        </button>
      </div>
    </aside>
  )
}
