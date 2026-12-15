import { AnimatePresence, m, type MotionValue } from 'motion/react'
import { ChevronDown, HeadphoneOff, MicOff, Star, VolumeX } from 'lucide-react'
import { useId, useState, type ReactNode } from 'react'
import { Avatar } from '@/components/Avatar'
import { Ticker } from '@/components/Ticker'
import { Wave } from '@/components/Wave'
import { snap } from '@/lib/motion'
import { ROUTE_LABEL, type LinkType } from '@/lib/stats'
import { useRenderProbe } from '@/lib/ui-store'
import { cn } from '@/lib/utils'

/** Mouth-to-ear delay tone: comfortable under 80 ms, noticeable past 150 ms. */
export function delayTone(ms: number): 'ok' | 'warn' | 'bad' {
  return ms < 80 ? 'ok' : ms < 150 ? 'warn' : 'bad'
}

const toneText = { ok: 'text-ok', warn: 'text-warn', bad: 'text-bad' } as const

export function DelayChip({ ms }: { ms: number | null }) {
  if (ms === null) {
    return (
      <span className="w-[4.25rem] shrink-0 text-right text-xs text-muted-foreground/70 tabular-nums" aria-label="Delay not measured yet">
        –
      </span>
    )
  }
  return (
    <span
      className={cn('w-[4.25rem] shrink-0 text-right text-xs font-medium tabular-nums transition-colors duration-300', toneText[delayTone(ms)])}
      title="Estimated delay from their mouth to your ear"
    >
      <span aria-hidden="true">≈ </span>
      <span className="sr-only">About {Math.round(ms)} ms</span>
      <span aria-hidden="true">
        <Ticker value={Math.round(ms)} /> ms
      </span>
    </span>
  )
}

const routeTone: Record<LinkType, string> = {
  lan: 'font-medium text-foreground',
  direct: 'text-muted-foreground',
  relay: 'font-medium text-warn',
}

const routeHint: Record<LinkType, string> = {
  lan: 'Voice stays on your local network',
  direct: 'Voice goes straight to them over the internet',
  relay: 'Voice goes through a relay server, a little slower',
}

/** How the voice reaches this person: LAN, Direct or Relay. Empty (but still taking its space) until connected. */
export function RouteChip({ route }: { route: LinkType | null }) {
  return (
    <span className={cn('w-10 shrink-0 text-right text-xs tabular-nums', route ? routeTone[route] : 'text-muted-foreground/70')} title={route ? routeHint[route] : undefined}>
      {route ? ROUTE_LABEL[route] : ''}
    </span>
  )
}

interface RosterRowProps {
  name: string
  you?: boolean
  muted: boolean
  deafened: boolean
  away?: boolean
  /** The person is on push-to-talk. */
  ptt?: boolean
  speaking: boolean
  /** 0..1, live. A MotionValue so level changes never re-render the row. */
  level: MotionValue<number>
  /** Your own mic is open right now (self row only). */
  transmitting?: boolean
  /** Mouth-to-ear delay; `undefined` hides the chip (self row). */
  delayMs?: number | null
  /** How the voice travels; shown next to the delay for remote rows. */
  route?: LinkType | null
  localMuted?: boolean
  priority?: boolean
  children?: ReactNode
}

export function RosterRow({
  name,
  you,
  muted,
  deafened,
  away,
  ptt,
  speaking,
  level,
  transmitting,
  delayMs,
  route,
  localMuted,
  priority,
  children,
}: RosterRowProps) {
  useRenderProbe('RosterRow')
  const [open, setOpen] = useState(false)
  // Details mount on first open, so closed rows stay cheap while stats tick.
  const [seen, setSeen] = useState(false)
  const panelId = useId()
  const live = speaking && !muted && !deafened && !localMuted
  const silenced = muted || deafened
  const SilencedIcon = deafened ? HeadphoneOff : MicOff

  const notes: string[] = []
  if (you) notes.push('You')
  if (away) notes.push('Away')
  if (ptt) notes.push('Push to talk')
  if (localMuted) notes.push('Muted for you')

  return (
    <div
      className={cn(
        'rounded-xl transition-[background-color,box-shadow] duration-200 ease-out',
        live ? 'bg-card shadow-(--lift-shadow)' : open ? 'bg-card/60' : 'bg-transparent',
      )}
    >
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => {
          setOpen((v) => !v)
          setSeen(true)
        }}
        className="group flex min-h-[3.75rem] w-full cursor-pointer items-center gap-3 rounded-xl px-2.5 py-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
      >
        <span className="relative shrink-0">
          <Avatar name={name} live={live} dim={away && !live} />
          <AnimatePresence initial={false}>
            {you && transmitting && (
              <m.span
                role="img"
                aria-label="Your mic is open"
                initial={{ opacity: 0, scale: 0.4 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.4 }}
                transition={snap}
                className="absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full bg-foreground ring-2 ring-background"
              />
            )}
          </AnimatePresence>
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5">
            <span className="truncate text-[15px] font-medium tracking-[-0.01em]">{name}</span>
            {priority && <Star className="size-3.5 shrink-0 fill-current" aria-label="Priority" role="img" />}
            {localMuted && <VolumeX className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />}
            <AnimatePresence initial={false}>
              {silenced && (
                <m.span
                  key={deafened ? 'deaf' : 'mute'}
                  initial={{ opacity: 0, scale: 0.5 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.5 }}
                  transition={snap}
                  className="inline-flex shrink-0 text-destructive"
                >
                  <SilencedIcon className="size-3.5" aria-label={deafened ? 'Deafened' : 'Muted'} role="img" />
                </m.span>
              )}
            </AnimatePresence>
          </span>
          {notes.length > 0 && <span className="mt-px block truncate text-xs text-muted-foreground">{notes.join(' · ')}</span>}
        </span>
        <AnimatePresence initial={false}>
          {live && (
            <m.span
              key="wave"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.15 }}
              className="shrink-0"
            >
              <Wave level={level} />
            </m.span>
          )}
        </AnimatePresence>
        {delayMs !== undefined && route !== undefined && <RouteChip route={route} />}
        {delayMs !== undefined && <DelayChip ms={delayMs} />}
        <ChevronDown
          aria-hidden="true"
          className={cn(
            'size-3.5 shrink-0 text-muted-foreground/70 transition-[transform,opacity] duration-200 ease-out max-sm:hidden [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 [@media(hover:hover)]:group-focus-visible:opacity-100',
            open && 'rotate-180 [@media(hover:hover)]:opacity-100',
          )}
        />
      </button>

      <div
        id={panelId}
        className={cn(
          'grid transition-[grid-template-rows] duration-200 ease-out',
          open ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]',
        )}
      >
        <div className="overflow-hidden" inert={!open}>
          <div className="grid gap-3.5 px-2.5 pb-4 pl-[3.75rem]">{seen && children}</div>
        </div>
      </div>
    </div>
  )
}
