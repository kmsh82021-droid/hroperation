import { redirect } from "next/navigation"
import { EmptyState } from "@/components/shared/empty-state"
import { Button } from "@/components/ui/button"
import { MessageSquare, Plus } from "lucide-react"
import Link from "next/link"
import { getServerAccessContext } from "@/lib/rbac-server"
import { canManageOrg } from "@/lib/rbac"
import { listFeedbackFromMongo } from "@/lib/feedback-complaints-mongo"
import { FeedbackListClient } from "./feedback-list-client"

export const dynamic = "force-dynamic"

export default async function FeedbackPage() {
  const caller = await getServerAccessContext()
  if (!caller) redirect("/login")

  const isPrivileged = canManageOrg(caller.access.accessLevel)
  const feedbackItems = await listFeedbackFromMongo({
    viewerId: caller.userId,
    isPrivileged,
  }).catch(() => [])

  return (
    <div className="space-y-6 p-4 md:p-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-foreground">Feedback</h1>
          <p className="text-sm text-muted-foreground">
            {isPrivileged
              ? "All staff feedback — visible to Founder, Admin, Director & HR Admin"
              : "Feedback you've given or received"}
          </p>
        </div>
        <Button className="rounded-xl gap-2" asChild>
          <Link href="/feedback/new">
            <Plus className="h-4 w-4" />
            Give Feedback
          </Link>
        </Button>
      </div>

      {feedbackItems.length === 0 ? (
        <EmptyState
          icon={<MessageSquare className="h-7 w-7 text-muted-foreground" />}
          title="No feedback"
          description={isPrivileged ? "No staff feedback has been submitted yet." : "No feedback given or received."}
          action={
            <Button asChild className="rounded-xl">
              <Link href="/feedback/new">Give Feedback</Link>
            </Button>
          }
        />
      ) : (
        <FeedbackListClient
          initialFeedback={feedbackItems}
          currentUserId={caller.userId}
          isPrivileged={isPrivileged}
        />
      )}
    </div>
  )
}
