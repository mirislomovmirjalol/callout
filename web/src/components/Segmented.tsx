import '@/ui/screens/settings.css'
import { Segment } from '@/ui/kit'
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

/** Equal-width radiogroup: a thin wrapper over the kit's sliding Segment. */
export function Segmented<T extends string>({ label, value, options, onChange, className, labelHidden }: SegmentedProps<T>) {
  return (
    <div className={cn('st-sec', className)}>
      {!labelHidden && (
        <span className="ui-label" aria-hidden="true">
          {label}
        </span>
      )}
      <Segment label={label} value={value} options={options} onChange={onChange} />
    </div>
  )
}
