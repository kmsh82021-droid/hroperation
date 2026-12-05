"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { Card, CardContent } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { StatusBadge } from "@/components/shared/status-badge"
import { Check, MessageSquare } from "lucide-react"
import { toast } from "sonner"

export interface FeedbackItem {
  feedback_id: string
  submitter_id: string
  submitter_name: string
  recipient_id: string
  recipient_name: string
  subject: string
  message: string
  category: string
  status: string
  acknowledged_at: string | null
  created_at: string
  is_own: boolean
}

export function FeedbackListClient({
  initialFeedback,
  currentUserId,
  isPrivileged,
}: {
  initialFeedback: FeedbackItem[]
  currentUserId: string
  isPrivileged: boolean
}) {
  const router = useRouter()
  const [items, setItems] = useState<FeedbackItem[]>(initialFeedback)
  const [busyId, setBusyId] = useState<string | null>(null)

  const handleAcknowledge = async (feedbackId: string) => {
    setBusyId(feedbackId)
    try {
      const res = await fetch("/api/feedback", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ feedback_id: feedbackId }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data.success) {
        toast.error(data.error || "Could not acknowledge feedback")
        return
      }
      setItems((prev) =>
        prev.map((item) =>
          item.feedback_id === feedbackId ? { ...item, status: "acknowledged" } : item
        )
      )
      toast.success(`Feedback ${feedbackId} acknowledged`)
      router.refresh()
    } catch {
      toast.error("Failed to acknowledge feedback")
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div className="space-y-3">
      {items.map((f) => {
        const submitterName = f.is_own ? "You" : f.submitter_name || "Unknown"
        const isReceived = !isPrivileged && f.recipient_id === currentUserId && !f.is_own
        const canAcknowledge =
          f.status !== "acknowledged" && (isPrivileged || f.recipient_id === currentUserId)

        return (
          <Card
            key={f.feedback_id}
            className={`rounded-2xl border-border shadow-sm ${
              isReceived ? "border-l-2 border-l-blue-400" : ""
            }`}
          >
            <CardContent className="p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3 min-w-0">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-muted">
                    <MessageSquare className="h-4 w-4 text-muted-foreground" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <code className="rounded-md border border-indigo-500/35 bg-indigo-500/10 px-2 py-0.5 text-[11px] font-mono font-bold text-indigo-400">
                        {f.feedback_id}
                      </code>
                      <p className="text-sm font-medium text-foreground">{f.subject}</p>
                    </div>
                    <div className="flex items-center gap-2 flex-wrap text-xs text-muted-foreground mt-0.5">
                      <span>
                        From: <span className="font-medium">{submitterName}</span>
                      </span>
                      <span>
                        → To: <span className="font-medium">{f.recipient_name}</span>
                      </span>
                    </div>
                    <div className="flex items-center gap-2 mt-1">
                      <Badge variant="outline" className="text-[10px] rounded-md capitalize">
                        {f.category?.replace("_", " ") ?? "General"}
                      </Badge>
                    </div>
                    <p className="text-xs text-muted-foreground whitespace-pre-wrap mt-1">
                      {f.message}
                    </p>
                    <p className="text-xs text-muted-foreground mt-1">
                      {new Date(f.created_at).toLocaleDateString("en-GB", {
                        day: "numeric",
                        month: "short",
                        year: "numeric",
                      })}
                    </p>
                  </div>
                </div>
                <div className="flex flex-col items-end gap-2 shrink-0">
                  <StatusBadge status={f.status ?? "submitted"} />
                  {canAcknowledge && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busyId === f.feedback_id}
                      onClick={() => handleAcknowledge(f.feedback_id)}
                      className="h-7 rounded-xl text-[11px] gap-1"
                    >
                      <Check className="h-3 w-3" /> Acknowledge
                    </Button>
                  )}
                </div>
              </div>
            </CardContent>
          </Card>
        )
      })}
    </div>
  )
}
