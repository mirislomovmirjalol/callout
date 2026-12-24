// The room's signature: one smooth white line, drawn live from everybody's voices, scrolling left.
// 24 points a second, flat when quiet, fading out at its left end.
// Keep this file free of app imports.
//
// Cost: it only animates while the line has something on it. Once everybody has been quiet long enough for the
// line to scroll flat, it draws one last flat frame and stops; a cheap 24 Hz check wakes it when someone talks.
// It also stops while the canvas is hidden (display: none, or the page in the background).
import { clamp, reducedMotion } from '@/lib/app/spring'

const N = 170
const PX = 6
const RATE = 24
const STEP = 1000 / RATE
/** Below this every point draws on the same pixel row as zero. */
const FLAT = 0.002

export interface VoiceLineHandle {
  stop(): void
  /** The line's recent shape as an SVG path in the canvas's own pixels, for the echo of a replay. */
  trace(): { d: string; w: number; h: number }
}

/** Draws the line into `canvas`, asking `loudness()` (0..1, everybody's voices together) 24 times a second. */
export function startVoiceLine(cv: HTMLCanvasElement, loudness: () => number): VoiceLineHandle {
  const ctx = cv.getContext('2d')
  if (!ctx) return { stop: () => undefined, trace: () => ({ d: '', w: 0, h: 0 }) }
  // A ring buffer: `head` is the oldest sample. No array shifting, no allocation per frame.
  const hist = new Float32Array(N)
  const xs = new Float32Array(N)
  const ys = new Float32Array(N)
  let head = 0
  let noise = 0
  let prev = 0
  /** Samples since the last non-flat one; the line is flat once this reaches N. */
  let quiet = N
  let acc = 0
  let last = 0
  let raf = 0
  let poll = 0
  let W = 0
  let H = 0
  let dpr = 1
  let shown = true
  let stopped = false

  const at = (i: number) => hist[(head + i) % N]

  const push = (amp: number) => {
    noise = clamp(noise * 0.84 + (Math.random() * 2 - 1) * 0.42, -1, 1)
    prev = prev * 0.6 + amp * noise * 0.4
    if (Math.abs(prev) < FLAT && amp === 0) prev = 0
    hist[head] = prev
    head = (head + 1) % N
    quiet = prev === 0 ? Math.min(N, quiet + 1) : 0
  }

  const size = () => {
    W = cv.clientWidth
    H = cv.clientHeight
    dpr = Math.min(window.devicePixelRatio || 1, 3)
    const w = Math.round(W * dpr)
    const h = Math.round(H * dpr)
    if (w && (cv.width !== w || cv.height !== h)) {
      cv.width = w
      cv.height = h
    }
  }

  const draw = (frac: number) => {
    if (!W) return
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, W, H)
    const base = H - 31
    const amp = Math.round(H * 0.23)
    // Only the points that are on screen (the canvas may be narrower than N * PX).
    let n = 0
    for (let i = 0; i < N; i++) {
      const x = W - (N - 1 - i + frac) * PX
      if (x <= -PX * 2) continue
      const v = (at(Math.max(0, i - 1)) + at(i) * 2 + at(Math.min(N - 1, i + 1))) / 4
      xs[n] = x
      ys[n] = base - v * amp
      n++
    }
    if (n < 2) return
    ctx.beginPath()
    ctx.moveTo(xs[0], ys[0])
    if (quiet >= N) {
      ctx.lineTo(xs[n - 1], ys[n - 1])
    } else {
      for (let i = 0; i < n - 1; i++) {
        const a = Math.max(0, i - 1)
        const d = Math.min(n - 1, i + 2)
        const b = i + 1
        ctx.bezierCurveTo(
          xs[i] + (xs[b] - xs[a]) / 6,
          ys[i] + (ys[b] - ys[a]) / 6,
          xs[b] - (xs[d] - xs[i]) / 6,
          ys[b] - (ys[d] - ys[i]) / 6,
          xs[b],
          ys[b],
        )
      }
    }
    ctx.lineWidth = 2
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.strokeStyle = '#fff'
    ctx.stroke()
    ctx.globalCompositeOperation = 'destination-out'
    const g = ctx.createLinearGradient(0, 0, W * 0.25, 0)
    g.addColorStop(0, 'rgba(0,0,0,1)')
    g.addColorStop(1, 'rgba(0,0,0,0)')
    ctx.fillStyle = g
    ctx.fillRect(0, 0, W * 0.25, H)
    ctx.globalCompositeOperation = 'source-over'
  }

  const loop = (now: number) => {
    raf = 0
    const dt = Math.min(50, now - last)
    last = now
    acc += dt
    while (acc >= STEP) {
      acc -= STEP
      push(loudness())
    }
    if (quiet >= N) {
      // Flat: one still frame, then sleep until somebody talks.
      draw(0)
      sleep()
      return
    }
    draw(reducedMotion() ? 0 : acc / STEP)
    raf = requestAnimationFrame(loop)
  }

  const wake = () => {
    if (raf || stopped || !shown || document.hidden) return
    window.clearInterval(poll)
    poll = 0
    acc = 0
    last = performance.now()
    raf = requestAnimationFrame(loop)
  }

  const sleep = () => {
    if (raf) cancelAnimationFrame(raf)
    raf = 0
    if (poll || stopped || !shown || document.hidden) return
    poll = window.setInterval(() => {
      if (loudness() > 0) wake()
    }, STEP)
  }

  const halt = () => {
    if (raf) cancelAnimationFrame(raf)
    raf = 0
    window.clearInterval(poll)
    poll = 0
  }

  // Size changes and display: none (a zero box) both arrive here; nothing reads layout per frame.
  const ro = new ResizeObserver(() => {
    size()
    shown = W > 0
    if (!shown) return halt()
    draw(0)
    if (quiet >= N) sleep()
    else wake()
  })
  ro.observe(cv)

  const onVisibility = () => {
    if (document.hidden) halt()
    else if (quiet >= N) sleep()
    else wake()
  }
  document.addEventListener('visibilitychange', onVisibility)

  size()
  shown = W > 0
  if (shown) {
    draw(0)
    sleep()
  }

  const trace = () => {
    let peak = 0
    for (let i = 0; i < N; i++) peak = Math.max(peak, Math.abs(hist[i]))
    let d = ''
    for (let i = 0; i < N; i++) {
      const x = W - (N - 1 - i) * PX
      if (x <= -PX * 2) continue
      // Nothing on the line (the talk being replayed has scrolled off): a stand-in wave.
      const v = peak < 0.15 ? Math.sin(i * 0.55) * Math.sin(i * 0.11) * 0.55 : (at(Math.max(0, i - 1)) + at(i) * 2 + at(Math.min(N - 1, i + 1))) / 4
      d += `${d ? 'L' : 'M'}${x} ${(H - 31 - v * Math.round(H * 0.23)).toFixed(1)}`
    }
    return { d, w: W, h: H }
  }

  return {
    trace,
    stop: () => {
      stopped = true
      halt()
      ro.disconnect()
      document.removeEventListener('visibilitychange', onVisibility)
    },
  }
}
