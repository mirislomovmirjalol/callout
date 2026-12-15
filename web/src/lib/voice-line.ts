// The room's signature: one smooth white line, drawn live from everybody's voices, scrolling left.
// 24 points a second, flat when quiet, fading out at its left end. Shared by the room header and the phone page.
// Keep this file free of app imports: the phone page loads it on its own.
import { clamp, reducedMotion } from './spring'

const N = 170
const PX = 6
const RATE = 24

/** Draws the line into `canvas`, asking `loudness()` (0..1, everybody's voices together) 24 times a second. Returns a stop function. */
export function startVoiceLine(cv: HTMLCanvasElement, loudness: () => number): () => void {
  const ctx = cv.getContext('2d')
  if (!ctx) return () => undefined
  const hist = new Array<number>(N).fill(0)
  let noise = 0
  let prev = 0
  let acc = 0
  let last = performance.now()
  let raf = 0

  const push = (amp: number) => {
    noise = clamp(noise * 0.84 + (Math.random() * 2 - 1) * 0.42, -1, 1)
    prev = prev * 0.6 + amp * noise * 0.4
    hist.push(prev)
    hist.shift()
  }

  const draw = (frac: number) => {
    const dpr = Math.min(window.devicePixelRatio || 1, 3)
    const W = cv.clientWidth
    const H = cv.clientHeight
    if (!W) return
    if (cv.width !== Math.round(W * dpr)) {
      cv.width = Math.round(W * dpr)
      cv.height = Math.round(H * dpr)
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, W, H)
    const base = H - 31
    const amp = Math.round(H * 0.23)
    const pts: Array<[number, number]> = []
    for (let i = 0; i < N; i++) {
      const v = (hist[Math.max(0, i - 1)] + hist[i] * 2 + hist[Math.min(N - 1, i + 1)]) / 4
      pts.push([W - (N - 1 - i + frac) * PX, base - v * amp])
    }
    const vis = pts.filter((p) => p[0] > -PX * 2)
    if (vis.length < 2) return
    ctx.beginPath()
    ctx.moveTo(vis[0][0], vis[0][1])
    for (let i = 0; i < vis.length - 1; i++) {
      const p0 = vis[Math.max(0, i - 1)]
      const p1 = vis[i]
      const p2 = vis[i + 1]
      const p3 = vis[Math.min(vis.length - 1, i + 2)]
      ctx.bezierCurveTo(p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6, p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6, p2[0], p2[1])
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
    const dt = Math.min(0.05, (now - last) / 1000)
    last = now
    acc += dt
    while (acc >= 1 / RATE) {
      acc -= 1 / RATE
      push(loudness())
    }
    draw(reducedMotion() ? 0 : acc * RATE)
    raf = requestAnimationFrame(loop)
  }
  raf = requestAnimationFrame(loop)
  return () => cancelAnimationFrame(raf)
}
