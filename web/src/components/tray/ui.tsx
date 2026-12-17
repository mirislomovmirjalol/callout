import { useLayoutEffect, useRef, type ButtonHTMLAttributes, type CSSProperties, type InputHTMLAttributes, type ReactNode, type Ref } from 'react'
import { Icon, type IconName } from '@/components/Icon'
import { clamp, reducedMotion } from '@/lib/spring'
import { select } from '@/lib/haptics'
import { cn } from '@/lib/utils'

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
          {ch === ' ' ? ' ' : ch}
        </span>
      ))}
    </span>
  )
}

/** The main button: a full pill, 48 high. The label morphs when it changes. */
export function Btn({ label, tone, className, small, ...rest }: { label: string; tone?: 'quiet' | 'danger'; small?: boolean } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" aria-label={label} {...rest} className={cn('btn', tone, small && 'sm', className)}>
      <MorphLabel text={label} />
    </button>
  )
}

/* ------------------------------------------------------------------ rolling numbers */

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

/* ------------------------------------------------------------------ 44px pill slider, two-layer label */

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
  className?: string
}

export function PillSlider({ label, value, min = 0, max = 100, step = 5, onChange, detent, detentRange = 5, onCommit, disabled, format, className }: PillSliderProps) {
  const ref = useRef<HTMLDivElement>(null)
  const dragging = useRef(false)
  const frac = (value - min) / (max - min)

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
      className={cn('slider', className)}
      role="slider"
      tabIndex={disabled ? -1 : 0}
      aria-label={label}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      aria-valuetext={format ? undefined : `${value}%`}
      aria-disabled={disabled || undefined}
      data-nodrag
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

/* ------------------------------------------------------------------ rows */

export function Row({ icon, label, value, onClick, chevron = true, disabled, ...rest }: { icon?: IconName; label: string; value?: ReactNode; chevron?: boolean } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" className="row" onClick={onClick} disabled={disabled} {...rest}>
      {icon && <Icon name={icon} />}
      <span>{label}</span>
      {value != null && value !== '' && <span className="v">{value}</span>}
      {chevron && <Icon name="chevr" size={18} />}
    </button>
  )
}

/** A switch row. It is a toggle button, so it announces its name and pressed state. */
export function ToggleRow({ icon, label, hint, on, onChange, disabled }: { icon?: IconName; label: string; hint?: string; on: boolean; onChange: (on: boolean) => void; disabled?: boolean }) {
  return (
    <button type="button" className={cn('row', hint && 'tall')} aria-pressed={on} disabled={disabled} onClick={() => {
        select()
        onChange(!on)
      }}>
      {icon && <Icon name={icon} />}
      {hint ? (
        <span className="tx">
          <span>{label}</span>
          <small>{hint}</small>
        </span>
      ) : (
        <span>{label}</span>
      )}
      <span className="switch" />
    </button>
  )
}

export interface Choice<T extends string | number> {
  id: T
  label: string
  hint?: string
  icon?: IconName
}

/** One choice out of a few, as rows with a tick. */
export function ChoiceList<T extends string | number>({ choices, value, onChange, label }: { choices: Choice<T>[]; value: T; onChange: (id: T) => void; label: string }) {
  return (
    <div className="stack" role="radiogroup" aria-label={label}>
      {choices.map((c) => (
        <button key={c.id} type="button" role="radio" aria-checked={c.id === value} className={cn('row', c.hint && 'tall')} onClick={() => onChange(c.id)}>
          {c.icon && <Icon name={c.icon} />}
          <span className="tx">
            <span>{c.label}</span>
            {c.hint && <small>{c.hint}</small>}
          </span>
          <span className="tick">
            <Icon name="check" size={20} stroke={2} />
          </span>
        </button>
      ))}
    </div>
  )
}

export function Segment<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: Array<{ value: T; label: string }>; onChange: (v: T) => void }) {
  return (
    <div className="seg" role="radiogroup" aria-label={label} style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))`, '--n': options.length, '--i': Math.max(0, options.findIndex((o) => o.value === value)) } as CSSProperties}>
      {options.map((o, i) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          tabIndex={o.value === value ? 0 : -1}
          onClick={() => {
            select()
            onChange(o.value)
          }}
          onKeyDown={(e) => {
            const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0
            if (!step) return
            e.preventDefault()
            const next = options[(i + step + options.length) % options.length]
            onChange(next.value)
            const group = e.currentTarget.parentElement
            requestAnimationFrame(() => group?.querySelectorAll<HTMLButtonElement>('[role="radio"]')[options.indexOf(next)]?.focus())
          }}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

export function TextField({ label, invalid, className, ...rest }: { label: string; invalid?: boolean; ref?: Ref<HTMLInputElement> } & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <div className="field" data-invalid={invalid || undefined}>
      <input type="text" aria-label={label} aria-invalid={invalid || undefined} className={className} {...rest} />
    </div>
  )
}
