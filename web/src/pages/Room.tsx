// The room (SPEC-room-v2, Room). A grid, so nothing covers anyone: the card on top, the people in what is left (the
// mic check under them when it is due), the dock in its own track at the bottom. A phone on its side: the card is a
// column on the leading edge and the dock stands upright on the trailing edge. Wide windows: Chat and Sounds in the
// side panel next to it (components/room/SidePanel.tsx). Styles: ui/screens/room.css, the card in cards.css.
import '@/ui/screens/room.css'
import { rememberMyColor, useMyColor } from '@/lib/room/me'
import { lazy, memo, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentProps } from 'react'
import { ChatPeek } from '@/components/room/ChatPeek'
import { Icon } from '@/components/Icon'
import { InviteLink } from '@/components/room/InviteLink'
import { MicRow } from '@/components/room/MicRow'
import { PersonCircle } from '@/components/PersonCircle'
import { RoomHeader } from '@/components/room/RoomCard'
import { RoomDock } from '@/components/room/RoomDock'
import { VoiceLine } from '@/components/room/VoiceLine'
import { keepRoomName, nameLink, roomName, useRoomName } from '@/lib/room/names'
import { Btn } from '@/ui/kit'
import { t } from '@/lib/i18n'
import { tap } from '@/lib/app/haptics'
import { useMicCheckDue } from '@/lib/audio/places'
import { useAccount } from '@/lib/account/account'
import { useSetting } from '@/lib/app/settings'
import { tray } from '@/components/tray/tray-store'
import { useHotkeys } from '@/hooks/use-hotkeys'
import { spaceTitle } from '@/lib/room/identity'
import { fitPeople } from '@/lib/room/people-fit'
import { useAwake } from '@/lib/app/awake'
import { useLayout, type Layout } from '@/lib/app/layout'
import { focusChat, panelStore, toggleChat, toggleSounds } from '@/lib/room/panel'
import { resetChatDraft } from '@/components/room/ChatPanel'
import { loadSession } from '@/lib/call/join'
import { clipNow } from '@/lib/clips/clip-actions'
import { funStore, holdFor, wasHeld } from '@/lib/room/fun'
import { requestReplay } from '@/lib/audio/replay'
import { fromDb, useStoreLevel } from '@/lib/call/level'
import { CHANNEL_CAPACITY } from '@/lib/call/limits'
import { usePresence } from '@/lib/app/presence'
import { moveToChannel, toggleDeafen, toggleMute } from '@/lib/call/session'
import { watchStore } from '@/lib/audio/mic-watch'
import { levelStore, sessionStore } from '@/lib/call/session-state'
import { RESIZE, Spring, reducedMotion } from '@/lib/app/spring'
import { useStore } from '@/lib/app/store'
import { takeTravel, flyIn, enterRoom, riseIn } from '@/lib/app/travel'
import { sameFields, sameList, useRenderProbe, useSelect } from '@/lib/app/ui-store'

// The test hooks and the room helpers (squad map, clip angles) come with the call code.
void loadSession()

/** When a key was last used for an action: people do not glide for a moment after it. */
let keyedAt = 0
/** When this room appeared: the mic check enters last in the join (lib/app/travel.ts riseIn). */
let joinedAt = 0

/** Keyboard actions change at once, with no motion (SPEC-room-v2, Motion): transitions are off for a moment. */
function instantly(action: () => void) {
  return () => {
    const root = document.documentElement
    keyedAt = performance.now()
    root.dataset.kb = ''
    action()
    requestAnimationFrame(() => requestAnimationFrame(() => delete root.dataset.kb))
  }
}

const openPerson = (e: React.MouseEvent<HTMLButtonElement>, id: string) => {
  // Letting go after a hold is not a tap.
  if (!wasHeld()) tray.open('person', { id }, { anchor: e.currentTarget.querySelector<HTMLElement>('.pc') })
}

/** Quick words over a circle and the pick ring: loaded the first time there is something to draw. */
const FunLayer = lazy(() => import('@/components/fun/FunLayer'))
function Fun() {
  const active = useStore(funStore, (s) => s.words !== null || s.pops.length > 0 || s.pick !== null)
  return active ? (
    <Suspense fallback={null}>
      <FunLayer />
    </Suspense>
  ) : null
}

type Pos = { x: number; y: number; w: number }
const place = (pos: Pos): React.CSSProperties => ({ left: pos.x, top: pos.y, width: pos.w })

