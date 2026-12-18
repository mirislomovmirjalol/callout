// The kit's React side: every screen builds from these (styles in ui/kit.css). components/tray/ui.tsx re-exports
// them, so older imports keep working. Variants are props that become data attributes; screens add layout only.
import { useEffect, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type CSSProperties, type HTMLAttributes, type InputHTMLAttributes, type ReactNode, type Ref } from 'react'
import { Icon, type IconName } from '@/components/Icon'
import { clamp, reducedMotion } from '@/lib/spring'
import { select } from '@/lib/haptics'
import { cn } from '@/lib/utils'

import { createPortal } from 'react-dom'
import { t } from '@/lib/i18n'
import { Tabs } from './Tabs'

export { Tabs, type TabItem, type TabsProps } from './Tabs'

const OUT = 'cubic-bezier(.23,1,.32,1)'

/* ------------------------------------------------------------------ label morph
   Shared letters stay and slide, the rest fade (Copy link to Copied, Continue to Confirm). */

interface Snapshot {
  text: string
  rects: DOMRect[]
  box: DOMRect | null
}

export function MorphLabel({ text }: { text: string }) {
  const lab = useRef<HTMLSpanElement>(null)
  const prev = useRef<Snapshot | null>(null)

  useLayoutEffect(() => {
    const el = lab.current
    if (!el) return
    const btn = el.parentElement
    const old = prev.current
    const spans = [...el.children] as HTMLElement[]
    const rects = spans.map((s) => s.getBoundingClientRect())
    if (old && old.text !== text && !reducedMotion() && btn && old.box) {
      const before = old.text
      const after = text
      let p = 0
      while (p < before.length && p < after.length && before[p] === after[p]) p++
      let s = 0
      while (s < before.length - p && s < after.length - p && before[before.length - 1 - s] === after[after.length - 1 - s]) s++
      const kept = new Set<number>()
      const slide = (oi: number, ni: number) => {
        kept.add(oi)
        const dx = old.rects[oi].left - rects[ni].left
        if (Math.abs(dx) > 0.5) spans[ni].animate([{ transform: `translateX(${dx}px)` }, { transform: 'none' }], { duration: 280, easing: OUT })
      }
      for (let i = 0; i < p; i++) slide(i, i)
      for (let j = 0; j < s; j++) slide(before.length - 1 - j, after.length - 1 - j)
      spans.forEach((sp, i) => {
        if (i < p || i >= after.length - s) return
        sp.animate([{ opacity: 0 }, { opacity: 0, offset: 0.3 }, { opacity: 1 }], { duration: 260, easing: 'ease-out' })
      })
      for (let i = 0; i < before.length; i++) {
        if (kept.has(i) || before[i] === ' ') continue
        const ghost = document.createElement('span')
        ghost.className = 'ch'
        ghost.textContent = before[i]
        ghost.setAttribute('aria-hidden', 'true')
        ghost.style.cssText = `position:absolute;left:${old.rects[i].left - old.box.left}px;top:${old.rects[i].top - old.box.top}px;pointer-events:none`
        btn.appendChild(ghost)
        ghost.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 160, easing: 'ease-out' }).onfinish = () => ghost.remove()
      }
    }
    prev.current = { text, rects, box: btn ? btn.getBoundingClientRect() : null }
  }, [text])

  return (
    <span ref={lab} className="lab" aria-hidden="true">
      {[...text].map((ch, i) => (
        <span key={i} className="ch">
          {ch === ' ' ? ' ' : ch}
        </span>
      ))}
    </span>
  )
}

/* ------------------------------------------------------------------ buttons */

export type BtnTone = 'primary' | 'quiet' | 'ghost' | 'danger' | 'danger-quiet' | 'color' | 'on-color' | 'glass'

/**
 * The main button: a full pill. Full width unless `small` or `inline`; the label morphs when it changes.
 * tone: primary (white on dark, black on light), quiet (tile), ghost, danger (solid red), danger-quiet (red text),
 * color (fill with the CSS colour `color`, e.g. a room's), on-color (white on a coloured card), glass (on video).
 */
