import { m, useReducedMotion, useSpring, useTransform } from 'motion/react'
import { useEffect } from 'react'

interface TickerProps {
  value: number
  /** Digits after the decimal point. */
  digits?: number
  className?: string
}

/** A number that glides to its new value. It writes straight to the DOM, so it never re-renders React per frame. */
export function Ticker({ value, digits = 0, className }: TickerProps) {
  const reduced = useReducedMotion()
  const spring = useSpring(value, { stiffness: 260, damping: 32, mass: 0.7 })
  const text = useTransform(spring, (v) => v.toFixed(digits))
  useEffect(() => {
    if (reduced) spring.jump(value)
    else spring.set(value)
  }, [value, reduced, spring])
  return <m.span className={className}>{text}</m.span>
}
