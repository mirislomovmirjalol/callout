// The phone page: five tabs over one connection to the PC. It carries no audio and never touches the voice path:
// every control is a command to the PC, and everything shown is the PC's own state coming back.
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useAlerts } from './alerts'
import { AudioPanel } from './AudioPanel'
import { ChatPanel } from './ChatPanel'
import { EdgePulse } from './EdgePulse'
import { DeathReplay } from './DeathReplay'
import { connect, deck, reconnectIfStale, retryNow, type GoneReason, type TimelineItem } from './client'
import { gameOf } from './game-core'
import { GamePanel } from './GamePanel'
import { Filled, Glyph, Icon } from './icons'
import { MorePanel } from './MorePanel'
import { PlanPanel } from './PlanPanel'
import { RoomPanel } from './RoomPanel'
import { SoundsPanel } from './SoundsPanel'
import { colorOf } from './util'
import { keepAwake } from './wake'
import { select } from '@/lib/haptics'
import { useStore } from '@/lib/store'
import { plans } from '@/lib/tactics'
import { t } from '@/lib/i18n'

// Five tabs fit a phone with room to tap. Chat and Audio live one step in, under More (their unread count shows on More).
const TABS = [
  { id: 'game', label: t('Game'), icon: 'game' },
  { id: 'plan', label: t('Plan'), icon: 'plan' },
  { id: 'room', label: t('Room'), icon: 'room' },
  { id: 'sounds', label: t('Sounds'), icon: 'sounds' },
  { id: 'more', label: t('More'), icon: 'more' },
] as const
/** Solo (no call, no room): the game and More. */
const SOLO_TABS = TABS.filter((x) => x.id === 'game' || x.id === 'more')
type Tab = (typeof TABS)[number]['id'] | 'chat' | 'audio'
/** Left to right, for the direction of the slide. */
const ORDER: Tab[] = ['game', 'plan', 'room', 'sounds', 'more', 'chat', 'audio']
/** The tab that lights up in the bar. */
const barTab = (t: Tab): Tab => (t === 'chat' || t === 'audio' ? 'more' : t)

