import { levelStore } from '@/lib/session'
import { useStore } from '@/lib/store'
import { cn } from '@/lib/utils'

export const METER_MIN = -80
export const METER_MAX = -10

const toFraction = (db: number) => Math.min(1, Math.max(0, (db - METER_MIN) / (METER_MAX - METER_MIN)))

interface LevelMeterProps {
  /** Level in dBFS. */
  level: number
  /** Optional gate threshold tick in dBFS. */
  threshold?: number
  className?: string
}

/** Thin 4px bar with an optional threshold tick. */
export function LevelMeter({ level, threshold, className }: LevelMeterProps) {
  return (
    <div
      role="meter"
      aria-label="Microphone level"
      aria-valuemin={METER_MIN}
      aria-valuemax={METER_MAX}
      aria-valuenow={Math.round(Math.max(METER_MIN, level))}
      className={cn('relative h-1 w-full rounded-full bg-foreground/10', className)}
    >
      <div className="absolute inset-0 overflow-hidden rounded-full">
        <div
          className="h-full origin-left rounded-full bg-foreground transition-transform duration-100 ease-out"
          style={{ transform: `scaleX(${toFraction(level)})` }}
        />
      </div>
      {threshold !== undefined && (
        <div
          className="absolute -top-1 h-3 w-0.5 -translate-x-1/2 rounded-full bg-foreground"
          style={{ left: `${toFraction(threshold) * 100}%` }}
        />
      )}
    </div>
  )
}

/** Meter bound to the live pipeline level while in a room. */
export function LiveLevelMeter({ threshold, className }: { threshold?: number; className?: string }) {
  const level = useStore(levelStore, (s) => s.level)
  return <LevelMeter level={level} threshold={threshold} className={className} />
}
