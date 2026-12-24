import '@/ui/screens/person.css'
import { useEffect, useRef, type CSSProperties, type ReactNode } from 'react'
import { Glyph, Icon } from '@/components/Icon'
import { personGlyph, type GlyphName } from '@/lib/room/identity'
import type { Level } from '@/lib/call/level'
import { personColor } from '@/lib/room/person'
import { cn } from '@/lib/app/utils'
import tokens from '@shared/tokens.json'

const GRAPHITE_INDEX = 8

interface PersonCircleProps {
  name: string
  /** Teammate colour index from the server. */
  color: number
  size: number
  /** Speaking now: shows the ring. */
  live?: boolean
  /** 0..1 voice level. The gap between circle and ring breathes with it, without re-rendering React. */
  level?: Level
  /** Small badge on the lower right (muted, deafened). */
  badge?: 'muted' | 'deafened' | null
  dim?: boolean
  /** An account's own glyph; without it the glyph comes from the name. */
  glyph?: GlyphName | null
  className?: string
  children?: ReactNode
}

/** A person: a solid circle in their colour with a glyph chosen from their name. Never initials. */
export function PersonCircle({ name, color, size, live, level, badge, dim, glyph, className, children }: PersonCircleProps) {
  const ref = useRef<HTMLSpanElement>(null)

  useEffect(() => {
    const el = ref.current
    if (!el || !level || !live) return
    const apply = () => {
      const base = el.classList.contains('thin') ? 2 : 3
      el.style.setProperty('--gap', `${(base + Math.min(1, Math.max(0, level.get())) * 2).toFixed(2)}px`)
    }
    apply()
    return level.on('change', apply)
  }, [level, live])

  // The badge grows with the circle and is centred on its edge at 45 degrees.
  const b = Math.max(20, Math.round(size * 0.24))
  const off = Math.round(size * 0.1464 - b / 2)
  const index = ((color ?? 0) % tokens.people.length + tokens.people.length) % tokens.people.length
  const style = { '--c': personColor(color), '--obj': personColor(color), width: size, height: size, opacity: dim ? 0.55 : undefined } as CSSProperties
  return (
    <span ref={ref} className={cn('pc', live && 'on', index === GRAPHITE_INDEX && 'graphite', className)} style={style}>
      <span className="rng" aria-hidden="true" />
      <span className="disc">
        <Glyph name={glyph ?? personGlyph(name)} size={Math.round(size * 0.5)} />
      </span>
      {badge && (
        <span className="badge" aria-hidden="true" style={{ width: b, height: b, right: off, bottom: off }}>
          <Icon name={badge === 'deafened' ? 'headphonesoff' : 'micoff'} size={Math.round(b * 0.6)} stroke={2} />
        </span>
      )}
      {children}
    </span>
  )
}
