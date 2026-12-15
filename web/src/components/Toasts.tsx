import { AnimatePresence, m } from 'motion/react'
import { useEffect, useState } from 'react'
import { chatStore } from '@/lib/chat'
import { enter, exit } from '@/lib/motion'
import { noticeStore, type Notice } from '@/lib/notices'
import { personColor } from '@/lib/person'
import { cn } from '@/lib/utils'

const SHOW_MS = 3800
const SHOW_ERROR_MS = 6000
const MAX_SHOWN = 3

/** Short messages at the top right, away from the dock. Chat stays quiet while the chat panel is open. */
export function Toasts() {
  const [shown, setShown] = useState<Notice[]>([])

  useEffect(() => {
    let last = noticeStore.get().list.at(-1)?.id ?? 0
    const timers = new Set<number>()
    const off = noticeStore.subscribe(() => {
      const fresh = noticeStore.get().list.filter((n) => n.id > last)
      if (fresh.length === 0) return
      last = fresh[fresh.length - 1].id
      const visible = fresh.filter((n) => !(n.kind === 'chat' && chatStore.get().visible && !document.hidden))
      if (visible.length === 0) return
      setShown((s) => [...s, ...visible].slice(-MAX_SHOWN))
      for (const n of visible) {
        const timer = window.setTimeout(() => {
          timers.delete(timer)
          setShown((s) => s.filter((x) => x.id !== n.id))
        }, n.kind === 'error' ? SHOW_ERROR_MS : SHOW_MS)
        timers.add(timer)
      }
    })
    return () => {
      off()
      timers.forEach((t) => window.clearTimeout(t))
    }
  }, [])

  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed inset-x-3 top-2 z-[60] grid justify-items-center gap-1.5 sm:inset-x-auto sm:right-4 sm:justify-items-end"
    >
      <AnimatePresence initial={false}>
        {shown.map((n) => (
          <m.p
            key={n.id}
            layout="position"
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0, transition: enter }}
            exit={{ opacity: 0, transition: exit }}
            className={cn(
              'pointer-events-auto flex max-w-[min(22rem,100%)] items-center gap-2.5 overflow-hidden rounded-control border bg-raised py-2 pr-3.5 pl-0 text-[13px] leading-snug font-medium shadow-sm',
              n.kind === 'error' && 'text-bad',
            )}
          >
            <span
              aria-hidden="true"
              className="h-5 w-1 shrink-0 rounded-r-full"
              style={{ background: n.kind === 'error' ? 'var(--bad)' : n.kind === 'connection' ? 'var(--warn)' : personColor(n.color ?? 9) }}
            />
            <span className="line-clamp-1 min-w-0 break-words [overflow-wrap:anywhere] sm:line-clamp-2">{n.text}</span>
          </m.p>
        ))}
      </AnimatePresence>
    </div>
  )
}