const Self = memo(function Self({ ps, pos }: { ps: number; pos: Pos }) {
  const v = useSelect(
    sessionStore,
    (s) => ({
      name: s.name,
      color: s.channels.flatMap((c) => c.members).find((m) => m.id === s.selfId)?.color ?? -1,
      muted: s.muted,
      deafened: s.deafened,
      speaking: s.localSpeaking,
      transmitting: s.transmitting,
    }),
    sameFields,
  )
  const level = useStoreLevel(levelStore, (s) => fromDb(s.level), 'self')
  const myColor = useMyColor()
  useEffect(() => {
    if (v.color >= 0) rememberMyColor(v.color)
  }, [v.color])
  const color = v.color >= 0 ? v.color : myColor
  const off = v.muted || v.deafened
  const sub = v.deafened ? t('Deafened') : v.muted ? t('Muted') : ''
  return (
    <button type="button" className="person" style={place(pos)} data-p="self" data-self="1" aria-label={`${t('You')}${sub ? `, ${sub}` : ''}`} onClick={(e) => openPerson(e, 'self')}>
      <PersonCircle name={v.name} color={color} size={ps} live={v.speaking && v.transmitting && !off} level={level} badge={v.deafened ? 'deafened' : v.muted ? 'muted' : null} />
      <span className="nm">{t('You')}</span>
      {sub && <span className="sub">{sub}</span>}
    </button>
  )
})

const Peer = memo(function Peer({ id, ps, pos, leaving }: { id: string; ps: number; pos: Pos; leaving?: boolean }) {
  const live = useSelect(
    sessionStore,
    (s) => {
      const p = s.peers.find((x) => x.id === id)
      return p
        ? { name: p.name, color: p.color, muted: p.muted, deafened: p.deafened, away: p.away, speaking: p.speaking, weak: p.delayMs !== null && p.delayMs >= 150, link: p.connectionState }
        : null
    },
    (a, b) => (a === null || b === null ? a === b : sameFields(a, b)),
  )
  // Somebody who just left is drawn from what we last knew while they fade away.
  const last = useRef(live)
  if (live) last.current = live
  const v = live ?? (leaving ? last.current : null)
  const level = useStoreLevel(sessionStore, (s) => s.peers.find((p) => p.id === id)?.level ?? 0, id)
  if (!v) return null
  const sub = v.deafened
    ? t('Deafened')
    : v.muted
      ? t('Muted')
      : v.weak
        ? t('Weak connection')
        : v.away
          ? t('Away')
          : v.link === 'disconnected' || v.link === 'failed'
            ? t('Reconnecting')
            : ''
  return (
    <button type="button" className={leaving ? 'person leaving' : 'person'} style={place(pos)} data-p={id} disabled={leaving} tabIndex={leaving ? -1 : undefined} aria-hidden={leaving || undefined} aria-label={`${v.name}${sub ? `, ${sub}` : ''}`} onClick={(e) => openPerson(e, id)} {...holdFor(id)}>
      <PersonCircle name={v.name} color={v.color} size={ps} live={v.speaking && !v.muted && !v.deafened} level={level} dim={v.away} badge={v.deafened ? 'deafened' : v.muted ? 'muted' : null} />
      <span className="nm">{v.name}</span>
      {sub && <span className="sub">{sub}</span>}
    </button>
  )
})

const MAX_CIRCLE: Record<Layout, number> = { compact: 132, side: 150, regular: 168, wide: 168 }
/** Space between the circles and the Alone block under them (its margin-top in room.css). */
const ALONE_GAP = 4
let resizedAt = 0
window.addEventListener('resize', () => (resizedAt = Date.now()))

