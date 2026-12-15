// Small pieces the phone panels share: person circle, slider, sheet, switch row, segmented control.
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Glyph, Icon } from './icons'
import { Spring } from './spring'
import { select } from '@/lib/haptics'
import { colorOf } from './util'
import { levels } from './client'
import { useStore } from '@/lib/store'

/** A number whose digits roll to the new value (each digit is a strip that slides). */
export function Roll({ value }: { value: number }) {
  const s = String(Math.max(0, Math.round(value)))
  return (
    <span className="roll" aria-hidden="true">
      {[...s].map((d, i) => (
        <span key={`${s.length}-${i}`} className="dg">
          <span className="strip" style={{ transform: `translateY(${-Number(d) * 10}%)` }}>
            {'0123456789'.split('').map((x) => (
              <i key={x}>{x}</i>
            ))}
          </span>
        </span>
      ))}
    </span>
  )
}

export function Circle({ color, size = 84, ring, children, badge }: { color: number; size?: number; ring?: boolean; children?: ReactNode; badge?: ReactNode }) {
  return (
    <span className={`pc${ring ? ' on' : ''}`} style={{ width: size, height: size, ['--c' as string]: colorOf(color) } as CSSProperties}>
      <span className="disc">{children ?? <Glyph index={color} size={Math.round(size * 0.4)} />}</span>
      <span className="ring" />
      {badge}
    </span>
  )
}

/** A circle whose ring follows one slot of the 15 Hz levels frame. */
export function LiveCircle({ slot, ...rest }: { slot: number; color: number; size?: number; badge?: ReactNode }) {
  const on = useStore(levels, (s) => (s.l[slot] ?? 0) > 0)
  return <Circle {...rest} ring={on} />
}

export function Slider({
  label,
  value,
  max = 100,
  suffix = '%',
  onChange,
  onCommit,
}: {
  label: string
  value: number
  max?: number
  suffix?: string
  onChange: (v: number) => void
  onCommit?: (v: number) => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [drag, setDrag] = useState<number | null>(null)
  const shown = drag ?? value
  const from = (clientX: number) => {
    const r = ref.current!.getBoundingClientRect()
    return Math.round(Math.min(1, Math.max(0, (clientX - r.left) / r.width)) * max)
  }
  const f = Math.min(1, Math.max(0, shown / max))
  const text = (
    <>
      <span>{label}</span>
      <span className="pct" aria-hidden="true">
        <Roll value={shown} />
        {suffix}
      </span>
    </>
  )
  return (
    <div
      ref={ref}
      className="slider"
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={Math.round(shown)}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId)
        const v = from(e.clientX)
        setDrag(v)
        onChange(v)
      }}
      onPointerMove={(e) => {
        if (drag === null) return
        const v = from(e.clientX)
        setDrag(v)
        onChange(v)
      }}
      onPointerUp={(e) => {
        if (drag === null) return
        const v = from(e.clientX)
        setDrag(null)
        onChange(v)
        onCommit?.(v)
      }}
      onPointerCancel={() => setDrag(null)}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 10 : 5
        const d = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? step : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -step : 0
        if (!d) return
        e.preventDefault()
        const v = Math.min(max, Math.max(0, Math.round(value + d)))
        onChange(v)
        onCommit?.(v)
      }}
    >
      <div className="s-base">{text}</div>
      <div className="s-fill" style={{ width: `${f * 100}%` }}>
        <div className="s-in">{text}</div>
      </div>
    </div>
  )
}

export function SwitchRow({ label, sub, on, onChange }: { label: string; sub?: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-checked={on} className="row" onClick={() => { select(); onChange(!on) }}>
      <span className="tx">
        {label}
        {sub && <small>{sub}</small>}
      </span>
      <span className="switch" />
    </button>
  )
}

export function Seg<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: Array<{ value: T; label: string }>; onChange: (v: T) => void }) {
  return (
    <div className="seg" role="radiogroup" aria-label={label} style={{ ['--n' as string]: options.length, ['--i' as string]: Math.max(0, options.findIndex((o) => o.value === value)) } as CSSProperties}>
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value} onClick={() => { select(); onChange(o.value) }}>
          {o.label}
        </button>
      ))}
    </div>
  )
}

