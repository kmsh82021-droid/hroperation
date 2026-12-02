"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { Trash2, Loader2 } from "lucide-react"

export function DeleteAuditLogButton({ id }: { id: string }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)

  async function handleDelete() {
    setBusy(true)
    try {
      const res = await fetch(`/api/admin/audit?id=${encodeURIComponent(id)}`, {
        method: "DELETE",
      })
      if (res.ok) {
        router.refresh()
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <button
      type="button"
      onClick={handleDelete}
      disabled={busy}
      title="Delete log entry"
      className="p-1.5 rounded-lg text-muted-foreground hover:text-red-500 hover:bg-red-500/10 transition-colors disabled:opacity-50 cursor-pointer"
    >
      {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
    </button>
  )
}

export function ClearAllAuditLogsButton({ disabled }: { disabled?: boolean }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)

  async function handleClearAll() {
    if (!window.confirm("Clear ALL audit logs from Cloudflare D1 & database? This cannot be undone.")) {
      return
    }
    setBusy(true)
    try {
      const res = await fetch("/api/admin/audit?all=true", { method: "DELETE" })
      if (res.ok) {
        router.refresh()
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <button
      type="button"
      onClick={handleClearAll}
      disabled={busy || disabled}
      className="inline-flex items-center gap-1.5 rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2 text-xs font-bold text-red-500 hover:bg-red-500/20 transition-colors disabled:opacity-40 cursor-pointer"
    >
      {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
      <span>Clear All Logs</span>
    </button>
  )
}
