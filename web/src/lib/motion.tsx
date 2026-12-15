import { LazyMotion, MotionConfig, type Transition } from 'motion/react'
import type { ReactNode } from 'react'

/** Layout animations and shared layoutIds need the max feature set; it loads after first paint. */
const loadFeatures = () => import('./motion-features').then((m) => m.default)

export function MotionProvider({ children }: { children: ReactNode }) {
  return (
    <MotionConfig reducedMotion="user">
      <LazyMotion features={loadFeatures} strict>
        {children}
      </LazyMotion>
    </MotionConfig>
  )
}

/** Strong ease-out: UI entrances and exits. */
export const EASE_OUT = [0.23, 1, 0.32, 1] as const

export const enter: Transition = { duration: 0.24, ease: EASE_OUT }
export const exit: Transition = { duration: 0.14, ease: EASE_OUT }
/** Rows moving to make room: settles fast, never bounces. */
export const move: Transition = { type: 'spring', stiffness: 380, damping: 39, mass: 1 }
/** Small state swaps (icons, chips). */
export const snap: Transition = { type: 'spring', duration: 0.18, bounce: 0 }

/** Icons and labels that swap in place (loading, copied, saved): the blur masks the crossfade. */
export const swapIcon = {
  initial: { opacity: 0, scale: 0.25, filter: 'blur(4px)' },
  animate: { opacity: 1, scale: 1, filter: 'blur(0px)' },
  exit: { opacity: 0, scale: 0.25, filter: 'blur(4px)' },
  transition: snap,
}
