import { m, useMotionValue, useReducedMotion, useSpring, type MotionValue } from 'motion/react'
import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react'
import { personColor } from '@/lib/person'
import { cn } from '@/lib/utils'

/** The bar at the left edge while nobody is talking. */
const IDLE_PX = 6
/** Breathing room kept under the text at the end of its fill. */
const PAD_PX = 18

interface PersonTrackProps {
  color: number
  live: boolean
  /** 0..1 voice level. A MotionValue, so level changes never re-render React. */
  level: MotionValue<number>
  children: ReactNode
  className?: string
}

/**
 * The signature of the app: a person's colour is a level meter. Idle it is a thin bar at the left edge; when
 * they talk it floods the track from the left, following their voice. It never shrinks below the text, so the
 * name stays on the colour. Only `transform` changes.
 */
export function PersonTrack({ color, live, level, children, className }: PersonTrackProps) {
  const reduced = useReducedMotion()
  const box = useRef<HTMLSpanElement>(null)
  const text = useRef<HTMLSpanElement>(null)
  const target = useMotionValue(0.02)
  const spring = useSpring(target, { stiffness: 380, damping: 30, mass: 0.7 })
  const measured = useRef({ width: 1, cover: 0 })
  const liveRef = useRef(live)
  liveRef.current = live

  // One place computes the fill: it runs when the size, the talking state or the level changes.
  const update = useRef(() => {})
  update.current = () => {
    const { width, cover } = measured.current
    if (!liveRef.current) return target.set(Math.min(1, IDLE_PX / width))
    const floor = Math.min(1, cover / width)
    target.set(floor + (1 - floor) * Math.min(1, Math.max(0, level.get())))
  }

  useLayoutEffect(() => {
    const measure = () => {
      if (!box.current || !text.current) return
      measured.current = { width: Math.max(1, box.current.clientWidth), cover: text.current.offsetLeft + text.current.offsetWidth + PAD_PX }
      update.current()
      if (reduced) spring.jump(target.get())
    }
    measure()
    const observer = new ResizeObserver(measure)
    if (box.current) observer.observe(box.current)
    if (text.current) observer.observe(text.current)
    return () => observer.disconnect()
  }, [reduced, spring, target])

  useEffect(() => update.current(), [live])
  useEffect(() => level.on('change', () => update.current()), [level])

  return (
    <span ref={box} data-live={live} className={cn('track relative block min-w-0 overflow-hidden', className)}>
      <m.span
        aria-hidden="true"
        className="absolute inset-0 origin-left will-change-transform"
        style={{ background: personColor(color), scaleX: reduced ? target : spring }}
      />
      <span ref={text} className="track-text relative inline-flex max-w-full items-center">
        {children}
      </span>
    </span>
  )
}