/** A bottom tray 10 px from the edges. Opens with the design's fast spring, closes accelerating down, and can be dragged away. */
export function Sheet({ open, title, onClose, children }: { open: boolean; title: string; onClose: () => void; children: ReactNode }) {
  const [mounted, setMounted] = useState(open)
  const sheet = useRef<HTMLDivElement>(null)
  const scrim = useRef<HTMLDivElement>(null)
  const spring = useRef<Spring | null>(null)
  const drag = useRef<{ y0: number; ly: number; lt: number; vy: number } | null>(null)

  if (open && !mounted) setMounted(true)

  const apply = (y: number) => {
    const el = sheet.current
    if (!el) return
    el.style.transform = `translateY(${y}px)`
    if (scrim.current) scrim.current.style.opacity = String(Math.max(0, 1 - y / Math.max(1, el.offsetHeight)))
  }

  /** Close animations (sheet and scrim), on the compositor. */
  const closing = useRef<Animation[]>([])

  useEffect(() => {
    const el = sheet.current
    if (!mounted || !el) return
    if (!spring.current) {
      spring.current = new Spring(el.offsetHeight + 40, { k: 1300, c: 72 })
      spring.current.on = apply
    }
    const sp = spring.current
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
    if (open) {
      if (closing.current.length) {
        // Opened again mid-close: carry on from where it is and how fast it moves.
        const read = () => new DOMMatrix(getComputedStyle(el).transform).m42
        const y = read()
        const main = closing.current[0]
        const t = Number(main.currentTime ?? 0)
        main.currentTime = Math.min(140, t + 6)
        const v = (read() - y) / 0.006
        main.currentTime = t
        closing.current.forEach((a) => a.cancel())
        closing.current = []
        sp.stop()
        sp.x = y
        sp.v = v
        apply(y)
      } else if (sp.x === sp.t && sp.t > 0 && !drag.current) sp.set(el.offsetHeight + 40)
      void sp.to(0, { k: 1300, c: 72 })
    } else {
      // Close: 140 ms, accelerating (the one ease-in, it is leaving the screen), transform and opacity only, handed
      // to the compositor. It unmounts when it ends, not when a spring has crept to rest.
      sp.stop()
      const dist = el.offsetHeight + 40
      const y0 = Math.min(sp.x, dist)
      const p0 = Math.max(0, 1 - y0 / Math.max(1, el.offsetHeight))
      const dur = reduce ? 100 : 140
      const main = el.animate(reduce ? [{ opacity: 1 }, { opacity: 0 }] : [{ transform: `translateY(${y0}px)` }, { transform: `translateY(${dist}px)` }], {
        duration: dur,
        easing: 'cubic-bezier(.11,0,.5,0)',
        fill: 'forwards',
      })
      closing.current = [main]
      if (scrim.current) closing.current.push(scrim.current.animate([{ opacity: p0 }, { opacity: 0 }], { duration: dur, easing: 'cubic-bezier(.5,1,.89,1)', fill: 'forwards' }))
      main.onfinish = () => {
        closing.current = []
        spring.current = null
        setMounted(false)
      }
    }
  }, [open, mounted])

  useEffect(() => {
    if (!open) return
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [open, onClose])

  if (!mounted) return null
  return (
    <>
      <div ref={scrim} className="scrim" style={{ pointerEvents: open ? 'auto' : 'none', opacity: 0 }} onClick={onClose} />
      <div
        ref={sheet}
        className="sheet show"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        style={{ transform: 'translateY(110%)' }}
        onPointerDown={(e) => {
          // Drag from the header or from a scrolled-to-top body.
          const body = (e.target as HTMLElement).closest('.sb') as HTMLElement | null
          if ((e.target as HTMLElement).closest('input,button,.slider')) return
          if (body && body.scrollTop > 0) return
          drag.current = { y0: e.clientY, ly: e.clientY, lt: performance.now(), vy: 0 }
          e.currentTarget.setPointerCapture(e.pointerId)
        }}
        onPointerMove={(e) => {
          const d = drag.current
          if (!d || !spring.current) return
          const dy = e.clientY - d.y0
          const now = performance.now()
          d.vy = (e.clientY - d.ly) / Math.max(1, now - d.lt)
          d.ly = e.clientY
          d.lt = now
          // Upward pulls rubber-band, downward follows the finger.
          const y = dy > 0 ? dy : dy / 5
          spring.current.set(y)
        }}
        onPointerUp={() => {
          const d = drag.current
          drag.current = null
          const sp = spring.current
          if (!d || !sp) return
          if (sp.x > 90 || d.vy > 0.6) onClose()
          else void sp.to(0, { k: 1300, c: 72 })
        }}
      >
        <div className="sh">
          <h2 className="h2">{title}</h2>
          <button type="button" className="close" aria-label="Close" onClick={onClose}>
            <Icon name="x" size={18} />
          </button>
        </div>
        <div className="sb">{children}</div>
      </div>
    </>
  )
}
