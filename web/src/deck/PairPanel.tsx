// PC side of the phone deck, as the "Phone" step of the app's tray: a QR code to scan with the phone camera, the
// connected phone, and Disconnect. It draws only the body; the tray brings the title, the close button and the springs.
// Outside a call it starts the private solo room (lib/phone/solo.ts) by itself: pairing a phone needs no voice room.
import './pair.css'
import { useEffect, useState } from 'react'
import { QrDots } from '@/components/tray/QrDots'
import { Btn, Info, Sq, ToggleRow } from '@/ui/kit'
import { isOverlaySupported, toggleOverlay, useOverlayOpen } from '@/overlay/controller'
import { openDeckTab } from '@/lib/phone/deck-local'
import { disconnectPhones, openDeck, refreshCode, releaseDeck } from '@/lib/phone/deck-host'
import { useDeck } from '@/lib/phone/deck-wire'
import { colorVar } from '@/lib/room/identity'
import { sessionStore } from '@/lib/call/session-state'
import { useRoomLook } from '@/lib/room/recent'
import { useStore } from '@/lib/app/store'
import { t } from '@/lib/i18n'
import { ensurePhoneLink, isSoloSpace, stopSolo } from '@/lib/phone/solo'

const clock = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

const Getting = () => (
  <div className="tr-qr" data-wait>
    <span className="dk-pair-wait">
      <span className="ui-spin" aria-hidden="true" />
      {t('Getting a code')}
    </span>
  </div>
)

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
  const solo = isSoloSpace(space)
  const overlay = useOverlayOpen()
  useEffect(() => ensurePhoneLink(), [])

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
      <div className="dk-pair">
        <Getting />
      </div>
    )
  }

  const showQr = !full && (remote.length === 0 || !!d.code)
  return (
    <div className="dk-pair">
      {showQr && (
        <>
          {d.url ? (
            <QrDots text={d.url} color={colorVar(color)} label={t('QR code that pairs your phone')} intro />
          ) : (
            <Getting />
          )}
          <p className="dk-pair-cap">
            {t('Scan with your phone camera')}
            <Info about={t('Phone')} text={solo ? t('Your replays open on the phone. Nothing to install.') : t('The phone controls this PC from the page that opens. It carries no audio.')} />
          </p>
          {d.code && (
            <p className="dk-pair-note">
              <span className="ui-num">{d.code.slice(0, 4)} {d.code.slice(4)}</span> · <span className="ui-num">{clock(left)}</span>
            </p>
          )}
        </>
      )}

      {remote.length > 0 && (
        <div className="dk-pair-phones">
          {remote.map((p) => (
            <div key={p.id} className="ui-row" data-size="lg">
              <Sq icon="phone" color="var(--green)" size="lg" />
              <span className="tx">
                <span>{t('Phone connected')}</span>
                <small>{solo ? t('Shows your replays') : t('Controls this PC')}</small>
              </span>
              <span className="ui-dot" aria-hidden="true" />
            </div>
          ))}
        </div>
      )}

      {!solo && (
        <div className="ui-stack dk-pair-more">
          {isOverlaySupported() && <ToggleRow icon="overlay" tint="var(--teal)" label={t('Overlay on this PC')} hint={t('Who talks and the shown plan, over the game')} on={overlay} onChange={() => void toggleOverlay()} />}
          <button type="button" className="ui-row" onClick={openDeckTab}>
            <Sq icon="monitor" color="var(--indigo)" />
            <span className="lbl">{t('Deck in a new tab')}</span>
          </button>
        </div>
      )}

      {remote.length > 0 && (
        <div className="dk-pair-acts">
          {!full && <Btn label={t('Add another phone')} onClick={refreshCode} />}
          {/* In solo the phone is the whole point: disconnecting it ends solo too. */}
          <Btn
            tone="quiet"
            label={remote.length === 1 ? t('Disconnect phone') : t('Disconnect phones')}
            onClick={() => {
              disconnectPhones()
              if (solo) stopSolo()
            }}
          />
        </div>
      )}
    </div>
  )
}
