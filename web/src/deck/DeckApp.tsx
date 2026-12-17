// The phone page: one screen over one connection to the PC. It carries no audio and never touches the voice path:
// every control is a command to the PC, and everything shown is the PC's own state coming back.
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useAlerts } from './alerts'
import { connect, deck, reconnectIfStale, retryNow, type GoneReason, type TimelineItem } from './client'
import { Filled, Glyph, Icon } from './icons'
import { RoomPanel } from './RoomPanel'
import { colorOf } from './util'
import { keepAwake } from './wake'
import { useStore } from '@/lib/store'

const GONE: Record<GoneReason, { title: string; text: string; retry?: string }> = {
  pc: { title: 'Your PC went away', text: 'Callout on the PC was closed or lost its connection. Open it again and scan the new code.', retry: 'Try again' },
  invalid: { title: 'This link does not work', text: 'On the PC, open the phone panel in Callout and scan its code with the camera.' },
  expired: { title: 'This code has expired', text: 'A code works once and for two minutes. On the PC, open the phone panel and scan the new one.' },
  disconnected: { title: 'Disconnected by the PC', text: 'To connect again, open the phone panel on the PC and scan its code.' },
  full: { title: 'This PC has two phones already', text: 'Disconnect one from the phone panel on the PC, then scan the code again.' },
  replaced: { title: 'Open on another page', text: 'This phone opened the deck somewhere else. Use this page instead?', retry: 'Use this page' },
  slow: { title: 'Too many tries', text: 'Wait a moment, then try again.', retry: 'Try again' },
}

function Gone({ reason }: { reason: GoneReason }) {
  const g = GONE[reason]
  return (
    <div className="gone" role="alert">
      <div className="gi">
        <Icon name={reason === 'pc' ? 'wifioff' : 'phone'} size={36} />
      </div>
      <h1 className="h2">{g.title}</h1>
      <p className="note">{g.text}</p>
      {g.retry && (
        <button type="button" className="pbtn" onClick={retryNow}>
          {g.retry}
        </button>
      )}
    </div>
  )
}

/** The on-screen keyboard shrinks the visual viewport: the page follows it. */
function useViewport() {
  useLayoutEffect(() => {
    const vv = window.visualViewport
    if (!vv) return
    const root = document.documentElement
    const on = () => {
      root.style.setProperty('--vvh', `${vv.height}px`)
      root.style.setProperty('--vvt', `${vv.offsetTop}px`)
    }
    on()
    vv.addEventListener('resize', on)
    vv.addEventListener('scroll', on)
    return () => {
      vv.removeEventListener('resize', on)
      vv.removeEventListener('scroll', on)
    }
  }, [])
}

/** The newest alert for a few seconds, at the top, then it fades. Whatever was already there when the page opened stays quiet. */
function Toasts() {
  const items = useAlerts()
  const [shown, setShown] = useState<{ item: TimelineItem; out: boolean } | null>(null)
  const last = useRef(items[0]?.id ?? null)
  const timers = useRef<number[]>([])
  const top = items[0]
  useEffect(() => {
    if (!top || top.id === last.current) return
    last.current = top.id
    timers.current.forEach(clearTimeout)
    setShown({ item: top, out: false })
    timers.current = [window.setTimeout(() => setShown((s) => s && { ...s, out: true }), 3200), window.setTimeout(() => setShown(null), 3450)]
  }, [top])
  useEffect(() => () => timers.current.forEach(clearTimeout), [])
  if (!shown) return null
  const { item } = shown
  const c = item.color !== undefined ? colorOf(item.color) : undefined
  return (
    <div className={`toast${shown.out ? ' out' : ''}`} role="status" aria-live="polite">
      <span className={`td${item.kind === 'error' ? ' bad' : ''}`} style={c ? ({ ['--c' as string]: c } as React.CSSProperties) : undefined} aria-hidden="true">
        {item.kind === 'error' ? <Filled name="warn" size={16} /> : item.kind === 'mute' ? <Filled name={/ un(muted|deafened)$/.test(item.text) ? 'mic' : 'micoff'} size={16} /> : item.kind === 'chat' ? <Filled name="chat" size={16} /> : item.kind === 'sound' ? <Filled name="sounds" size={16} /> : item.color !== undefined ? <Glyph index={item.color} size={16} /> : <Filled name={item.kind === 'connection' ? 'plug' : 'info'} size={16} />}
      </span>
      <span>{item.text}</span>
    </div>
  )
}

export function DeckApp() {
  const link = useStore(deck, (s) => s.link)
  const gone = useStore(deck, (s) => s.gone)
  const state = useStore(deck, (s) => s.state)
  const pcLost = useStore(deck, (s) => s.pcLost)
  useViewport()

  useEffect(() => {
    connect()
    keepAwake(true)
    const wakeUp = () => document.visibilityState === 'visible' && reconnectIfStale()
    document.addEventListener('visibilitychange', wakeUp)
    window.addEventListener('online', wakeUp)
    window.addEventListener('pageshow', wakeUp)
    return () => {
      document.removeEventListener('visibilitychange', wakeUp)
      window.removeEventListener('online', wakeUp)
      window.removeEventListener('pageshow', wakeUp)
    }
  }, [])
  useEffect(() => keepAwake(!gone), [gone])

  const pcDown = state && state.socket !== 'open'
  const banner = gone ? null : pcLost ? 'Waiting for your PC…' : link === 'reconnecting' ? 'Reconnecting…' : pcDown ? 'Your PC lost the room' : null

  return (
    <div id="deck">
      <div className={`banner${banner ? ' show' : ''}`} role="status" aria-live="polite">
        <Icon name="wifioff" size={16} />
        {banner}
      </div>

      {link === 'connecting' && !state && !gone && <div className="loading">Connecting to your PC…</div>}
      {state && <RoomPanel />}
      {state && !gone && <Toasts />}

      {gone && <Gone reason={gone} />}
    </div>
  )
}
