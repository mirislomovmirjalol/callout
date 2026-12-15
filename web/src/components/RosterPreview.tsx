import { useMotionValue, useReducedMotion } from 'motion/react'
import { MicOff } from 'lucide-react'
import { useEffect, useState } from 'react'
import { PersonTrack } from '@/components/PersonTrack'
import { cn } from '@/lib/utils'

const PEOPLE = [
  { name: 'Anna', delay: 34, route: 'LAN', muted: false, color: 0 },
  { name: 'Dmitri', delay: 61, route: 'Direct', muted: false, color: 3 },
  { name: 'Sasha', delay: 48, route: 'Direct', muted: true, color: 4 },
  { name: 'You', delay: null, route: '', muted: false, color: 1 },
] as const

// Who has the floor, in order. Index into PEOPLE; -1 is a beat of silence.
const SCRIPT = [0, 0, -1, 1, 1, 1, -1, 3, 3, 0, 1, -1]

function DemoRow({ person, live, big }: { person: (typeof PEOPLE)[number]; live: boolean; big?: boolean }) {
  const reduced = useReducedMotion()
  const level = useMotionValue(0)

  // A made-up voice: two slow waves and a quick one, ten times a second. Written to the MotionValue, not to state.
  useEffect(() => {
    if (!live) return level.set(0)
    if (reduced) return level.set(0.6)
    const tick = () => {
      const t = performance.now() / 1000
      level.set(0.5 + 0.25 * Math.sin(t * 9) + 0.15 * Math.sin(t * 17 + person.color) + 0.1 * Math.sin(t * 3))
    }
    tick()
    const timer = window.setInterval(tick, 90)
    return () => window.clearInterval(timer)
  }, [live, reduced, level, person.color])

  return (
    <li className={cn('flex items-stretch rounded-row border bg-surface', big ? 'min-h-[4.25rem] lg:min-h-[6rem]' : 'min-h-[4.25rem]')}>
      <PersonTrack color={person.color} live={live} level={level} className="flex flex-1 items-center rounded-l-row py-2.5 pl-4">
        <span className="display text-[1.75rem] lg:text-[2.5rem]">{person.name}</span>
        {person.muted && <MicOff className="ml-2 size-4 text-bad" aria-hidden="true" />}
      </PersonTrack>
      <span className="flex shrink-0 items-center gap-3 pr-4 pl-2 text-xs">
        <span className="w-10 text-right text-muted-foreground">{person.route}</span>
        <span className={cn('w-14 text-right font-medium tabular-nums', person.delay === null ? 'text-muted-foreground' : 'text-ok')}>
          {person.delay === null ? '' : `${person.delay} ms`}
        </span>
      </span>
    </li>
  )
}

/** A looping miniature of the room. Whoever speaks floods their row with their colour. */
export function RosterPreview({ className, big }: { className?: string; big?: boolean }) {
  const reduced = useReducedMotion()
  const [step, setStep] = useState(reduced ? 1 : 0)

  useEffect(() => {
    if (reduced) return
    let timer = 0
    const tick = () => {
      if (!document.hidden) setStep((s) => (s + 1) % SCRIPT.length)
      timer = window.setTimeout(tick, 1500)
    }
    timer = window.setTimeout(tick, 900)
    return () => window.clearTimeout(timer)
  }, [reduced])

  const speaker = SCRIPT[step]
  return (
    <div aria-hidden="true" className={cn('select-none', className)}>
      <p className="flex items-center gap-2 pb-3 text-xs text-muted-foreground">
        <span className="size-1.5 rounded-full bg-ok" />
        Connected · LAN · 4 in Team 1
      </p>
      <ul className="grid gap-1.5">
        {PEOPLE.map((p, i) => (
          <DemoRow key={p.name} person={p} live={speaker === i && !p.muted} big={big} />
        ))}
      </ul>
    </div>
  )
}
