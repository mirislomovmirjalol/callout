// Sliding tabs and segmented controls, the Family way: the real buttons sit below in the quiet colour, and an
// identical copy sits above in the active colour, clipped (clip-path) to the active tab. The clip moves on a spring,
// so the label changes colour exactly where the pill's edge passes it.
//
// Two kinds:
//   seg / bar     buttons sized by their content (or sharing the width with `block`); the pill is measured.
//   peek          the tab bar of a phone, a tablet or the iPhone Duo rail: equal cells, icons only, a shape that
//                 never changes when you switch. Hold one (or press and slide along it) and the bar grows to show
//                 every label; keep sliding and the pill follows the finger cell by cell; let go to pick, slide off
//                 the bar to cancel. The pill is placed by CSS alone (--i of --n cells), so growing needs no measuring.
// Styles: ui/tabs.css.
import './tabs.css'
import { useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { select } from '@/lib/app/haptics'
import { cn } from '@/lib/app/utils'

export interface TabItem<T extends string> {
  id: T
  label: ReactNode
  icon?: ReactNode
  /** A red count on the tab (unread messages). Hidden at 0. */
  badge?: number
  /** Accessible name when the label is not plain text. */
  aria?: string
  disabled?: boolean
}

export interface TabsProps<T extends string> {
  items: TabItem<T>[]
  value: T
  onChange: (id: T) => void
  /** Names the group for screen readers. */
  label: string
  /** seg: a quiet track with a raised pill (default). bar: a floating surface and a solid pill. */
  variant?: 'seg' | 'bar'
  orient?: 'h' | 'v'
  size?: 'sm' | 'md' | 'lg'
  /** Fill the width, tabs share it equally. */
  block?: boolean
  /** Icon above the label (tab bars). */
  stacked?: boolean
  /**
   * Icons only, in equal cells; holding shows every label (see the top of this file). Labels must be plain strings:
   * they are the accessible names too.
   */
  peek?: boolean
  /** peek: the size of a cell along the bar, px (without `block`). Default 56. */
  cell?: number
  /** peek, upright: the side the bar grows to when held (away from the screen edge it sits on). Default right. */
  growTo?: 'left' | 'right'
  /** tablist for views, radiogroup for a setting. */
  role?: 'tablist' | 'radiogroup'
  /** id prefix: tab i gets `${idBase}-${id}`, for aria-controls on the panel. */
  idBase?: string
  className?: string
  style?: CSSProperties
}

/** How long a press waits before the bar opens, and how far a press may travel along it before it opens at once. */
const HOLD_MS = 250
const SLIDE_PX = 8

interface Press {
  id: number
  /** Where it started, and where it is now. */
  sx: number
  sy: number
  x: number
  y: number
  timer: number
  held: boolean
}

export function Tabs<T extends string>({ items, value, onChange, label, variant = 'seg', orient = 'h', size, block, stacked, peek, cell = 56, growTo, role = 'tablist', idBase, className, style }: TabsProps<T>) {
  const root = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const active = Math.max(0, items.findIndex((t) => t.id === value))
  const tab = role === 'tablist'
  const v = orient === 'v'
  // peek: the bar is held open, and the cell under the finger (-1: off the bar, nothing will change).
  const [held, setHeld] = useState(false)
  const [hover, setHover] = useState(-1)
  const press = useRef<Press | null>(null)
  const hoverRef = useRef(-1)
  /** A held press ends with a pointerup that the browser may follow with a click: that click is not a tap. */
  const swallow = useRef(0)

  useLayoutEffect(() => {
    const host = root.current
    const row = list.current
    if (!host || !row) return
    let frame = 0
    const ready = () => {
      // The first placement is instant; after that the pill moves.
      if (!host.hasAttribute('data-ready')) frame = requestAnimationFrame(() => host.setAttribute('data-ready', ''))
    }
    if (peek) {
      ready()
      return () => cancelAnimationFrame(frame)
    }
    const place = () => {
      const btn = row.children[active] as HTMLElement | undefined
      if (!btn) return
      const W = row.clientWidth
      const H = row.clientHeight
      const l = btn.offsetLeft
      const t = btn.offsetTop
      const w = btn.offsetWidth
      const h = btn.offsetHeight
      host.style.setProperty('--clip', `inset(${t}px ${Math.max(0, W - l - w)}px ${Math.max(0, H - t - h)}px ${l}px round var(--pr))`)
      host.style.setProperty('--px', `${l}px`)
      host.style.setProperty('--py', `${t}px`)
      host.style.setProperty('--pw', `${w}px`)
      host.style.setProperty('--ph', `${h}px`)
      ready()
    }
    place()
    const ro = new ResizeObserver(place)
    ro.observe(row)
    // A font that arrives late changes the labels' widths: measure again.
    document.fonts?.addEventListener('loadingdone', place)
    for (const c of row.children) ro.observe(c)
    return () => {
      ro.disconnect()
      document.fonts?.removeEventListener('loadingdone', place)
      cancelAnimationFrame(frame)
    }
  }, [active, items.length, orient, peek, block])

  // A press that outlives the component (the bar unmounts mid-hold) leaves no timer behind.
  useLayoutEffect(() => () => window.clearTimeout(press.current?.timer), [])

  /** The cell under a point, or -1 when the point has left the bar (with some room, fingers are wide). */
  const cellAt = (x: number, y: number): number => {
    const row = list.current
    if (!row) return -1
    const r = row.getBoundingClientRect()
    const [along, from, len, across, lo, hi] = v ? [y, r.top, r.height, x, r.left, r.right] : [x, r.left, r.width, y, r.top, r.bottom]
    if (across < lo - 40 || across > hi + 40 || along < from - 16 || along > from + len + 16) return -1
    const i = Math.min(items.length - 1, Math.max(0, Math.floor(((along - from) / len) * items.length)))
    return items[i].disabled ? -1 : i
  }

  const point = (i: number) => {
    if (i === hoverRef.current) return
    hoverRef.current = i
    setHover(i)
    // A light tick for each cell the finger crosses (only where the browser allows it during a move).
    if (i >= 0) select()
  }

  /** Room for the labels: two lines under the icons if one does not fit its cell, or how far an upright bar grows. */
  const measure = () => {
    const host = root.current
    const row = list.current
    if (!host || !row) return
    const labs = [...row.querySelectorAll<HTMLElement>('.ui-tab-lab')]
    if (v) {
      const widest = Math.max(0, ...labs.map((l) => l.scrollWidth))
      host.style.setProperty('--grow', `${Math.ceil(widest) + 16}px`)
    } else {
      const room = (row.firstElementChild as HTMLElement | null)?.clientWidth ?? 0
      host.toggleAttribute('data-wrap', labs.some((l) => l.scrollWidth > room - 4))
    }
  }

  const open = (i: number) => {
    const p = press.current
    if (!p || p.held) return
    window.clearTimeout(p.timer)
    p.held = true
    measure()
    try {
      list.current?.setPointerCapture(p.id)
    } catch {
      // the pointer is already gone
    }
    hoverRef.current = -2
    point(i)
    setHeld(true)
  }

  const end = (pick: boolean) => {
    const p = press.current
    press.current = null
    if (!p) return
    window.clearTimeout(p.timer)
    if (!p.held) return
    swallow.current = performance.now()
    const i = hoverRef.current
    hoverRef.current = -1
    setHeld(false)
    setHover(-1)
    if (pick && i >= 0 && i !== active) {
      select()
      onChange(items[i].id)
    }
  }

  const onPointerDown = (e: PointerEvent) => {
    if (!peek || (e.pointerType === 'mouse' && e.button !== 0)) return
    const i = cellAt(e.clientX, e.clientY)
    window.clearTimeout(press.current?.timer)
    const p: Press = { id: e.pointerId, sx: e.clientX, sy: e.clientY, x: e.clientX, y: e.clientY, held: false, timer: 0 }
    p.timer = window.setTimeout(() => open(cellAt(p.x, p.y) >= 0 ? cellAt(p.x, p.y) : i), HOLD_MS)
    press.current = p
  }
  const onPointerMove = (e: PointerEvent) => {
    const p = press.current
    if (!p || p.id !== e.pointerId) return
    if (!p.held) {
      const along = Math.abs(v ? e.clientY - p.sy : e.clientX - p.sx)
      const across = Math.abs(v ? e.clientX - p.sx : e.clientY - p.sy)
      p.x = e.clientX
      p.y = e.clientY
      // Sliding along the bar opens it at once; a swipe away from it (the home gesture) is not ours.
      if (along > SLIDE_PX && along > across) open(cellAt(e.clientX, e.clientY))
      else if (across > 24) end(false)
      return
    }
    point(cellAt(e.clientX, e.clientY))
  }

  const move = (e: KeyboardEvent, i: number) => {
    const fwd = v ? ['ArrowDown', 'ArrowRight'] : ['ArrowRight', 'ArrowDown']
    const back = v ? ['ArrowUp', 'ArrowLeft'] : ['ArrowLeft', 'ArrowUp']
    let next = -1
    if (fwd.includes(e.key)) next = i + 1
    else if (back.includes(e.key)) next = i - 1
    else if (e.key === 'Home') next = 0
    else if (e.key === 'End') next = items.length - 1
    else return
    e.preventDefault()
    const n = items.length
    for (let k = 0; k < n; k++) {
      const j = (((next + (next < i ? -k : k)) % n) + n) % n
      if (!items[j].disabled) {
        // A tab bar moves the focus and Enter opens the place (each one loads a page); segments follow at once.
        if (!peek) onChange(items[j].id)
        requestAnimationFrame(() => (list.current?.children[j] as HTMLElement | undefined)?.focus())
        return
      }
    }
  }

  const face = (t: TabItem<T>, copy: boolean) =>
    peek ? (
      <>
        <span className="ui-tab-ic">
          {t.icon}
          {!!t.badge && <span className="ui-count">{t.badge > 99 ? '99+' : t.badge}</span>}
        </span>
        <span className="ui-tab-lab">{t.label}</span>
        {!copy && typeof t.label === 'string' && (
          <span className="ui-tip" aria-hidden="true">
            {t.label}
          </span>
        )}
      </>
    ) : (
      <>
        {t.icon}
        <span>{t.label}</span>
        {!copy && !!t.badge && <span className="ui-count">{t.badge > 99 ? '99+' : t.badge}</span>}
      </>
    )

  const lit = peek && held && hover >= 0 ? hover : active
  const vars = peek ? ({ '--n': items.length, '--i': lit, '--cell-px': `${cell}px`, ...style } as CSSProperties) : style

  return (
    <div
      ref={root}
      className={cn('ui-tabs', className)}
      data-variant={variant === 'seg' ? undefined : variant}
      data-orient={v ? 'v' : undefined}
      data-size={size && size !== 'md' ? size : undefined}
      data-block={block || undefined}
      data-stacked={stacked || undefined}
      data-peek={peek || undefined}
      data-held={(peek && held) || undefined}
      data-grow={peek && v ? (growTo ?? 'right') : undefined}
      style={vars}
    >
      <span className="ui-tabs-shadow" aria-hidden="true" />
      <div
        ref={list}
        className="ui-tabs-list"
        role={role}
        aria-label={label}
        aria-orientation={v ? 'vertical' : undefined}
        onPointerDown={peek ? onPointerDown : undefined}
        onPointerMove={peek ? onPointerMove : undefined}
        onPointerUp={peek ? () => end(true) : undefined}
        onPointerCancel={peek ? () => end(false) : undefined}
        onContextMenu={peek ? (e) => e.preventDefault() : undefined}
        onFocusCapture={peek ? measure : undefined}
      >
        {items.map((t, i) => {
          const on = i === active
          return (
            <button
              key={t.id}
              type="button"
              id={idBase ? `${idBase}-${t.id}` : undefined}
              className="ui-tab"
              role={tab ? 'tab' : 'radio'}
              aria-selected={tab ? on : undefined}
              aria-checked={tab ? undefined : on}
              aria-label={t.aria ?? (peek && typeof t.label === 'string' ? t.label : undefined)}
              tabIndex={on ? 0 : -1}
              disabled={t.disabled}
              data-on={(peek && i === lit) || undefined}
              onClick={() => {
                if (on || performance.now() - swallow.current < 400) return
                select()
                onChange(t.id)
              }}
              onKeyDown={(e) => move(e, i)}
            >
              {face(t, false)}
            </button>
          )
        })}
      </div>
      <div className="ui-tabs-hl" aria-hidden="true">
        {items.map((t, i) => (
          <span key={t.id} className="ui-tab" data-on={(peek && i === lit) || undefined}>
            {face(t, true)}
          </span>
        ))}
      </div>
    </div>
  )
}
