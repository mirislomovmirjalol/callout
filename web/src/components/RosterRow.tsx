import { AnimatePresence, m, type MotionValue } from 'motion/react'
import { ChevronDown, HeadphoneOff, MicOff, Star, VolumeX } from 'lucide-react'
import { useId, useState, type ReactNode } from 'react'
import { PersonTrack } from '@/components/PersonTrack'
import { Ticker } from '@/components/Ticker'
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
      <span className="w-[4.25rem] shrink-0 text-right text-xs text-muted-foreground tabular-nums" aria-label="Delay not measured yet">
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
    <span className={cn('w-10 shrink-0 text-right text-xs tabular-nums', route ? routeTone[route] : 'text-muted-foreground')} title={route ? routeHint[route] : undefined}>
      {route ? ROUTE_LABEL[route] : ''}
    </span>
  )
}

interface RosterRowProps {
  name: string
  color: number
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
  color,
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
    <div className={cn('rounded-row border transition-colors duration-200', open ? 'bg-raised' : 'bg-surface')}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => {
          setOpen((v) => !v)
          setSeen(true)
        }}
        className="group flex min-h-[4.25rem] w-full cursor-pointer items-stretch rounded-row text-left"
      >
        <PersonTrack color={color} live={live} level={level} className="flex flex-1 items-center rounded-l-row py-2.5 pl-4">
          <span className="flex min-w-0 flex-col items-start">
            <span className="flex min-w-0 items-center gap-2">
              <span className={cn('display truncate text-[1.75rem]', away && !live && 'opacity-60')}>{name}</span>
              {priority && <Star className="size-4 shrink-0 fill-current" aria-label="Priority" role="img" />}
              {localMuted && <VolumeX className="size-4 shrink-0" aria-hidden="true" />}
              {you && transmitting && !silenced && (
                <span role="img" aria-label="Your mic is open" className="size-2 shrink-0 rounded-full bg-current" />
              )}
            </span>
            {notes.length > 0 && <span className="-mt-0.5 truncate text-xs opacity-80">{notes.join(' · ')}</span>}
          </span>
          {live && <span className="sr-only">, talking</span>}
        </PersonTrack>
        <span className="flex shrink-0 items-center gap-2.5 pr-3 pl-2">
          <AnimatePresence initial={false}>
            {silenced && (
              <m.span
                key={deafened ? 'deaf' : 'mute'}
                initial={{ opacity: 0, scale: 0.6 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.6 }}
                transition={snap}
                className="inline-flex items-center gap-1 rounded-sm bg-bad px-1.5 py-0.5 text-[11px] font-bold text-background"
              >
                <SilencedIcon className="size-3.5" aria-hidden="true" />
                {deafened ? 'Deaf' : 'Muted'}
              </m.span>
            )}
          </AnimatePresence>
          {delayMs !== undefined && route !== undefined && <RouteChip route={route} />}
          {delayMs !== undefined && <DelayChip ms={delayMs} />}
          <ChevronDown
            aria-hidden="true"
            className={cn('size-4 shrink-0 text-muted-foreground transition-transform duration-200 ease-out max-sm:hidden', open && 'rotate-180')}
          />
        </span>
      </button>

      <div id={panelId} className={cn('grid transition-[grid-template-rows] duration-200 ease-out', open ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]')}>
        <div className="overflow-hidden" inert={!open}>
          <div className="grid gap-3.5 px-4 pt-1 pb-4">{seen && children}</div>
        </div>
      </div>
    </div>
  )
}