const GONE: Record<GoneReason, { title: string; text: string; retry?: string }> = {
  pc: { title: t('Your PC went away'), text: t('Callout on the PC was closed or lost its connection. Open it again and scan the new code.'), retry: t('Try again') },
  invalid: { title: t('This link does not work'), text: t('On the PC, open the phone panel in Callout and scan its code with the camera.') },
  expired: { title: t('This code has expired'), text: t('A code works once and for two minutes. On the PC, open the phone panel and scan the new one.') },
  disconnected: { title: t('Disconnected by the PC'), text: t('To connect again, open the phone panel on the PC and scan its code.') },
  full: { title: t('This PC has two phones already'), text: t('Disconnect one from the phone panel on the PC, then scan the code again.') },
  replaced: { title: t('Open on another page'), text: t('This phone opened the deck somewhere else. Use this page instead?'), retry: t('Use this page') },
  slow: { title: t('Too many tries'), text: t('Wait a moment, then try again.'), retry: t('Try again') },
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

/** The on-screen keyboard shrinks the visual viewport: the page follows it and the tab bar steps aside. */
function useViewport(): boolean {
  const [kb, setKb] = useState(false)
  useLayoutEffect(() => {
    const vv = window.visualViewport
    if (!vv) return
    const root = document.documentElement
    const on = () => {
      root.style.setProperty('--vvh', `${vv.height}px`)
      root.style.setProperty('--vvt', `${vv.offsetTop}px`)
      setKb(window.innerHeight - vv.height > 140 && matchMedia('(orientation: portrait)').matches)
    }
    on()
    vv.addEventListener('resize', on)
    vv.addEventListener('scroll', on)
    return () => {
      vv.removeEventListener('resize', on)
      vv.removeEventListener('scroll', on)
    }
  }, [])
  return kb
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

/** The way back from Chat or Audio to the More list. */
function SubHead({ title, onBack }: { title: string; onBack: () => void }) {
  return (
    <header className="subhead">
      <button type="button" className="back" onClick={onBack} aria-label={t('Back to More')}>
        <Icon name="chevl" size={22} sw={2.2} />
        {t('More')}
      </button>
      <h1 className="h2">{title}</h1>
    </header>
  )
}

export function DeckApp() {
  const link = useStore(deck, (s) => s.link)
  const gone = useStore(deck, (s) => s.gone)
  // Primitives only: the whole state changes up to 4 times a second, and the shell must not render for each.
  const hasState = useStore(deck, (s) => !!s.state)
  const pcDown = useStore(deck, (s) => !!s.state && s.state.socket !== 'open')
  const fresh = useStore(deck, (s) => {
    const g = gameOf(s.state)
    return !!g && g.ago <= 10
  })
  const pcLost = useStore(deck, (s) => s.pcLost)
  const unread = useStore(deck, (s) => s.unread)
  const solo = useStore(deck, (s) => !!s.state?.solo)
  const tabs = solo ? SOLO_TABS : TABS
  const [tab, setTab] = useState<Tab>('room')
  const cls = (id: Tab) => `panel${id === 'game' || id === 'plan' ? ' wide' : ''}${tab === id ? ' enter' : leaving === id ? ' leave' : ''}`
  const opened = useRef(false)
  // The tab that is sliding out and the way the content moves (+1: the new tab is to the right).
  const [leaving, setLeaving] = useState<Tab | null>(null)
  const [dir, setDir] = useState(0)
  const leaveTimer = useRef(0)
  const kb = useViewport()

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

  const pick = (next: Tab) => {
    if (next === tab) return
    select()
    setDir(Math.sign(ORDER.indexOf(next) - ORDER.indexOf(tab)))
    setLeaving(tab)
    window.clearTimeout(leaveTimer.current)
    leaveTimer.current = window.setTimeout(() => setLeaving(null), 200)
    setTab(next)
  }

  // Somebody pressed "Show to team" in the playbook: look at it.
  const shownAt = useStore(plans, (s) => s.shown?.at ?? 0)
  const seenShown = useRef(shownAt)
  useEffect(() => {
    if (shownAt === seenShown.current) return
    seenShown.current = shownAt
    pick('plan')
  })

  // The first time fresh game data arrives, show it. After that the tab is the person's to choose.
  useEffect(() => {
    if (!fresh || opened.current) return
    opened.current = true
    pick('game')
  })

  // Solo has no room tabs: land on the game.
  useEffect(() => {
    if (solo && tab !== 'game' && tab !== 'more') pick('game')
  })

  const idx = tabs.findIndex((x) => x.id === barTab(tab))
  const banner = gone ? null : pcLost ? t('Waiting for your PC…') : link === 'reconnecting' ? t('Reconnecting…') : pcDown ? t('Your PC lost the connection') : null

  return (
    <div id="deck" className={kb ? 'kb' : undefined} style={{ ['--dx' as string]: `${dir * 28}px` }}>
      <div className={`banner${banner ? ' show' : ''}`} role="status" aria-live="polite">
        <Icon name="wifioff" size={16} />
        {banner}
      </div>

      {link === 'connecting' && !hasState && !gone && <div className="loading">{t('Connecting to your PC…')}</div>}

      {([
        ['game', t('Game'), <GamePanel active={tab === 'game' || leaving === 'game'} />],
        ['plan', t('Plan'), <PlanPanel />],
        ['room', t('Room'), <RoomPanel />],
        ['sounds', t('Sounds'), <SoundsPanel />],
        ['more', t('More'), <MorePanel unread={unread} solo={solo} onOpen={(x) => pick(x)} />],
        ['chat', t('Chat'), <><SubHead title={t('Chat')} onBack={() => pick('more')} /><ChatPanel active={tab === 'chat'} /></>],
        ['audio', t('Audio'), <><SubHead title={t('Audio')} onBack={() => pick('more')} /><AudioPanel /></>],
      ] as Array<[Tab, string, React.ReactNode]>).map(([id, label, body]) => (
        <section key={id} id={`panel-${id}`} className={cls(id)} hidden={tab !== id && leaving !== id} inert={tab !== id || undefined} aria-label={label}>
          {body}
        </section>
      ))}

      <nav className="tabbar" role="tablist" aria-label="Deck" style={{ ['--i' as string]: idx, ['--n' as string]: tabs.length } as React.CSSProperties}>
        <span className="pillbg" aria-hidden="true" />
        {tabs.map((x) => {
          const count = x.id === 'more' && !solo ? unread : 0
          return (
            <button key={x.id} type="button" role="tab" id={`tab-${x.id}`} className="tab" aria-selected={barTab(tab) === x.id} aria-controls={`panel-${x.id}`} onClick={() => pick(x.id === 'more' && (tab === 'chat' || tab === 'audio') ? 'more' : x.id)}>
              <Filled name={x.icon} size={24} />
              {x.label}
              {count > 0 && <span className="cnt">{count > 9 ? '9+' : count}</span>}
            </button>
          )
        })}
      </nav>

      {hasState && !gone && <EdgePulse />}
      {hasState && !gone && <Toasts />}
      {hasState && !gone && <DeathReplay />}
      {gone && <Gone reason={gone} />}
    </div>
  )
}
