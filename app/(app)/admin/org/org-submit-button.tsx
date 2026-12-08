"use client"

import { useFormStatus } from "react-dom"
import { Loader2, Plus } from "lucide-react"
import { Button } from "@/components/ui/button"

export function OrgAddButton({ label = "Add" }: { label?: string }) {
  const { pending } = useFormStatus()
  return (
    <Button
      type="submit"
      size="sm"
      disabled={pending}
      className="rounded-xl gap-1.5 shrink-0 min-w-[82px]"
    >
      {pending ? (
        <>
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          Processing...
        </>
      ) : (
        <>
          <Plus className="h-3.5 w-3.5" />
          {label}
        </>
      )}
    </Button>
  )
}
