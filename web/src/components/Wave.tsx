import { m, useSpring, useTransform, type MotionValue } from 'motion/react'

const BAR_WEIGHTS = [0.45, 0.8, 0.6, 1, 0.7, 0.9, 0.5]

function Bar({ level, weight, index }: { level: MotionValue<number>; weight: number; index: number }) {
  const scaleY = useTransform(level, (v) => Math.min(1, 0.22 + v * weight * 0.85))
  return (
    <m.span style={{ scaleY }} className="block h-4 w-[2.5px] origin-center will-change-transform">
      <i
        className="block size-full rounded-full bg-foreground"
        style={{ animation: `wobble ${520 + index * 70}ms ease-in-out ${index * 60}ms infinite alternate` }}
      />
    </m.span>
  )
}

/**
 * Seven bars driven by an audio level (0..1) held in a MotionValue. The level arrives as a 10 Hz step
 * signal; the spring turns it into continuous motion, and only `transform` changes, outside React.
 */
export function Wave({ level }: { level: MotionValue<number> }) {
  const smooth = useSpring(level, { stiffness: 420, damping: 34, mass: 0.6 })
  return (
    <span className="flex h-4 items-center gap-[2px]" aria-hidden="true">
      {BAR_WEIGHTS.map((weight, i) => (
        <Bar key={i} level={smooth} weight={weight} index={i} />
      ))}
    </span>
  )
}
