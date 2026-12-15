// A small spring on rAF that retargets from its current position and velocity (port of the design prototype's core.js).
export class Spring {
  x: number
  v = 0
  t: number
  k: number
  c: number
  m = 1
  on: ((x: number) => void) | null = null
  private raf = 0
  private last = 0
  private resolvers: Array<() => void> = []

  constructor(value = 0, o: { k?: number; c?: number } = {}) {
    this.x = this.t = value
    this.k = o.k ?? 380
    this.c = o.c ?? 39
  }

  set(v: number) {
    this.x = this.t = v
    this.v = 0
    this.stop()
    this.on?.(v)
  }

  stop() {
    cancelAnimationFrame(this.raf)
    this.raf = 0
    const r = this.resolvers
    this.resolvers = []
    r.forEach((f) => f())
  }

  to(target: number, o?: { k?: number; c?: number }): Promise<void> {
    if (o) Object.assign(this, o)
    this.t = target
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      this.set(target)
      return Promise.resolve()
    }
    return new Promise((res) => {
      this.resolvers.push(res)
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
    if (Math.abs(this.x - this.t) < 0.02 && Math.abs(this.v) < 0.08) {
      this.x = this.t
      this.v = 0
      this.raf = 0
      this.on?.(this.x)
      const r = this.resolvers
      this.resolvers = []
      r.forEach((f) => f())
      return
    }
    this.on?.(this.x)
    this.raf = requestAnimationFrame(this.step)
  }
}

export const RESIZE = { k: 380, c: 39 }
export const OPEN = { k: 1300, c: 72 }
