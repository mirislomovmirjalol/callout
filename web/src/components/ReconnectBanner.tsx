import { m } from 'motion/react'
import { enter, exit } from '@/lib/motion'

/** Floats above the page so it never pushes the roster around. Mount it inside an AnimatePresence. */
export function ReconnectBanner() {
  return (
    <m.div
      role="status"
      initial={{ opacity: 0, y: -12 }}
      animate={{ opacity: 1, y: 0, transition: enter }}
      exit={{ opacity: 0, y: -8, transition: exit }}
      className="pointer-events-none fixed inset-x-0 top-0 z-40 flex justify-center px-3 pt-[max(0.75rem,env(safe-area-inset-top))]"
    >
      <div className="pointer-events-auto flex max-w-[26rem] items-center gap-3 rounded-full border bg-card py-2 pr-4 pl-3 text-sm shadow-[0_10px_28px_-14px_rgb(0_0_0/0.35)]">
        <span aria-hidden="true" className="size-2 shrink-0 animate-pulse rounded-full bg-warn" />
        <p className="min-w-0 leading-snug">
          <span className="font-medium">Reconnecting…</span>{' '}
          <span className="text-muted-foreground">Voice that is already connected keeps flowing.</span>
        </p>
      </div>
    </m.div>
  )
}
