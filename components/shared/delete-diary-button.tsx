'use client'

import { Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { toast } from 'sonner'
import { useRouter } from 'next/navigation'
import { deleteLocalDiaryEntry } from '@/lib/local-private-store'

export function DeleteDiaryButton({
  id,
  userId,
  onDeleted,
  redirectToList = false,
}: {
  id: string
  userId?: string | null
  onDeleted?: (deletedId: string) => void
  redirectToList?: boolean
}) {
  const router = useRouter()

  return (
    <Button
      variant="ghost"
      size="icon"
      className="h-8 w-8 text-muted-foreground hover:text-destructive hover:bg-destructive/10 -mt-1 -mr-1"
      onClick={() => {
        if (!confirm('Are you sure you want to delete this local diary entry?')) return
        const ok = deleteLocalDiaryEntry(userId, id)
        if (ok) {
          toast.success('Entry deleted from local browser storage')
          onDeleted?.(id)
          if (redirectToList) router.push('/diary')
        } else {
          toast.error('Could not delete entry from browser storage')
        }
      }}
    >
      <Trash2 className="h-4 w-4" />
    </Button>
  )
}
