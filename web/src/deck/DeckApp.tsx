// The phone page: five tabs over one connection to the PC. It carries no audio and never touches the voice path:
// every control is a command to the PC, and everything shown is the PC's own state coming back.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { useAlerts } from './alerts'
import { AudioPanel } from './AudioPanel'
import { ChatPanel } from './ChatPanel'
import { EdgePulse } from './EdgePulse'
import { DeathReplay } from './DeathReplay'
import { connect, deck, reconnectIfStale, retryNow, type GoneReason, type TimelineItem } from './client'
import { gameOf } from './game-core'
import { GamePanel } from './GamePanel'
import { PlanBoard } from './PlanStrip'
import { Filled, Glyph, Icon } from './icons'
import { MorePanel } from './MorePanel'
import { PlanPanel } from './PlanPanel'
import { RoomPanel } from './RoomPanel'
import { SoundsPanel } from './SoundsPanel'
import { colorOf } from './util'
import { keepAwake } from './wake'
import { useRail } from '@/lib/app/device'
import { select } from '@/lib/app/haptics'
import { layoutStore, useLayout } from '@/lib/app/layout'
import { useStore } from '@/lib/app/store'
import { plans } from '@/lib/game/tactics'
import { t } from '@/lib/i18n'
import { Btn, Tabs } from '@/ui/kit'

// Icons only in equal cells, so six fit a 360 px phone; hold the bar to see every name (ui/Tabs peek). Audio lives
// under More and under the Room tab's Noise button.
const TABS = [
  { id: 'game', label: t('Game'), icon: 'game' },
  { id: 'plan', label: t('Plan'), icon: 'plan' },
  { id: 'room', label: t('Room'), icon: 'room' },
  { id: 'chat', label: t('Chat'), icon: 'chat' },
  { id: 'sounds', label: t('Sounds'), icon: 'sounds' },
  { id: 'more', label: t('More'), icon: 'more' },
] as const
/** Solo (no call, no room): the game and More. */
const SOLO_TABS = TABS.filter((x) => x.id === 'game' || x.id === 'more')
type Tab = (typeof TABS)[number]['id'] | 'audio'
/** Left to right, for the direction of the slide. */
const ORDER: Tab[] = ['game', 'plan', 'room', 'chat', 'sounds', 'more', 'audio']
/** Where Audio was opened from (Room's Noise button or More): that tab stays lit and Back leads there. */
let audioFrom: Tab = 'more'
/** The tab that lights up in the bar. */
const barTab = (t: Tab): Tab => (t === 'audio' ? audioFrom : t)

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
      <div className="gt">
        <span className="ui-sq" data-size="xl" style={{ '--c': reason === 'pc' ? 'var(--orange)' : reason === 'invalid' || reason === 'expired' ? 'var(--red)' : 'var(--blue)' } as CSSProperties}>
          <Icon name={reason === 'pc' ? 'wifioff' : 'phone'} size={30} sw={2} />
        </span>
        <h1 className="ui-h2">{g.title}</h1>
        <p className="ui-note">{g.text}</p>
      </div>
      {g.retry && <Btn label={g.retry} onClick={retryNow} />}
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
      <span className={`td${item.kind === 'error' ? ' bad' : ''}`} style={c ? ({ '--c': c } as CSSProperties) : undefined} aria-hidden="true">
        {item.kind === 'error' ? <Filled name="warn" size={16} /> : item.kind === 'mute' ? <Filled name={/ un(muted|deafened)$/.test(item.text) ? 'mic' : 'micoff'} size={16} /> : item.kind === 'chat' ? <Filled name="chat" size={16} /> : item.kind === 'sound' ? <Filled name="sounds" size={16} /> : item.color !== undefined ? <Glyph index={item.color} size={16} /> : <Filled name={item.kind === 'connection' ? 'plug' : 'info'} size={16} />}
      </span>
      <span>{item.text}</span>
    </div>
  )
}

/** The way back from Chat or Audio to the More list. */
function SubHead({ title, back, onBack }: { title: string; back: string; onBack: () => void }) {
  return (
    <header className="subhead">
      <button type="button" className="back" onClick={onBack} aria-label={t('Back to {place}', { place: back })}>
        <Icon name="chevl" size={24} sw={2.2} />
        {back}
      </button>
      <h1>{title}</h1>
    </header>
  )
}

/** Where the tabs are: floating at the bottom of a phone, a vertical bar beside the content on a phone on its side and on
 *  bigger screens, or in the iPhone Duo's control rail when the page owns it and they fit under the status glyphs. */
type Nav = 'bar' | 'side' | 'rail'
function useNav(): Nav {
  const layout = useLayout()
  const rail = useRail()
  const tall = useStore(layoutStore, (s) => s.height >= 460)
  return rail && tall ? 'rail' : layout === 'compact' ? 'bar' : 'side'
}

const NAV_CLASS: Record<Nav, string> = { bar: 'tabbar ui-tabbar', side: 'tabbar dk-side', rail: 'tabbar ui-rail' }

