import { useMemo } from 'react'
import { makeQr } from '@/lib/qr'

const QUIET = 2

/** QR code, always dark on white so phone cameras read it in either theme. */
export function QrTile({ text, label, className }: { text: string; label: string; className?: string }) {
  const qr = useMemo(() => makeQr(text), [text])
  const full = qr.size + QUIET * 2
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`${-QUIET} ${-QUIET} ${full} ${full}`}
      shapeRendering="crispEdges"
      className={className}
    >
      <rect x={-QUIET} y={-QUIET} width={full} height={full} fill="#ffffff" />
      <path d={qr.path} fill="#141414" />
    </svg>
  )
}
