// One small spring on rAF, ported from the approved prototype (design/prototype/js/core.js).
// It retargets from its current position and velocity, so an interrupted motion never restarts.

export const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

export interface SpringConfig {
  k: number
  c: number
  m: number
}

/** Tray resize, travel, content shifts: critically damped, 90% at 200 ms, settled by 350 ms, no bounce. */
export const RESIZE: SpringConfig = { k: 380, c: 39, m: 1 }
/** Tray open: stiff, settled in about 200 ms. */
export const OPEN: SpringConfig = { k: 1300, c: 72, m: 1 }

export class Spring {
  x: number
  v = 0
  t: number
  k: number
  c: number
  m: number
  eps: number
  on: ((x: number) => void) | null = null
  private raf = 0
  private last = 0
  private waiting: Array<() => void> = []

  constructor(value = 0, config: SpringConfig & { eps?: number } = { ...RESIZE }) {
    this.x = value
    this.t = value
    this.k = config.k
    this.c = config.c
    this.m = config.m
    this.eps = config.eps ?? 0.02
  }

  /** Jump to a value with no motion. */
  set(value: number) {
    this.x = value
    this.t = value
    this.v = 0
    this.stop()
    this.on?.(value)
  }

  stop() {
    cancelAnimationFrame(this.raf)
    this.raf = 0
    const done = this.waiting
    this.waiting = []
    done.forEach((f) => f())
  }

  /** Move to a target. Resolves when it settles (or is stopped). Reduced motion lands at once. */
  to(target: number, config?: Partial<SpringConfig & { eps: number }>): Promise<void> {
    if (config) Object.assign(this, config)
    this.t = target
    if (reducedMotion()) {
      this.x = target
      this.v = 0
      this.on?.(target)
      this.stop()
      return Promise.resolve()
    }
    return new Promise((resolve) => {
      this.waiting.push(resolve)
      if (!this.raf) {
        this.last = performance.now()
        this.raf = requestAnimationFrame(this.step)
      }
    })
  }

  private step = (now: number) => {
    const dt = Math.min((now - this.last) / 1000, 1 / 30)
    this.last = now
    const h = 1 / 480
    const n = Math.max(1, Math.round(dt / h))
    const hh = dt / n
    for (let i = 0; i < n; i++) {
      const a = (-this.k * (this.x - this.t) - this.c * this.v) / this.m
      this.v += a * hh
      this.x += this.v * hh
    }
    if (Math.abs(this.x - this.t) < this.eps && Math.abs(this.v) < this.eps * 4) {
      this.x = this.t
      this.v = 0
      this.raf = 0
      this.on?.(this.x)
      const done = this.waiting
      this.waiting = []
      done.forEach((f) => f())
      return
    }
    this.on?.(this.x)
    this.raf = requestAnimationFrame(this.step)
  }
}

export const lerp = (a: number, b: number, t: number) => a + (b - a) * t
export const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v))
