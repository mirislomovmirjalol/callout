// Sounds tab: tap a tile and the clip plays in the room, from the PC.
import { useRef, type CSSProperties } from 'react'
import { command, deck } from './client'
import { Filled } from './icons'
import { tick } from './util'
import { colorVar, type ObjectColor } from '@/lib/identity'
import { useStore } from '@/lib/store'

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

function Tile({ id, label, i, tone }: { id: string; label: string; i: number; tone: ObjectColor }) {
  const ref = useRef<HTMLButtonElement>(null)
  const color = colorVar(tone)
  const play = (e: React.MouseEvent) => {
    tick()
    command({ action: 'sound', args: { sound: id } })
    const el = ref.current
    if (!el || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const r = el.getBoundingClientRect()
    const dot = document.createElement('span')
    dot.className = 'ripple'
    dot.style.cssText = `left:${e.clientX - r.left}px;top:${e.clientY - r.top}px;width:${r.width * 2.2}px;height:${r.width * 2.2}px;--rc:${color}`
    el.appendChild(dot)
    dot.animate([{ transform: 'translate(-50%,-50%) scale(0)', opacity: 0.3 }, { transform: 'translate(-50%,-50%) scale(1)', opacity: 0 }], { duration: 520, easing: 'cubic-bezier(.23,1,.32,1)' }).onfinish = () => dot.remove()
  }
  return (
    <button ref={ref} type="button" className="stile" style={{ ['--i' as string]: i } as CSSProperties} onClick={play}>
      <span className="sdot" style={{ background: color, ['--obj' as string]: color } as CSSProperties}>
        <Filled name={ICON[id] ?? 'sounds'} size={24} />
      </span>
      {label}
    </button>
  )
}

const NONE: never[] = []

export function SoundsPanel() {
  const sounds = useStore(deck, (s) => s.state?.sounds) ?? NONE
  return (
    <>
      <h1 className="h1">Sounds</h1>
      <div className="scroll">
        <div className="tiles">
          {sounds.map((s, i) => (
            <Tile key={s.id} id={s.id} label={s.label} i={i} tone={s.color} />
          ))}
        </div>
        <p className="note" style={{ marginTop: 16, padding: '0 4px' }}>
          Plays for everyone in your room. Anyone can mute your sounds for themselves.
        </p>
      </div>
    </>
  )
}
