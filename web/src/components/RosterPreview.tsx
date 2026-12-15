import { m, useReducedMotion } from 'motion/react'
import { MicOff } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Avatar } from '@/components/Avatar'
import { move } from '@/lib/motion'
import { cn } from '@/lib/utils'

const PEOPLE = [
  { name: 'Anna', delay: 34, route: 'LAN', muted: false },
  { name: 'Dmitri', delay: 61, route: 'Direct', muted: false },
  { name: 'Sasha', delay: 48, route: 'Direct', muted: true },
  { name: 'You', delay: null, route: '', muted: false },
] as const

// Who has the floor, in order. Index into PEOPLE; -1 is a beat of silence.
const SCRIPT = [0, 0, -1, 1, 1, 1, -1, 3, 3, 0, 1, -1]

const BARS = [0.5, 0.85, 0.6, 1, 0.7, 0.9, 0.55]

/** A decorative, looping miniature of the room: whoever speaks lifts into a card. Pure CSS motion, paused offscreen. */
export function RosterPreview({ className }: { className?: string }) {
  const reduced = useReducedMotion()
  const [step, setStep] = useState(0)

  useEffect(() => {
    if (reduced) return
    let timer = 0
    const tick = () => {
      if (!document.hidden) setStep((s) => (s + 1) % SCRIPT.length)
      timer = window.setTimeout(tick, 1500)
    }
    timer = window.setTimeout(tick, 1100)
    return () => window.clearTimeout(timer)
  }, [reduced])

  const speaker = SCRIPT[step]
  return (
    <div aria-hidden="true" className={cn('select-none', className)}>
      <div className="flex items-baseline justify-between px-3 pb-2.5 text-xs text-muted-foreground">
        <span className="flex items-center gap-2">
          <span className="size-1.5 rounded-full bg-ok" />
          Connected · LAN · 4 in Team 1
        </span>
        <span>preview</span>
      </div>
      <ul className="flex flex-col gap-0.5 rounded-2xl border bg-card/40 p-1.5">
        {PEOPLE.map((p, i) => {
          const live = speaker === i && !p.muted
          return (
            <m.li
              key={p.name}
              layout="position"
              transition={move}
              className={cn(
                'flex min-h-[3.5rem] items-center gap-3 rounded-xl px-2.5 py-2 transition-[background-color,box-shadow] duration-200 ease-out',
                live ? 'bg-card shadow-(--lift-shadow)' : 'bg-transparent',
              )}
            >
              <Avatar name={p.name} live={live} />
              <span className="flex min-w-0 flex-1 items-center gap-1.5 text-[15px] font-medium tracking-[-0.01em]">
                {p.name}
                {p.muted && <MicOff className="size-3.5 text-destructive" />}
              </span>
              <span className={cn('flex h-4 items-center gap-[2px] transition-opacity duration-150', live ? 'opacity-100' : 'opacity-0')}>
                {BARS.map((w, b) => (
                  <i
                    key={b}
                    className="block w-[2.5px] origin-center rounded-full bg-foreground"
                    style={{ height: `${5 + w * 11}px`, animation: `wobble ${380 + b * 60}ms ease-in-out ${b * 45}ms infinite alternate` }}
                  />
                ))}
              </span>
              <span className="w-10 text-right text-xs text-muted-foreground">{p.route}</span>
              <span className={cn('w-14 text-right text-xs font-medium tabular-nums', p.delay === null ? 'text-muted-foreground/70' : 'text-ok')}>
                {p.delay === null ? '' : `≈ ${p.delay} ms`}
              </span>
            </m.li>
          )
        })}
      </ul>
    </div>
  )
}
