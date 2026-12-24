// Sounds tab: tap a tile and the clip plays in the room, from the PC.
import { useRef, type CSSProperties } from 'react'
import { command, deck } from './client'
import { Filled } from './icons'
import { tick } from './util'
import { colorVar, type ObjectColor } from '@/lib/room/identity'
import { useStore } from '@/lib/app/store'

type IconName = Parameters<typeof Filled>[0]['name']
const ICON: Record<string, IconName> = {
  airhorn: 'horn',
  rimshot: 'drum',
  'sad-trombone': 'down',
  ding: 'bell',
  buzzer: 'buzz',
  crickets: 'moon',
  fanfare: 'party',
  boing: 'spring',
}

function Tile({ id, label, tone }: { id: string; label: string; tone: ObjectColor }) {
  const ring = useRef<HTMLSpanElement>(null)
  const play = () => {
    tick()
    command({ action: 'sound', args: { sound: id } })
    // A ring leaves the pad, once per press: it went out.
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches
    ring.current?.animate([{ transform: 'scale(1)', opacity: 0.9 }, { transform: still ? 'scale(1)' : 'scale(1.06)', opacity: 0 }], { duration: 420, easing: 'cubic-bezier(.23,1,.32,1)' })
  }
  return (
    <button type="button" className="stile" data-col={tone} style={{ '--c': colorVar(tone) } as CSSProperties} onClick={play}>
      <span className="sdot">
        <Filled name={ICON[id] ?? 'sounds'} size={30} />
      </span>
      <span>{label}</span>
      <span ref={ring} className="sring" aria-hidden="true" />
    </button>
  )
}

const NONE: never[] = []

export function SoundsPanel() {
  const sounds = useStore(deck, (s) => s.state?.sounds) ?? NONE
  return (
    <>
      <div className="scroll">
        <div className="tiles">
          {sounds.map((s) => (
            <Tile key={s.id} id={s.id} label={s.label} tone={s.color} />
          ))}
        </div>
      </div>
    </>
  )
}
