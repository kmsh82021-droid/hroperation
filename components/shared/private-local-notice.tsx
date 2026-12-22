'use client'

import { ShieldCheck } from 'lucide-react'
import { PRIVACY_NOTICES } from '@/lib/local-private-store'
import { cn } from '@/lib/utils'

export function PrivateLocalNotice({
  variant,
  className,
}: {
  variant: 'diary' | 'wellness'
  className?: string
}) {
  const notice = PRIVACY_NOTICES[variant]
  const isWellness = variant === 'wellness'

  return (
    <div
      role="note"
      className={cn(
        'flex items-start gap-3 rounded-2xl border px-4 py-3.5 text-xs leading-relaxed',
        isWellness
          ? 'border-emerald-500/30 bg-emerald-500/5 text-emerald-950 dark:text-emerald-200'
          : 'border-sky-500/30 bg-sky-500/5 text-sky-950 dark:text-sky-200',
        className
      )}
    >
      <div
        className={cn(
          'mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg',
          isWellness
            ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
            : 'bg-sky-500/15 text-sky-600 dark:text-sky-400'
        )}
      >
        <ShieldCheck className="h-4 w-4" />
      </div>
      <div className="space-y-0.5">
        <p className="font-semibold text-foreground">{notice.title}</p>
        <p className="text-muted-foreground">{notice.message}</p>
      </div>
    </div>
  )
}
