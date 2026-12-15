import { useId, type KeyboardEvent } from 'react'
import { select } from '@/lib/haptics'
import { cn } from '@/lib/utils'

export interface SegmentedOption<T extends string> {
  value: T
  label: string
}

interface SegmentedProps<T extends string> {
  label: string
  value: T
  options: SegmentedOption<T>[]
  onChange: (value: T) => void
  className?: string
  /** Hide the visible label but keep it for assistive tech. */
  labelHidden?: boolean
}

/** Equal-width radiogroup: a tile with the chosen option as a full pill. */
export function Segmented<T extends string>({ label, value, options, onChange, className, labelHidden }: SegmentedProps<T>) {
  const labelId = useId()

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0
    if (step === 0) return
    event.preventDefault()
    const next = options[(index + step + options.length) % options.length]
    onChange(next.value)
    const group = event.currentTarget.parentElement
    window.requestAnimationFrame(() => {
      group?.querySelectorAll<HTMLButtonElement>('[role="radio"]')[options.indexOf(next)]?.focus()
    })
  }

  return (
    <div className={cn(className)}>
      <span id={labelId} className={labelHidden ? 'sr' : 'lbl'} style={labelHidden ? undefined : { display: 'block' }}>
        {label}
      </span>
      <div role="radiogroup" aria-labelledby={labelId} className="seg" style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))`, '--n': options.length, '--i': Math.max(0, options.findIndex((o) => o.value === value)) } as React.CSSProperties}>
        {options.map((option, index) => (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={option.value === value}
            tabIndex={option.value === value ? 0 : -1}
            onClick={() => {
              select()
              onChange(option.value)
            }}
            onKeyDown={(e) => onKeyDown(e, index)}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  )
}
