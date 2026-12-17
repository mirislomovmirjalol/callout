// PC side of the phone deck, as the "Phone" step of the app's tray: a QR code to scan with the iPhone camera, the
// connected phone, and Disconnect. It draws only the body; the tray brings the title, the close button and the springs.
import { useEffect, useState } from 'react'
import { Icon } from '@/components/Icon'
import { QrDots } from '@/components/tray/QrDots'
import { Btn } from '@/components/tray/ui'
import { openDeckTab } from '@/lib/deck-local'
import { disconnectPhones, openDeck, refreshCode, releaseDeck, useDeck } from '@/lib/deck-host'
import { colorVar } from '@/lib/identity'
import { sessionStore } from '@/lib/session-state'
import { useRoomLook } from '@/lib/recent'
import { useStore } from '@/lib/store'

const clock = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

export function PairPanel() {
  const d = useDeck()
  // Deck tabs of this browser are not phones: they do not show here and do not use up the two places.
  const remote = d.phones.filter((p) => !p.local)
  const phase = useStore(sessionStore, (s) => s.phase)
  const space = useStore(sessionStore, (s) => s.space)
  const look = useRoomLook(space)
  const color = look.color === 'graphite' ? 'violet' : look.color === 'gold' ? 'graphite' : look.color
  const [now, setNow] = useState(() => Date.now())
  const inRoom = phase === 'room'

  // The panel being on screen is what keeps a code alive: ask for one, and ask again when it runs out.
  const paired = remote.length
  useEffect(() => {
    // With a phone already connected, a new code waits for "Add another phone".
    if (inRoom && paired === 0) openDeck()
    return releaseDeck
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inRoom])
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(t)
  }, [])
  const left = d.code ? d.expiresAt - now : 0
  const full = remote.length >= 2
  useEffect(() => {
    if (inRoom && d.phase === 'ready' && !d.code && remote.length === 0) refreshCode()
  }, [inRoom, d.phase, d.code, remote.length])
  useEffect(() => {
    if (d.code && left <= 0) refreshCode()
  }, [d.code, left])

  if (!inRoom) {
    return (
      <p className="note" style={{ margin: '0 4px 4px', textAlign: 'center' }}>
        Join a room first. Your phone then controls that room from this PC: mute, deafen, sounds and chat. It carries no audio.
      </p>
    )
  }

  const showQr = !full && (remote.length === 0 || !!d.code)
  return (
    <div className="dk-pair">
      {showQr && (
        <>
          {d.url ? (
            <QrDots text={d.url} color={colorVar(color)} label="QR code that pairs your iPhone" intro />
          ) : (
            <div className="qr dk-wait">
              <span className="note">Getting a code</span>
            </div>
          )}
          <p className="dk-cap">Scan with your iPhone camera</p>
          <p className="note dk-sm">
            {d.code ? (
              <>
                Code <span className="num">{d.code.slice(0, 4)} {d.code.slice(4)}</span>, works once, expires in <span className="num">{clock(left)}</span>.
              </>
            ) : (
              'The phone controls this PC from the page that opens. It carries no audio.'
            )}
          </p>
        </>
      )}

      {remote.length > 0 && (
        <div className="stack" style={{ marginTop: showQr ? 20 : 0 }}>
          {remote.map((p) => (
            <div key={p.id} className="row tall plain">
              <Icon name="phone" />
              <span className="tx">
                Phone connected
                <small>Controls this PC</small>
              </span>
              <span className="dk-led" aria-hidden="true" />
            </div>
          ))}
          {!full && <Btn label="Add another phone" onClick={refreshCode} className="mt8" />}
          <Btn tone="quiet" label={remote.length === 1 ? 'Disconnect phone' : 'Disconnect phones'} onClick={disconnectPhones} />
        </div>
      )}

      <Btn tone="quiet" label="Open deck in a new tab" onClick={openDeckTab} className="mt8" />
    </div>
  )
}