function TabBar({ nav, tab, solo, unread, onPick }: { nav: Nav; tab: Tab; solo: boolean; unread: number; onPick: (tab: Tab) => void }) {
  const host = useRef<HTMLElement>(null)
  const rail = useRail()
  const tabs = solo ? SOLO_TABS : TABS
  // Each tab names the panel it opens.
  useLayoutEffect(() => {
    for (const x of tabs) host.current?.querySelector(`#tab-${x.id}`)?.setAttribute('aria-controls', `panel-${x.id}`)
  }, [tabs])
  return (
    <nav
      ref={host}
      className={NAV_CLASS[nav]}
      // Tabs ignores a tap on the tab that is already lit; from Audio, the lit tab leads back to where it was opened.
      onClickCapture={(e) => {
        if (barTab(tab) !== tab && (e.target as Element).closest(`#tab-${barTab(tab)}`)) {
          select()
          onPick(barTab(tab))
        }
      }}
    >
      <Tabs
        variant="bar"
        peek
        cell={nav === 'rail' ? 52 : nav === 'side' ? 54 : 60}
        block={nav === 'bar' && !solo}
        orient={nav === 'bar' ? 'h' : 'v'}
        growTo={nav === 'rail' && rail === 'right' ? 'left' : 'right'}
        label={t('Deck')}
        idBase="tab"
        value={barTab(tab)}
        onChange={onPick}
        items={tabs.map((x) => {
          const n = x.id === 'chat' ? unread : 0
          return {
            id: x.id as Tab,
            label: x.label,
            aria: n > 0 ? `${x.label} ${n > 9 ? '9+' : n}` : x.label,
            badge: n > 0 ? Math.min(n, 9) : undefined,
            icon: <Filled name={x.icon} size={24} />,
          }
        })}
      />
    </nav>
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
  // Your colour in the room is the page's accent (switches, focus, the send button).
  const mine = useStore(deck, (s) => s.state?.channels.flatMap((c) => c.people).find((p) => p.me)?.color)
  const [tab, setTab] = useState<Tab>('room')
  const opened = useRef(false)
  // The tabs still sliding out, and the way the content moves (+1: the new tab is to the right).
  const [leaving, setLeaving] = useState<Tab[]>([])
  const [dir, setDir] = useState(0)
  const leaveTimer = useRef(0)
  const kb = useViewport()
  const nav = useNav()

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

  const pick = (next: Tab, quiet = false) => {
    if (next === tab) return
    // The tab bar has its own tick.
    if (!quiet) select()
    setDir(Math.sign(ORDER.indexOf(next) - ORDER.indexOf(tab)))
    setLeaving((l) => [...l.filter((x) => x !== next && x !== tab), tab])
    window.clearTimeout(leaveTimer.current)
    leaveTimer.current = window.setTimeout(() => setLeaving([]), 240)
    setTab(next)
  }

  // Somebody pressed "Show to team": on the Game tab the board comes over it (and leaves by itself when the round
  // starts); anywhere else the Plan tab opens.
  const shownAt = useStore(plans, (s) => s.shown?.at ?? 0)
  const seenShown = useRef(shownAt)
  const [board, setBoard] = useState(false)
  const closeBoard = useCallback(() => setBoard(false), [])
  useEffect(() => {
    if (shownAt === seenShown.current) return
    seenShown.current = shownAt
    if (tab === 'game') setBoard(true)
    else pick('plan')
  })
  const openAudio = (from: Tab) => {
    audioFrom = from
    pick('audio')
  }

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

  const banner = gone ? null : pcLost ? t('Waiting for your PC…') : link === 'reconnecting' ? t('Reconnecting…') : pcDown ? t('Your PC lost the connection') : null

  // The words stay while the pill fades away.
  const said = useRef('')
  if (banner) said.current = banner

  return (
    <div id="deck" className={kb ? 'kb' : undefined} data-nav={nav} style={{ '--dir': dir, ...(mine !== undefined && { '--accent': colorOf(mine) }) } as CSSProperties}>
      <div className={`banner${banner ? ' show' : ''}`} role="status" aria-live="polite">
        <Icon name="wifioff" size={18} sw={2} />
        <span>{banner ?? said.current}</span>
      </div>

      {link === 'connecting' && !hasState && !gone && <div className="loading">{t('Connecting to your PC…')}</div>}

      {([
        ['game', t('Game'), <GamePanel active={tab === 'game' || leaving.includes('game')} onPlan={() => pick('plan')} onBoard={() => setBoard(true)} />],
        ['plan', t('Plan'), <PlanPanel />],
        ['room', t('Room'), <RoomPanel onAudio={() => openAudio('room')} />],
        ['sounds', t('Sounds'), <SoundsPanel />],
        ['more', t('More'), <MorePanel solo={solo} onOpen={() => openAudio('more')} />],
        ['chat', t('Chat'), <ChatPanel active={tab === 'chat'} />],
        ['audio', t('Audio'), <><SubHead title={t('Audio')} back={audioFrom === 'room' ? t('Room') : t('More')} onBack={() => pick(audioFrom)} /><AudioPanel /></>],
      ] as Array<[Tab, string, React.ReactNode]>).map(([id, label, body]) => (
        <section
          key={id}
          id={`panel-${id}`}
          className={`panel${tab === id ? ' on' : ''}`}
          style={{ '--o': Math.sign(ORDER.indexOf(id) - ORDER.indexOf(tab)) } as CSSProperties}
          hidden={tab !== id && !leaving.includes(id)}
          inert={tab !== id || undefined}
          aria-label={label}
        >
          {body}
        </section>
      ))}

      <TabBar nav={nav} tab={tab} solo={solo} unread={unread} onPick={(x) => pick(x, true)} />

      {hasState && !gone && <EdgePulse />}
      {hasState && !gone && <Toasts />}
      {hasState && !gone && board && tab === 'game' && <PlanBoard onClose={closeBoard} />}
      {hasState && !gone && <DeathReplay />}
      {gone && <Gone reason={gone} />}
    </div>
  )
}
