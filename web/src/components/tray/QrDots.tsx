import { useEffect, useRef, useState } from 'react'
import type { QrModules } from '@/lib/app/qr'
import { reducedMotion } from '@/lib/app/spring'
import '@/ui/screens/trays.css'

const OUT = 'cubic-bezier(.23,1,.32,1)'
const inFinder = (x: number, y: number, n: number) => (x < 7 && y < 7) || (x >= n - 7 && y < 7) || (x < 7 && y >= n - 7)

/** A QR code drawn with round dots. Clicking sends a ripple through it; opening sends a wave in. Always dark on white. */
export function QrDots(props: { text: string; color: string; label: string; intro?: boolean }) {
  // The encoder is 20 kB and only the Invite and Phone steps want it, so it loads when one of them opens.
  const [qr, setQr] = useState<QrModules | null>(null)
  const { text } = props
  useEffect(() => {
    let live = true
    void import('@/lib/app/qr').then((m) => live && setQr(m.makeQrModules(text)))
    return () => {
      live = false
    }
  }, [text])
  if (!qr) return <div className="tr-qr" data-wait aria-hidden="true" />
  return <QrView qr={qr} {...props} />
}

function QrView({ qr, color, label, intro }: { qr: QrModules; color: string; label: string; intro?: boolean }) {
  const svg = useRef<SVGSVGElement>(null)
  const n = qr.size
  const dots: Array<[number, number]> = []
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (qr.dark(x, y) && !inFinder(x, y, n)) dots.push([x, y])

  const wave = (cx: number, cy: number, kind: 'in' | 'ripple') => {
    if (reducedMotion() || !svg.current) return
    svg.current.querySelectorAll<SVGElement>('[data-x]').forEach((c) => {
      const x = Number(c.dataset.x)
      const y = Number(c.dataset.y)
      const d = Math.hypot(x - cx, y - cy)
      const group = c.tagName === 'g'
      c.style.transformBox = group ? 'view-box' : 'fill-box'
      c.style.transformOrigin = group ? `${x + 0.5}px ${y + 0.5}px` : 'center'
      c.animate(
        kind === 'in'
          ? [
              { transform: 'scale(.3)', opacity: 0 },
              { transform: 'scale(1)', opacity: 1 },
            ]
          : [{ transform: 'scale(1)' }, { transform: 'scale(1.55)', offset: 0.35 }, { transform: 'scale(1)' }],
        { duration: 520, delay: d * (kind === 'in' ? 12 : 16), easing: OUT, fill: 'backwards' },
      )
    })
  }

  useEffect(() => {
    if (!intro) return
    const id = requestAnimationFrame(() => wave(n / 2, n / 2, 'in'))
    return () => cancelAnimationFrame(id)
    // once, when the tray opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const finder = (x: number, y: number) => (
    <g key={`${x}-${y}`} data-x={x + 3} data-y={y + 3}>
      <rect x={x + 0.5} y={y + 0.5} width="6" height="6" rx="2.1" fill="none" stroke={color} strokeWidth="1" />
      <rect x={x + 2} y={y + 2} width="3" height="3" rx="1.1" />
    </g>
  )

  return (
    <button
      type="button"
      className="tr-qr"
      style={{ padding: `${(400 / (n + 8)).toFixed(2)}%` }}
      aria-label={`${label}. Tap to send a ripple through it`}
      onClick={(e) => {
        const r = svg.current?.getBoundingClientRect()
        if (r) wave(((e.clientX - r.left) / r.width) * n, ((e.clientY - r.top) / r.height) * n, 'ripple')
      }}
    >
      <svg ref={svg} viewBox={`0 0 ${n} ${n}`} fill={color} role="img" aria-label={label}>
        {dots.map(([x, y]) => (
          <circle key={`${x}-${y}`} cx={x + 0.5} cy={y + 0.5} r=".445" data-x={x} data-y={y} />
        ))}
        {finder(0, 0)}
        {finder(n - 7, 0)}
        {finder(0, n - 7)}
      </svg>
    </button>
  )
}