export function Btn({
  label,
  tone,
  small,
  size,
  inline,
  icon,
  color,
  className,
  style,
  ...rest
}: {
  label: string
  tone?: BtnTone
  small?: boolean
  size?: 'lg' | 'md' | 'sm' | 'xs'
  inline?: boolean
  icon?: IconName
  color?: string
} & ButtonHTMLAttributes<HTMLButtonElement>) {
  const sz = size ?? (small ? 'sm' : 'lg')
  return (
    <button
      type="button"
      aria-label={label}
      {...rest}
      className={cn('ui-btn', className)}
      data-tone={tone && tone !== 'primary' ? tone : undefined}
      data-size={sz === 'lg' ? undefined : sz}
      data-block={small || inline ? undefined : ''}
      style={color ? ({ '--c': color, ...style } as CSSProperties) : style}
    >
      {icon && <Icon name={icon} size={sz === 'xs' ? 16 : 18} stroke={2} />}
      <MorphLabel text={label} />
    </button>
  )
}

/** A round icon button with a 44 px hit area. `tip` shows the label on hover (mouse), with an optional key. */
export function IconButton({
  icon,
  label,
  tone,
  size,
  tip,
  kbd,
  iconSize,
  className,
  children,
  ...rest
}: {
  icon?: IconName
  label: string
  tone?: 'tile' | 'plain' | 'surface' | 'glass' | 'primary'
  size?: 'sm' | 'md' | 'lg'
  tip?: boolean
  kbd?: string
  iconSize?: number
  children?: ReactNode
} & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" aria-label={label} {...rest} className={cn('ui-ibtn', className)} data-tone={tone && tone !== 'tile' ? tone : undefined} data-size={size && size !== 'md' ? size : undefined}>
      {icon && <Icon name={icon} size={iconSize ?? (size === 'sm' ? 18 : size === 'lg' ? 24 : 20)} />}
      {children}
      {tip && (
        <span className="ui-tip" aria-hidden="true">
          {label}
          {kbd && <kbd className="ui-kbd">{kbd}</kbd>}
        </span>
      )}
    </button>
  )
}

/* ------------------------------------------------------------------ rolling numbers */

