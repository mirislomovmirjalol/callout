// A QR code as plain square modules in currentColor, for a white plate (SPEC-room-v2, Invite: a darker shade of the
// room colour). No intro, no ripple: it is there to be scanned. The 20 kB encoder loads with it.
import { useEffect, useState } from 'react'

export function QrSquares({ text, label, className }: { text: string; label: string; className?: string }) {
  const [code, setCode] = useState<{ n: number; d: string } | null>(null)
  useEffect(() => {
    let live = true
    void import('@/lib/app/qr').then((m) => {
      if (!live) return
      const q = m.makeQrModules(text)
      let d = ''
      for (let y = 0; y < q.size; y++) for (let x = 0; x < q.size; x++) if (q.dark(x, y)) d += `M${x} ${y}h1v1h-1z`
      setCode({ n: q.size, d })
    })
    return () => {
      live = false
    }
  }, [text])
  return (
    <div className={className} role="img" aria-label={label}>
      {code && (
        <svg viewBox={`0 0 ${code.n} ${code.n}`} shapeRendering="crispEdges" aria-hidden="true">
          <path d={code.d} fill="currentColor" />
        </svg>
      )}
    </div>
  )
}