/** People as circles, as big as they can be with everybody in view. The fit is computed from the box they live in. */
function People({ alone }: { alone: boolean }) {
  const ids = useSelect(sessionStore, (s) => s.peers.map((p) => p.id), sameList)
  // A person who leaves fades where they sat (200 ms), then the others close the gap.
  const present = usePresence(useMemo(() => ids.map((id) => ({ id })), [ids]), 200)
  const shownKey = present.map((p) => p.item.id).join(',')
  const lay = useLayout()
  const area = useRef<HTMLDivElement>(null)
  const grid = useRef<HTMLDivElement>(null)
  const below = useRef<HTMLDivElement>(null)
  const [box, setBox] = useState({ w: 0, h: 0 })
  const [aloneH, setAloneH] = useState(0)
  const rects = useRef(new Map<string, DOMRect>())
  const n = present.length + 1

  useLayoutEffect(() => {
    const el = area.current
    if (!el) return
    const measure = () => {
      const cs = getComputedStyle(el)
      const w = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)
      const h = el.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom)
      setBox((b) => (b.w === w && b.h === h ? b : { w, h }))
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // The Alone block takes what it needs under the circles (its word arrives from the server, fonts load).
  useLayoutEffect(() => {
    const el = below.current
    if (!alone || !el) {
      setAloneH(0)
      return
    }
    const measure = () => setAloneH(el.offsetHeight + ALONE_GAP)
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [alone])

  const fit = useMemo(() => fitPeople({ n, w: Math.max(0, box.w), h: Math.max(0, box.h - aloneH), max: MAX_CIRCLE[lay] }), [n, box, aloneH, lay])

  // People arriving or leaving: the others glide to their new places, the newcomer rises into view.
  const known = useRef<Set<string> | null>(null)
  const fitKey = fit.rows.join('.') + ':' + fit.size
  useLayoutEffect(() => {
    const el = grid.current
    if (!el) return
    const now = new Map<string, DOMRect>()
    el.querySelectorAll<HTMLElement>('.person').forEach((p) => now.set(p.dataset.p!, p.getBoundingClientRect()))
    const before = rects.current
    // A window that changes size, or a panel that a key opened, is not a person coming or going: nothing glides then.
    const calm = Date.now() - resizedAt > 400 && performance.now() - keyedAt > 400
    if (known.current && calm && !reducedMotion()) {
      el.querySelectorAll<HTMLElement>('.person').forEach((p) => {
        if (p.classList.contains('leaving')) {
          // Leaving: fade and shrink to 0.9 where they sat; the list drops them after that.
          if (!p.dataset.out) {
            p.dataset.out = '1'
            p.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(.9)' }], { duration: 200, easing: 'cubic-bezier(.23,1,.32,1)', fill: 'forwards' })
          }
          return
        }
        const id = p.dataset.p!
        const a = before.get(id)
        const b = now.get(id)!
        if (!a) {
          if (known.current?.has(id)) return
          // Arriving: rise 14 px from 0.92 on the resize spring.
          const sp = new Spring(1, { ...RESIZE, eps: 0.0008 })
          sp.on = (v) => {
            p.style.opacity = String(1 - v)
            p.style.transform = v ? `translateY(${14 * v}px) scale(${1 - 0.08 * v})` : ''
          }
          sp.on(1)
          void sp.to(0).then(() => {
            p.style.opacity = ''
          })
          return
        }
        const dx = a.left - b.left
        const dy = a.top - b.top
        if (!dx && !dy) return
        const sp = new Spring(1, { ...RESIZE, eps: 0.0008 })
        sp.on = (v) => (p.style.transform = v ? `translate(${dx * v}px,${dy * v}px)` : '')
        void sp.to(0)
      })
    }
    rects.current = now
    known.current = new Set(now.keys())
  }, [shownKey, fitKey])

  const pos = (i: number): Pos => ({ x: fit.items[i]?.x ?? 0, y: fit.items[i]?.y ?? 0, w: fit.cell })
  return (
    <div ref={area} className="people-area" data-scroll={fit.scroll || undefined} data-n={Math.min(n, 3)}>
      <div className="people-in">
        <div ref={grid} className="people" role="group" aria-label={t('People in this room')} data-small={fit.size < 84 || undefined} style={{ width: fit.width, height: fit.height, '--ps': `${fit.size}px` } as React.CSSProperties}>
          {present.map(({ item, leaving }, i) => (
            <Peer key={item.id} id={item.id} ps={fit.size} pos={pos(i)} leaving={leaving} />
          ))}
          <Self ps={fit.size} pos={pos(present.length)} />
        </div>
        {alone && <Alone box={below} />}
      </div>
    </div>
  )
}

/** The word as a big chip: a tap copies its link. */
function WordChip({ name }: { name: string }) {
  const [copied, setCopied] = useState(false)
  const timer = useRef(0)
  useEffect(() => () => window.clearTimeout(timer.current), [])
  const word = name.replace(/-/g, ' ')
  const copy = async () => {
    tap()
    try {
      await navigator.clipboard.writeText(nameLink(name))
      setCopied(true)
      window.clearTimeout(timer.current)
      timer.current = window.setTimeout(() => setCopied(false), 1800)
    } catch {
      setCopied(false)
    }
  }
  return (
    <button type="button" className="rm-word" aria-label={t('Copy the link to {word}', { word })} onClick={() => void copy()}>
      <span className="w" data-word>
        {word}
      </span>
      <span className="cp" aria-hidden="true">
        <Icon name={copied ? 'check' : 'copy'} size={18} stroke={copied ? 2.4 : 1.75} />
      </span>
      <span className="ui-sr" aria-live="polite">
        {copied ? t('Copied') : ''}
      </span>
    </button>
  )
}

/** You are the only one here: the invite is the empty state. The word to say, its link to copy, its QR for a friend next to you. */
function Alone({ box }: { box: React.Ref<HTMLDivElement> }) {
  const space = useStore(sessionStore, (s) => s.space)
  const squad = useStore(sessionStore, (s) => s.squad)
  const [name] = useRoomName(space)
  // Until the server answers there is nothing to show (no link that turns into a word a moment later).
  const [asked, setAsked] = useState(false)
  useEffect(() => {
    let live = true
    void roomName(space).then(() => live && setAsked(true))
    return () => {
      live = false
    }
  }, [space])
  if (squad) {
    return (
      <div ref={box} className="rm-alone">
        <p>{t('Just you for now')}</p>
        <Btn inline size="md" label={t('Invite friends')} onClick={() => tray.open('squadinvite', { space })} />
      </div>
    )
  }
  const word = name ?? (asked ? null : undefined)
  return (
    <div ref={box} className="rm-alone">
      <p>{word === null ? t('Just you for now. Send your friends the link:') : t('Just you for now. Tell your friends the word:')}</p>
      {word ? <WordChip name={word} /> : word === null ? <InviteLink inline space={space} /> : <span className="rm-word" data-wait aria-hidden="true" />}
      <button type="button" className="rm-qbtn" onClick={() => tray.open('invite', { space, locked: sessionStore.get().locked })}>
        <Icon name="qr" size={18} />
        {t('Show QR code')}
      </button>
    </div>
  )
}

/** Alone shows after a short beat, so it never flashes while the first connections come up. */
function useAlone() {
  const none = useStore(sessionStore, (s) => s.peers.length === 0)
  const squad = useStore(sessionStore, (s) => s.squad)
  const [late, setLate] = useState(false)
  useEffect(() => {
    const t = window.setTimeout(() => setLate(true), 600)
    return () => window.clearTimeout(t)
  }, [])
  // A squad's invite is the host's to give.
  return none && late && !(squad && squad.role !== 'host')
}

/** The mic check card enters last: 360 ms after 520 into the join, or at once when it comes later. */
const MicCheckCard = lazy(() =>
  import('@/components/settings/MicDoctor').then((m) => ({
    default: function Rising(props: ComponentProps<typeof m.MicCheckCard>) {
      const box = useRef<HTMLDivElement>(null)
      useLayoutEffect(() => {
        if (box.current) riseIn(box.current, Math.max(0, 520 - (performance.now() - joinedAt)))
      }, [])
      return (
        <div ref={box} className="rm-check">
          <m.MicCheckCard {...props} />
        </div>
      )
    },
  })),
)

/**
 * The mic check, the first time you are in a call on a network with no sound place (once per device when the network
 * is unknown): 5 seconds of talking set the filter, the gate and the mic volume for the room. Once shown it stays
 * until it is closed, so its result and Undo outlive the place it saves. It sits above the dock and covers nobody.
 */
function MicCheckSlot() {
  const loaded = useAccount((s) => s.loaded)
  const signedIn = useAccount((s) => s.user !== null)
  // Voice off: you came for the deck and the plans, not to talk.
  const voiceOff = useSetting('voiceOff')
  const due = useMicCheckDue({ loaded, signedIn }) === 'due' && !voiceOff
  const issue = useStore(watchStore, (s) => s.issue !== null)
  const [shown, setShown] = useState(false)
  const [closed, setClosed] = useState(false)
  const close = useCallback(() => setClosed(true), [])
  useEffect(() => {
    if (due && !issue) setShown(true)
  }, [due, issue])
  if (!shown || closed) return null
  return (
    <Suspense fallback={null}>
      <MicCheckCard quiet={!due || issue} onClose={close} />
    </Suspense>
  )
}

export function Room() {
  useRenderProbe('Room')
  const space = useStore(sessionStore, (s) => s.space)
  const locked = useStore(sessionStore, (s) => s.locked)
  const squad = useStore(sessionStore, (s) => s.squad)
  const channels = useStore(sessionStore, (s) => s.channels)
  const channel = useStore(sessionStore, (s) => s.channel)
  const online = useStore(sessionStore, (s) => s.socket === 'open')
  const view = useRef<HTMLElement>(null)

  // The room's word name stays the room's while somebody is in it.
  useEffect(() => keepRoomName(space), [space])

  useEffect(() => {
    document.title = `${spaceTitle(space)}, Callout`
    return () => {
      document.title = 'Callout'
    }
  }, [space])

  // Joining: the card you tapped travels here and becomes the header (or rises from below when nothing travelled),
  // people rise in one after another, the dock comes up, the mic check comes last (lib/app/travel.ts).
  useLayoutEffect(() => {
    joinedAt = performance.now()
    const root = view.current
    const hdr = root?.querySelector<HTMLElement>('.rcard.hdr')
    if (!root || !hdr) return
    const trip = takeTravel(sessionStore.get().space, ['home', 'invite', 'header', 'flip'])
    const dock = root.querySelector<HTMLElement>('.rm-dock .dock')
    const stage = root.querySelector<HTMLElement>('.stage')
    const parts = () => ({ hdr, people: [...root.querySelectorAll<HTMLElement>('.person')], dock })
    // Hidden for the frame it takes People to measure, so nothing shows in its resting place first.
    if (trip) hdr.style.visibility = 'hidden'
    if (dock) dock.style.opacity = '0'
    if (stage) stage.style.opacity = '0'
    const raf = requestAnimationFrame(() => {
      if (stage) stage.style.opacity = ''
      if (trip) void flyIn(trip, parts())
      else enterRoom(parts())
    })
    return () => {
      cancelAnimationFrame(raf)
      if (stage) stage.style.opacity = ''
    }
    // once, when the room first appears
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useHotkeys(
    {
      m: instantly(toggleMute),
      d: instantly(toggleDeafen),
      t: instantly(focusChat),
      c: instantly(toggleChat),
      s: instantly(toggleSounds),
      r: () => void requestReplay(),
      k: () => void clipNow(),
      '?': instantly(() => tray.toggle('settings.keys')),
      ...Object.fromEntries(channels.slice(0, 9).map((c, i) => [String(i + 1), () => c.id !== channel && moveToChannel(c.id)])),
    },
    ['?'],
  )

  // Enter opens the chat too, but only when nothing that uses Enter has the focus.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Enter' || event.repeat || event.ctrlKey || event.metaKey || event.altKey) return
      if (document.activeElement && document.activeElement !== document.body) return
      if (document.querySelector('.tray.show')) return
      event.preventDefault()
      instantly(focusChat)()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const pills = channels.map((c) => ({ id: c.id, name: c.name, count: c.members.length, active: c.id === channel, full: c.members.length >= CHANNEL_CAPACITY }))
  const here = channels.find((c) => c.id === channel)?.members.length ?? 1
  const alone = useAlone()
  const lay = useLayout()
  const panelOpen = useStore(panelStore, (s) => s.open)

  useEffect(() => resetChatDraft, [])
  useAwake()

  return (
    <main ref={view} className="pg-room room" aria-label={t('Room')} data-panel={lay === 'wide' && panelOpen ? 'open' : 'closed'}>
      <div className="ui-drag rm-titlebar" aria-hidden="true" />
      <div className="room-main">
        <div className="hdr-slot" data-tray-inert>
          <RoomHeader
            space={space}
            channels={pills.length ? pills : [{ id: 'lobby', name: 'Lobby', count: 0, active: true }]}
            here={here === 1 ? t('Just you') : t('{n} here', { n: here })}
            canMove={online}
            onMove={moveToChannel}
            onChannels={() => tray.open('channels')}
            onNewChannel={() => tray.open('newchannel')}
            inviteLabel={squad ? t('Squad') : undefined}
            onInvite={() => (squad ? tray.open('squad', { space }) : tray.open('invite', { space, locked }))}
            onSettings={() => tray.toggle('settings')}
            peek={<ChatPeek />}
          >
            <VoiceLine />
          </RoomHeader>
        </div>
        <div className="stage" data-tray-inert>
          <MicRow />
          <People alone={alone} />
          <MicCheckSlot />
        </div>
        <RoomDock />
      </div>
      <Fun />
    </main>
  )
}