export function Roll({ value }: { value: number }) {
  const s = String(Math.max(0, Math.round(value)))
  return (
    <span className="ui-roll" aria-hidden="true">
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

/* ------------------------------------------------------------------ pill slider, two-layer label */

interface PillSliderProps {
  label: string
  value: number
  min?: number
  max?: number
  step?: number
  onChange: (value: number) => void
  /** Pointer drags stick to this value when they come within `detentRange` of it. */
  detent?: number
  detentRange?: number
  onCommit?: (value: number) => void
  disabled?: boolean
  /** Shown to the right instead of the rolling percent. */
  format?: (value: number) => ReactNode
  /** The fill colour (CSS colour); defaults to your accent. */
  color?: string
  className?: string
}

export function PillSlider({ label, value, min = 0, max = 100, step = 5, onChange, detent, detentRange = 5, onCommit, disabled, format, color, className }: PillSliderProps) {
  const ref = useRef<HTMLDivElement>(null)
  const dragging = useRef(false)
  const frac = clamp((value - min) / (max - min), 0, 1)

  const at = (e: { clientX: number }) => {
    const r = ref.current!.getBoundingClientRect()
    const raw = min + ((e.clientX - r.left) / r.width) * (max - min)
    let next = clamp(Math.round(raw / step) * step, min, max)
    if (detent !== undefined && Math.abs(next - detent) <= detentRange) next = detent
    return next
  }
  const right = format ? (
    <span className="pct">{format(value)}</span>
  ) : (
    <span className="pct">
      <Roll value={value} />
      <b>%</b>
    </span>
  )

  return (
    <div
      ref={ref}
      className={cn('ui-slider', className)}
      role="slider"
      tabIndex={disabled ? -1 : 0}
      aria-label={label}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      aria-valuetext={format ? undefined : `${value}%`}
      aria-disabled={disabled || undefined}
      data-nodrag
      style={color ? ({ '--c': color } as CSSProperties) : undefined}
      onPointerDown={(e) => {
        if (disabled) return
        e.currentTarget.setPointerCapture(e.pointerId)
        dragging.current = true
        onChange(at(e))
      }}
      onPointerMove={(e) => {
        if (dragging.current && e.currentTarget.hasPointerCapture(e.pointerId)) onChange(at(e))
      }}
      onPointerUp={(e) => {
        if (!dragging.current) return
        dragging.current = false
        onCommit?.(at(e))
      }}
      onPointerCancel={() => (dragging.current = false)}
      onKeyDown={(e) => {
        const d = ({ ArrowRight: step, ArrowUp: step, ArrowLeft: -step, ArrowDown: -step, PageUp: step * 2, PageDown: -step * 2 } as Record<string, number>)[e.key]
        if (d !== undefined) {
          e.preventDefault()
          const next = clamp(value + d, min, max)
          onChange(next)
          onCommit?.(next)
        } else if (e.key === 'Home') onChange(min)
        else if (e.key === 'End') onChange(max)
      }}
    >
      <div className="s-base">
        <span>{label}</span>
        {right}
      </div>
      {detent !== undefined && <span className="s-detent" style={{ left: `calc(${((detent - min) / (max - min)) * 100}% - 1px)` }} />}
      <div className="s-fill" style={{ width: `${frac * 100}%` }}>
        <div className="s-in" aria-hidden="true">
          <span>{label}</span>
          {right}
        </div>
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ info */

/**
 * The longer explanation behind a small (i): screens show a few words, this has the rest. A bubble over everything,
 * next to its button; a tap anywhere, Escape or scrolling closes it.
 */
export function Info({ text, about, children, className }: { text?: string; about?: string; children?: ReactNode; className?: string }) {
  const btn = useRef<HTMLButtonElement>(null)
  const pop = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  useLayoutEffect(() => {
    const b = btn.current
    const p = pop.current
    if (!open || !b || !p) return
    const r = b.getBoundingClientRect()
    const w = p.offsetWidth
    const h = p.offsetHeight
    const left = clamp(r.left + r.width / 2 - w / 2, 12, Math.max(12, window.innerWidth - w - 12))
    const above = r.top - h - 6 > 12
    p.style.left = `${left}px`
    p.style.top = `${above ? r.top - h - 6 : Math.min(r.bottom + 6, window.innerHeight - h - 12)}px`
    p.style.transformOrigin = `${r.left + r.width / 2 - left}px ${above ? '100%' : '0'}`
    p.dataset.show = ''
  }, [open])
  useEffect(() => {
    if (!open) return
    const away = (e: Event) => {
      if (e.target instanceof Node && (pop.current?.contains(e.target) || btn.current?.contains(e.target))) return
      setOpen(false)
    }
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      // Only the bubble: the tray under it stays.
      e.stopPropagation()
      e.preventDefault()
      setOpen(false)
    }
    document.addEventListener('pointerdown', away, true)
    document.addEventListener('scroll', away, true)
    window.addEventListener('resize', away)
    window.addEventListener('keydown', key, true)
    return () => {
      document.removeEventListener('pointerdown', away, true)
      document.removeEventListener('scroll', away, true)
      window.removeEventListener('resize', away)
      window.removeEventListener('keydown', key, true)
    }
  }, [open])
  return (
    <>
      <button
        ref={btn}
        type="button"
        className={cn('ui-info', className)}
        aria-label={about ? `${about}: ${t('More info')}` : t('More info')}
        aria-expanded={open}
        onClick={(e) => {
          e.stopPropagation()
          e.preventDefault()
          setOpen((v) => !v)
        }}
      >
        <Icon name="info" size={18} />
      </button>
      {open &&
        createPortal(
          <div ref={pop} className="ui-bubble" role="note" onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}>
            {text}
            {children}
          </div>,
          document.body,
        )}
    </>
  )
}

/* ------------------------------------------------------------------ rows */

/** A coloured square with a white glyph (iOS Settings, Family). `color` is a CSS colour, e.g. var(--blue). */
export function Sq({ icon, color, size, children }: { icon?: IconName; color: string; size?: 'md' | 'lg' | 'xl'; children?: ReactNode }) {
  const px = size === 'xl' ? 28 : size === 'lg' ? 22 : 18
  return (
    <span className="ui-sq" data-size={size && size !== 'md' ? size : undefined} style={{ '--c': color } as CSSProperties} aria-hidden="true">
      {icon && <Icon name={icon} size={px} stroke={2} />}
      {children}
    </span>
  )
}

const lead = (icon: IconName | undefined, tint: string | undefined) => (icon ? tint ? <Sq icon={icon} color={tint} /> : <Icon name={icon} /> : null)

/**
 * A tile row that opens something. `tint` puts the icon in a coloured square. `hint` adds a second line.
 * `tone="danger"` for a destructive action.
 */
export function Row({
  icon,
  tint,
  label,
  hint,
  value,
  onClick,
  chevron = true,
  disabled,
  tone,
  className,
  ...rest
}: { icon?: IconName; tint?: string; label: string; hint?: ReactNode; value?: ReactNode; chevron?: boolean; tone?: 'danger' } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" className={cn('ui-row', className)} data-tone={tone} onClick={onClick} disabled={disabled} {...rest}>
      {lead(icon, tint)}
      {hint ? (
        <span className="tx">
          <span>{label}</span>
          <small>{hint}</small>
        </span>
      ) : (
        <span className="lbl">{label}</span>
      )}
      {value != null && value !== '' && <span className="val">{value}</span>}
      {chevron && <Icon name="chevr" size={18} className="ic chev" />}
    </button>
  )
}

/**
 * A switch row. It is a toggle button, so it announces its name and pressed state. `hint` (what it does) waits behind
 * an info button; `status` (what is happening right now) is a second line.
 */
export function ToggleRow({ icon, tint, label, hint, status, on, onChange, disabled }: { icon?: IconName; tint?: string; label: string; hint?: string; status?: string; on: boolean; onChange: (on: boolean) => void; disabled?: boolean }) {
  const row = (
    <button
      type="button"
      className="ui-row"
      aria-pressed={on}
      disabled={disabled}
      onClick={() => {
        select()
        onChange(!on)
      }}
    >
      {lead(icon, tint)}
      {status ? (
        <span className="tx">
          <span>{label}</span>
          <small>{status}</small>
        </span>
      ) : (
        <span className="lbl">{label}</span>
      )}
      <span className="ui-switch" />
    </button>
  )
  if (!hint) return row
  return (
    <div className="ui-rowi">
      {row}
      <Info text={hint} about={label} />
    </div>
  )
}

export interface Choice<T extends string | number> {
  id: T
  label: string
  hint?: string
  icon?: IconName
  tint?: string
}

/** One choice out of a few, as rows with a tick. */
export function ChoiceList<T extends string | number>({ choices, value, onChange, label }: { choices: Choice<T>[]; value: T; onChange: (id: T) => void; label: string }) {
  return (
    <div className="ui-stack" role="radiogroup" aria-label={label}>
      {choices.map((c) => (
        <button
          key={c.id}
          type="button"
          role="radio"
          aria-checked={c.id === value}
          className="ui-row"
          onClick={() => {
            if (c.id !== value) select()
            onChange(c.id)
          }}
        >
          {lead(c.icon, c.tint)}
          <span className="tx">
            <span>{c.label}</span>
            {c.hint && <small>{c.hint}</small>}
          </span>
          <span className="ui-tick">
            <Icon name="check" size={20} stroke={2.25} />
          </span>
        </button>
      ))}
    </div>
  )
}

/** A segmented control for a setting: the sliding pill of ui/Tabs as a radio group. */
export function Segment<T extends string>({ label, value, options, onChange, size }: { label: string; value: T; options: Array<{ value: T; label: string }>; onChange: (v: T) => void; size?: 'sm' | 'md' | 'lg' }) {
  return <Tabs role="radiogroup" block label={label} value={value} size={size} onChange={onChange} items={options.map((o) => ({ id: o.value, label: o.label }))} />
}

/** A text field: 52 high, your accent ring on focus. */
export function TextField({ label, invalid, pill, className, ...rest }: { label: string; invalid?: boolean; pill?: boolean; ref?: Ref<HTMLInputElement> } & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <div className="ui-field" data-invalid={invalid || undefined} data-pill={pill || undefined}>
      <input type="text" aria-label={label} aria-invalid={invalid || undefined} className={className} {...rest} />
    </div>
  )
}

/* ------------------------------------------------------------------ text and groups */

/** A group with a small label above it. */
export function Section({ label, children, className, ...rest }: { label?: ReactNode; children: ReactNode } & HTMLAttributes<HTMLElement>) {
  return (
    <section className={cn('ui-section', className)} {...rest}>
      {label && <h3 className="ui-label">{label}</h3>}
      {children}
    </section>
  )
}

/** Secondary text. */
export function Note({ children, tone, small, className, ...rest }: { children: ReactNode; tone?: 'bad' | 'good'; small?: boolean } & HTMLAttributes<HTMLParagraphElement>) {
  return (
    <p className={cn('ui-note', className)} data-tone={tone} data-size={small ? 'sm' : undefined} {...rest}>
      {children}
    </p>
  )
}
