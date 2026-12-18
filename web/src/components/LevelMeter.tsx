import { t } from '@/lib/i18n'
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

/** Rounded bar with an optional threshold tick. */
export function LevelMeter({ level, threshold, className }: LevelMeterProps) {
  return (
    <div
      role="meter"
      aria-label={t('Microphone level')}
      aria-valuemin={METER_MIN}
      aria-valuemax={METER_MAX}
      aria-valuenow={Math.round(Math.max(METER_MIN, level))}
      className={cn('lm', className)}
    >
      <div className="clip">
        <i style={{ transform: `scaleX(${toFraction(level)})` }} />
      </div>
      {threshold !== undefined && <div className="tick" style={{ left: `${toFraction(threshold) * 100}%` }} />}
    </div>
  )
}
