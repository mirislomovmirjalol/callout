import { Check, Copy, Keyboard, MessageSquare, QrCode, Smartphone } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { useUnread } from '@/lib/chat'
import { sessionStore } from '@/lib/session'
import { ROUTE_LABEL, worstRoute } from '@/lib/stats'
import { useStore } from '@/lib/store'
import { sameFields, useSelect } from '@/lib/ui-store'
import { cn } from '@/lib/utils'

/** The connection line: its own component, so it re-renders on connection changes only. */
function ConnectionLine() {
  const info = useSelect(
    sessionStore,
    (s) => {
      const delays = s.peers.map((p) => p.delayMs).filter((d): d is number => d !== null)
      return {
        online: s.socket === 'open',
        locked: s.locked,
        count: s.peers.length + 1,
        route: worstRoute(s.peers.map((p) => p.type)),
        delay: delays.length ? Math.round(Math.max(...delays)) : null,
        channel: s.channels.find((c) => c.id === s.channel)?.name ?? 'channel',
      }
    },
    sameFields,
  )
  const parts = [info.online ? 'Connected' : 'Connecting…']
  if (info.route) parts.push(ROUTE_LABEL[info.route])
  if (info.delay !== null) parts.push(`${info.delay} ms`)
  parts.push(`${info.count} in ${info.channel}`)
  if (info.locked) parts.push('Locked')
  return (
    <p className="flex items-center gap-2 text-[13px] text-muted-foreground">
      <span aria-hidden="true" className={cn('size-2 shrink-0 rounded-full', info.online ? 'bg-ok' : 'animate-pulse bg-warn')} />
      <span className="truncate">{parts.join(' · ')}</span>
    </p>
  )
}

interface RoomHeaderProps {
  onShare: () => void
  onShortcuts: () => void
  /** Medium widths: the chat button that opens the drawer. */
  onChat?: () => void
}

export function RoomHeader({ onShare, onShortcuts, onChat }: RoomHeaderProps) {
  const space = useStore(sessionStore, (s) => s.space)
  const unread = useUnread()
  const [copied, setCopied] = useState(false)
  const timer = useRef(0)
  useEffect(() => () => window.clearTimeout(timer.current), [])

  // One click copies the link; the button confirms in place. The QR and share sheet is the small button next to it.
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(`${location.origin}/r/${space}`)
      setCopied(true)
      window.clearTimeout(timer.current)
      timer.current = window.setTimeout(() => setCopied(false), 1800)
    } catch {
      onShare()
    }
  }

  return (
    <header className="grid shrink-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 border-b px-3 py-3 sm:px-5">
      <h1 className="display truncate text-[2.25rem] sm:text-[2.75rem]" title={space}>
        {space}
      </h1>
      <div className="row-span-1 flex shrink-0 items-center gap-2 sm:row-span-2 sm:col-start-2 sm:row-start-1">
        {onChat && (
          <Button variant="outline" onClick={onChat} className="relative h-11 px-3" aria-label={unread ? `Chat, ${unread} unread` : 'Chat'}>
            <MessageSquare className="size-4" />
            <span className="max-sm:hidden">Chat</span>
            {unread > 0 && (
              <span aria-hidden="true" className="grid min-w-5 place-items-center rounded-full bg-foreground px-1 text-[11px] font-bold text-background tabular-nums">
                {unread > 99 ? '99+' : unread}
              </span>
            )}
          </Button>
        )}
        <button
          type="button"
          onClick={onShortcuts}
          aria-label="Keyboard shortcuts"
          title="Keyboard shortcuts (?)"
          className="hidden size-11 cursor-pointer place-items-center rounded-control text-muted-foreground hover:bg-raised hover:text-foreground sm:[@media(hover:hover)]:grid"
        >
          <Keyboard className="size-[18px]" />
        </button>
        <button
          type="button"
          onClick={() => void import('@/deck/PairTray').then((m) => m.openPairTray())}
          aria-label="Phone deck"
          title="Phone deck: control this PC from your iPhone"
          className="hidden size-11 cursor-pointer place-items-center rounded-control text-muted-foreground hover:bg-raised hover:text-foreground sm:grid"
        >
          <Smartphone className="size-[18px]" />
        </button>
        <Button onClick={copy} className="h-11 px-3 sm:min-w-[8.5rem] sm:px-4" aria-live="polite" aria-label={copied ? 'Copied' : 'Copy invite'}>
          {copied ? <Check /> : <Copy />}
          <span className="max-sm:sr-only">{copied ? 'Copied' : 'Copy invite'}</span>
        </Button>
        <Button variant="outline" onClick={onShare} className="size-11 px-0" aria-label="Show QR code and share options" title="QR code and share">
          <QrCode className="size-[18px]" />
        </Button>
      </div>
      <div className="col-span-2 min-w-0 sm:col-span-1 sm:col-start-1">
        <ConnectionLine />
      </div>
    </header>
  )
}
