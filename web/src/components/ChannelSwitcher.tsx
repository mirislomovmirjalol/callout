import { LayoutGroup, m } from 'motion/react'
import { useEffect, useRef } from 'react'
import { CHANNEL_CAPACITY, type ChannelNavProps } from '@/components/ChannelList'
import { NewChannel } from '@/components/NewChannel'
import { move } from '@/lib/motion'
import { cn } from '@/lib/utils'

/** Narrow layout: one scrolling row of channel chips above the roster. */
export function ChannelSwitcher({ channels, current, canMove, onMove, onCreate }: ChannelNavProps) {
  const activeRef = useRef<HTMLButtonElement>(null)
  const first = useRef(true)

  // Keep the active chip in view after a move, but never shift the row on first paint.
  useEffect(() => {
    if (first.current) {
      first.current = false
      return
    }
    activeRef.current?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' })
  }, [current])

  return (
    <nav aria-label="Channels" className="-mx-3 mb-2">
      <LayoutGroup id="channel-chips">
      <div className="no-scrollbar flex gap-1.5 overflow-x-auto px-3 py-1 [mask-image:linear-gradient(to_right,#000_calc(100%-28px),transparent)]">
        {channels.map((channel, index) => {
          const active = channel.id === current
          const full = channel.members.length >= CHANNEL_CAPACITY && !active
          return (
            <button
              key={channel.id}
              ref={active ? activeRef : undefined}
              type="button"
              disabled={active || full || !canMove}
              aria-current={active ? 'true' : undefined}
              aria-keyshortcuts={index < 9 ? String(index + 1) : undefined}
              onClick={() => onMove(channel.id)}
              className={cn(
                'relative isolate inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-3.5 text-[13px] font-medium whitespace-nowrap transition-[background-color,color,border-color,transform] duration-150 ease-out outline-none focus-visible:ring-2 focus-visible:ring-ring/40 enabled:active:scale-[0.97]',
                active
                  ? 'cursor-default border-foreground text-background'
                  : 'border-input text-foreground enabled:hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50',
              )}
            >
              {active && (
                <m.span layoutId="chip-active" transition={move} aria-hidden="true" className="absolute -inset-px -z-10 rounded-full bg-foreground" />
              )}
              {channel.name}
              {channel.members.length > 0 && (
                <span className={cn('text-xs tabular-nums', active ? 'text-background/70' : 'text-muted-foreground')}>
                  {channel.members.length}
                </span>
              )}
            </button>
          )
        })}
        <NewChannelSlot count={channels.length} supported={canMove} onCreate={onCreate} />
      </div>
      </LayoutGroup>
    </nav>
  )
}

function NewChannelSlot(props: { count: number; supported: boolean; onCreate: (name: string) => void }) {
  return <NewChannel {...props} variant="chip" />
}
