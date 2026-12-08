import { redirect } from "next/navigation"
import { EmptyState } from "@/components/shared/empty-state"
import { Button } from "@/components/ui/button"
import { AlertTriangle, Plus, ShieldAlert } from "lucide-react"
import Link from "next/link"
import { getServerAccessContext } from "@/lib/rbac-server"
import { canManageOrg, hasPermission, isFounderEmail } from "@/lib/rbac"
import { listComplaintsFromMongo } from "@/lib/feedback-complaints-mongo"
import { ComplaintsListClient } from "./complaints-list-client"

export const dynamic = "force-dynamic"

export default async function ComplaintsPage() {
  const caller = await getServerAccessContext()
  if (!caller) redirect("/login")

  const isPrivileged = canManageOrg(caller.access.accessLevel)
  const hasPoshIcc =
    caller.access.accessLevel === "founder" ||
    isFounderEmail(caller.email) ||
    hasPermission(caller.access, "posh_icc")
  const complaints = await listComplaintsFromMongo({
    viewerId: caller.userId,
    isPrivileged,
    hasPoshIcc,
  }).catch(() => [])

  return (
    <div className="space-y-6 p-4 md:p-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-foreground">Complaints</h1>
          <p className="text-sm text-muted-foreground">
            {isPrivileged
              ? "All workplace complaints — visible to Founder, Admin, Director & HR Admin"
              : "Complaints you've raised or received"}
          </p>
        </div>
        <Button className="rounded-xl gap-2" asChild>
          <Link href="/complaints/new">
            <Plus className="h-4 w-4" />
            New Complaint
          </Link>
        </Button>
      </div>

      {isPrivileged && (
        <div className="flex items-center gap-2 rounded-xl border border-border bg-muted/30 px-4 py-3 text-sm text-muted-foreground">
          <ShieldAlert className="h-4 w-4 shrink-0" />
          Anonymous complaints are shown as &quot;Anonymous&quot; — submitter identity is never revealed.
        </div>
      )}

      {complaints.length === 0 ? (
        <EmptyState
          icon={<AlertTriangle className="h-7 w-7 text-muted-foreground" />}
          title="No complaints"
          description={isPrivileged ? "No complaints have been raised yet." : "No complaints raised or received."}
          action={
            <Button asChild className="rounded-xl">
              <Link href="/complaints/new">Raise a Complaint</Link>
            </Button>
          }
        />
      ) : (
        <ComplaintsListClient
          initialComplaints={complaints}
          currentUserId={caller.userId}
          isPrivileged={isPrivileged}
        />
      )}
    </div>
  )
}
