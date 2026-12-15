// PC side of the phone deck: a QR code to scan with the iPhone camera, the connected phone, and Disconnect.
// Self-contained: put it inside any tray or dialog. See README.md for the lines that add it as a tray step.
import { useEffect, useMemo, useState } from 'react'
import { disconnectPhones, openDeck, refreshCode, releaseDeck, useDeck } from '@/lib/deck-host'
import { makeQr } from '@/lib/qr'
import { Icon } from './icons'
import './pair.css'

const QUIET = 2

function Qr({ text }: { text: string }) {
  const qr = useMemo(() => makeQr(text), [text])
  const full = qr.size + QUIET * 2
  return (
    <svg role="img" aria-label="QR code that pairs your iPhone" viewBox={`${-QUIET} ${-QUIET} ${full} ${full}`} shapeRendering="crispEdges">
      <rect x={-QUIET} y={-QUIET} width={full} height={full} fill="#fff" />
      <path d={qr.path} fill="#000" />
    </svg>
  )
}

const clock = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

export function PairPanel({ onClose }: { onClose?: () => void }) {
  const d = useDeck()
  const [now, setNow] = useState(() => Date.now())

  // The panel being on screen is what keeps a code alive: ask for one, and ask again when it runs out.
  const paired = d.phones.length
  useEffect(() => {
    // With a phone already connected, a new code waits for "Add another phone".
    if (paired === 0) openDeck()
    return releaseDeck
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(t)
  }, [])
  const left = d.code ? d.expiresAt - now : 0
  const full = d.phones.length >= 2
  useEffect(() => {
    if (d.phase === 'ready' && !d.code && d.phones.length === 0) refreshCode()
  }, [d.phase, d.code, d.phones.length])
  useEffect(() => {
    if (d.code && left <= 0) refreshCode()
  }, [d.code, left])

  const showQr = !full && (d.phones.length === 0 || !!d.code)
  return (
    <div className="dk-pair">
      <h2>Phone deck</h2>
      {onClose && (
        <button type="button" className="dk-x" aria-label="Close" onClick={onClose}>
          <Icon name="x" size={18} />
        </button>
      )}

      {showQr && (
        <>
          <div className={`dk-qr${d.url ? '' : ' wait'}`}>{d.url ? <Qr text={d.url} /> : <span>Getting a code…</span>}</div>
          <p className="dk-cap">Scan with your iPhone camera</p>
          <p className="dk-sm">
            {d.code ? (
              <>
                Code <span className="dk-code">{d.code.slice(0, 4)} {d.code.slice(4)}</span>, works once, expires in {clock(left)}.
              </>
            ) : (
              'The phone controls this PC from the page that opens. It carries no audio.'
            )}
          </p>
        </>
      )}

      {d.phones.length > 0 && (
        <div className="dk-phones">
          {d.phones.map((p) => (
            <div key={p.id} className="dk-phone">
              <span className="dk-led" aria-hidden="true" />
              <span className="tx">
                Phone connected
                <small>Controls this PC</small>
              </span>
            </div>
          ))}
          {!full && (
            <button type="button" className="dk-main" onClick={refreshCode}>
              Add another phone
            </button>
          )}
          <button type="button" className="dk-quiet" onClick={disconnectPhones}>
            {d.phones.length === 1 ? 'Disconnect phone' : 'Disconnect phones'}
          </button>
        </div>
      )}
    </div>
  )
}
