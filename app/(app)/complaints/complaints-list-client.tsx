"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { Card, CardContent } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { StatusBadge } from "@/components/shared/status-badge"
import { AlertTriangle, CheckCircle2, Clock, XCircle } from "lucide-react"
import { toast } from "sonner"

export interface ComplaintItem {
  complaint_id: string
  submitter_name: string | null
  recipient_id: string
  recipient_name: string
  subject: string
  message: string
  category: string
  severity: string
  is_anonymous: boolean
  status: string
  resolution_note: string | null
  resolved_by_name: string | null
  resolved_at: string | null
  created_at: string
  is_own: boolean
}

const severityColors: Record<string, string> = {
  low: "bg-muted text-muted-foreground",
  medium: "bg-yellow-100 text-yellow-800 dark:bg-yellow-900/30 dark:text-yellow-300",
  high: "bg-orange-100 text-orange-800 dark:bg-orange-900/30 dark:text-orange-300",
  critical: "bg-destructive/10 text-destructive",
}

export function ComplaintsListClient({
  initialComplaints,
  currentUserId,
  isPrivileged,
}: {
  initialComplaints: ComplaintItem[]
  currentUserId: string
  isPrivileged: boolean
}) {
  const router = useRouter()
  const [items, setItems] = useState<ComplaintItem[]>(initialComplaints)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [notes, setNotes] = useState<Record<string, string>>({})

  const handleStatusUpdate = async (
    complaintId: string,
    status: "under_review" | "resolved" | "dismissed"
  ) => {
    setBusyId(complaintId)
    try {
      const res = await fetch("/api/complaints", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          complaint_id: complaintId,
          status,
          resolution_note: notes[complaintId]?.trim() || undefined,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data.success) {
        toast.error(data.error || "Could not update complaint")
        return
      }
      setItems((prev) =>
        prev.map((item) =>
          item.complaint_id === complaintId
            ? {
                ...item,
                status,
                resolution_note: notes[complaintId]?.trim() || item.resolution_note,
              }
            : item
        )
      )
      toast.success(`Complaint ${complaintId} marked ${status.replace("_", " ")}`)
      router.refresh()
    } catch {
      toast.error("Failed to update complaint")
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div className="space-y-3">
      {items.map((c) => {
        const submitterLabel = c.is_anonymous
          ? c.is_own
            ? "You (Anonymous)"
            : "Anonymous"
          : c.is_own
          ? "You"
          : c.submitter_name || "Unknown"
        const isReceived = !isPrivileged && c.recipient_id === currentUserId && !c.is_own
        const canAct = isPrivileged || c.recipient_id === currentUserId
        const isTerminal = c.status === "resolved" || c.status === "dismissed"

        return (
          <Card
            key={c.complaint_id}
            className={`rounded-2xl border-border shadow-sm ${
              isReceived ? "border-l-2 border-l-amber-400" : ""
            }`}
          >
            <CardContent className="p-4 space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3 min-w-0">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-muted">
                    <AlertTriangle className="h-5 w-5 text-muted-foreground" />
                  </div>
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <code className="rounded-md border border-indigo-500/35 bg-indigo-500/10 px-2 py-0.5 text-[11px] font-mono font-bold text-indigo-400">
                        {c.complaint_id}
                      </code>
                      <p className="text-sm font-medium text-foreground">{c.subject}</p>
                      {c.is_anonymous && (
                        <Badge variant="outline" className="text-[10px] rounded-md">
                          Anonymous
                        </Badge>
                      )}
                    </div>
                    <div className="flex items-center gap-2 flex-wrap text-xs text-muted-foreground">
                      <span>
                        From:{" "}
                        <span className={c.is_anonymous ? "italic" : "font-medium"}>
                          {submitterLabel}
                        </span>
                      </span>
                      <span>
                        → To: <span className="font-medium">{c.recipient_name}</span>
                      </span>
                    </div>
                    <div className="flex items-center gap-2 flex-wrap mt-1">
                      <Badge
                        className={`text-[10px] rounded-md capitalize ${
                          severityColors[c.severity] ?? ""
                        }`}
                      >
                        {c.severity}
                      </Badge>
                      <Badge variant="outline" className="text-[10px] rounded-md capitalize">
                        {c.category}
                      </Badge>
                      <span className="text-xs text-muted-foreground">
                        {new Date(c.created_at).toLocaleDateString("en-GB", {
                          day: "numeric",
                          month: "short",
                          year: "numeric",
                        })}
                      </span>
                    </div>
                    {c.message && (
                      <p className="text-xs text-muted-foreground whitespace-pre-wrap mt-1">
                        {c.message}
                      </p>
                    )}
                    {c.resolution_note && (
                      <div className="mt-2 rounded-xl border border-border bg-muted/40 px-3 py-2 text-xs">
                        <span className="font-semibold text-foreground">Resolution Note: </span>
                        <span className="text-muted-foreground">{c.resolution_note}</span>
                      </div>
                    )}
                  </div>
                </div>
                <StatusBadge status={c.status} />
              </div>

              {canAct && !isTerminal && (
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-2 border-t border-border/60">
                  <input
                    type="text"
                    placeholder="Optional resolution note…"
                    value={notes[c.complaint_id] ?? ""}
                    onChange={(e) =>
                      setNotes((prev) => ({ ...prev, [c.complaint_id]: e.target.value }))
                    }
                    className="flex-1 h-8 rounded-xl border border-input bg-background px-3 text-xs text-foreground placeholder:text-muted-foreground"
                  />
                  <div className="flex items-center gap-1.5 shrink-0">
                    {c.status === "submitted" && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busyId === c.complaint_id}
                        onClick={() => handleStatusUpdate(c.complaint_id, "under_review")}
                        className="h-8 rounded-xl text-xs gap-1"
                      >
                        <Clock className="h-3 w-3" /> Review
                      </Button>
                    )}
                    <Button
                      size="sm"
                      disabled={busyId === c.complaint_id}
                      onClick={() => handleStatusUpdate(c.complaint_id, "resolved")}
                      className="h-8 rounded-xl text-xs gap-1 bg-emerald-600 hover:bg-emerald-500 text-white"
                    >
                      <CheckCircle2 className="h-3 w-3" /> Resolve
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={busyId === c.complaint_id}
                      onClick={() => handleStatusUpdate(c.complaint_id, "dismissed")}
                      className="h-8 rounded-xl text-xs gap-1 text-muted-foreground"
                    >
                      <XCircle className="h-3 w-3" /> Dismiss
                    </Button>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        )
      })}
    </div>
  )
}
