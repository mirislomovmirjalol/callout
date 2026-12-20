import '@/ui/screens/room.css'
import { rememberMyColor, useMyColor } from '@/lib/me'
import { lazy, memo, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { RoomActions } from '@/components/shell/AppBar'
import { MicRow } from '@/components/MicRow'
import { PersonCircle } from '@/components/PersonCircle'
import { RoomHeader } from '@/components/RoomCard'
import { VoiceLine } from '@/components/VoiceLine'
import { InviteLink } from '@/components/InviteLink'
import { keepRoomName } from '@/lib/names'
import { Btn } from '@/ui/kit'
import { t } from '@/lib/i18n'
import { useMicCheckDue } from '@/lib/places'
import { useAccount } from '@/lib/account'
import { useSetting } from '@/lib/settings'
import { tray } from '@/components/tray/tray-store'
import { useHotkeys } from '@/hooks/use-hotkeys'
import { spaceTitle } from '@/lib/identity'
import { fitPeople } from '@/lib/people-fit'
import { useAwake } from '@/lib/awake'
import { useLayout, type Layout } from '@/lib/layout'
import { focusChat, panelStore, toggleChat, toggleSounds } from '@/lib/panel'
import { resetChatDraft } from '@/components/ChatPanel'
import { loadSession } from '@/lib/join'
import { clipNow } from '@/lib/clip-actions'
import { requestReplay } from '@/lib/replay'
import { fromDb, useStoreLevel } from '@/lib/level'
import { CHANNEL_CAPACITY } from '@/lib/limits'
import { usePresence } from '@/lib/presence'
import { moveToChannel, toggleDeafen, toggleMute } from '@/lib/session'
import { watchStore } from '@/lib/mic-watch'
import { levelStore, sessionStore } from '@/lib/session-state'
import { RESIZE, Spring, reducedMotion } from '@/lib/spring'
import { useStore } from '@/lib/store'
import { takeTravel, flyIn } from '@/lib/travel'
import { sameFields, sameList, useRenderProbe, useSelect } from '@/lib/ui-store'

// The test hooks and the room helpers (squad map, clip angles) come with the call code.
void loadSession()

/** Keyboard actions change instantly, with no motion (the dock buttons and circles skip their transitions for a moment). */
function instantly(action: () => void) {
  return () => {
    const root = document.documentElement
    root.dataset.kb = ''
    action()
    requestAnimationFrame(() => requestAnimationFrame(() => delete root.dataset.kb))
  }
}

const openPerson = (e: React.MouseEvent<HTMLButtonElement>, id: string) =>
  tray.open('person', { id }, { anchor: e.currentTarget.querySelector<HTMLElement>('.pc') })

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
  const sub = v.deafened ? 'Deafened' : v.muted ? 'Muted' : ''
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
  const sub = v.deafened ? 'Deafened' : v.muted ? 'Muted' : v.weak ? 'Weak connection' : v.away ? 'Away' : v.link === 'disconnected' || v.link === 'failed' ? 'Reconnecting' : ''
  return (
    <button type="button" className={leaving ? 'person leaving' : 'person'} style={place(pos)} data-p={id} disabled={leaving} tabIndex={leaving ? -1 : undefined} aria-hidden={leaving || undefined} aria-label={`${v.name}${sub ? `, ${sub}` : ''}`} onClick={(e) => openPerson(e, id)}>
      <PersonCircle name={v.name} color={v.color} size={ps} live={v.speaking && !v.muted && !v.deafened} level={level} dim={v.away} badge={v.deafened ? 'deafened' : v.muted ? 'muted' : null} />
      <span className="nm">{v.name}</span>
      {sub && <span className="sub">{sub}</span>}
    </button>
  )
})

const MAX_CIRCLE: Record<Layout, number> = { compact: 132, side: 150, regular: 168, wide: 168 }
/** What the Alone block takes under the circles. */
const ALONE_H = 116
let resizedAt = 0
window.addEventListener('resize', () => (resizedAt = Date.now()))

/** People as circles, as big as they can be with everybody in view. The fit is computed from the box they live in. */
function People({ alone }: { alone: boolean }) {
  const ids = useSelect(sessionStore, (s) => s.peers.map((p) => p.id), sameList)
  const present = usePresence(useMemo(() => ids.map((id) => ({ id })), [ids]), 260)
  const shownKey = present.map((p) => p.item.id).join(',')
  const lay = useLayout()
  const area = useRef<HTMLDivElement>(null)
  const grid = useRef<HTMLDivElement>(null)
  const [box, setBox] = useState({ w: 0, h: 0 })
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

  const fit = useMemo(() => fitPeople({ n, w: Math.max(0, box.w), h: Math.max(0, box.h - (alone ? ALONE_H : 0)), max: MAX_CIRCLE[lay] }), [n, box, alone, lay])

  // People arriving or leaving: the others glide to their new places, the newcomer rises into view.
  const known = useRef<Set<string> | null>(null)
  const fitKey = fit.rows.join('.') + ':' + fit.size
  useLayoutEffect(() => {
    const el = grid.current
    if (!el) return
    const now = new Map<string, DOMRect>()
    el.querySelectorAll<HTMLElement>('.person').forEach((p) => now.set(p.dataset.p!, p.getBoundingClientRect()))
    const before = rects.current
    // A window that changes size is not a person coming or going: nothing glides then.
    const calm = Date.now() - resizedAt > 400
    if (known.current && calm && !reducedMotion()) {
      el.querySelectorAll<HTMLElement>('.person').forEach((p) => {
        if (p.classList.contains('leaving')) {
          // Leaving: scale down and fade, on a spring, then the list drops it.
          if (!p.dataset.out) {
            p.dataset.out = '1'
            const out = new Spring(0, { ...RESIZE, eps: 0.0008 })
            out.on = (v) => {
              p.style.opacity = String(1 - v)
              p.style.transform = `scale(${1 - 0.08 * v})`
            }
            void out.to(1)
          }
          return
        }
        const id = p.dataset.p!
        const a = before.get(id)
        const b = now.get(id)!
        if (!a) {
          if (known.current?.has(id)) return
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
    <div ref={area} className="people-area" data-scroll={fit.scroll || undefined}>
      <div className="people-in">
        <div ref={grid} className="people" role="group" aria-label={t('People in this room')} style={{ width: fit.width, height: fit.height, '--ps': `${fit.size}px` } as React.CSSProperties}>
          {present.map(({ item, leaving }, i) => (
            <Peer key={item.id} id={item.id} ps={fit.size} pos={pos(i)} leaving={leaving} />
          ))}
          <Self ps={fit.size} pos={pos(present.length)} />
        </div>
        {alone && <Alone />}
      </div>
    </div>
  )
}

/** You are the only one here. The link is the next thing to do; its QR code for a friend next to you. */
function Alone() {
  const space = sessionStore.get().space
  const squad = sessionStore.get().squad
  return (
    <div className="rm-alone">
      <p>{t('Just you for now')}</p>
      {squad ? (
        <Btn inline size="md" label={t('Invite friends')} onClick={() => tray.open('squadinvite', { space })} />
      ) : (
        <div className="rm-alone-a">
          <InviteLink inline space={space} />
          <Btn inline size="md" tone="quiet" label={t('QR code')} onClick={() => tray.open('invite', { space, locked: sessionStore.get().locked })} />
        </div>
      )}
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

const MicCheckCard = lazy(() => import('@/components/MicDoctor').then((m) => ({ default: m.MicCheckCard })))

/**
 * The mic check, the first time you are in a call on a network with no sound place (once per device when the network
 * is unknown): 5 seconds of talking set the filter, the gate and the mic volume for the room. Once shown it stays
 * until it is closed, so its result and Undo outlive the place it saves.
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

  // The card you tapped travels here and becomes the header.
  useLayoutEffect(() => {
    const trip = takeTravel(sessionStore.get().space, ['home', 'invite', 'header', 'flip'])
    const root = view.current
    if (!trip || !root) return
    const hdr = root.querySelector<HTMLElement>('.rcard.hdr')
    // The app's bar stays where it is; only the room's own controls arrive with the room.
    const dock = root.querySelector<HTMLElement>('.ab-room')
    const people = [...root.querySelectorAll<HTMLElement>('.person')]
    if (!hdr) return
    hdr.style.visibility = 'hidden'
    people.forEach((p) => p.querySelectorAll<HTMLElement>('.pc,.nm,.sub').forEach((n) => (n.style.opacity = '0')))
    if (dock) dock.style.opacity = '0'
    const raf = requestAnimationFrame(() => {
      people.forEach((p) => p.querySelectorAll<HTMLElement>('.pc,.nm,.sub').forEach((n) => (n.style.opacity = '')))
      void flyIn(trip, { hdr, people: [...root.querySelectorAll<HTMLElement>('.person')], dock })
    })
    return () => cancelAnimationFrame(raf)
    // once, when the room first appears
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useHotkeys(
    {
      m: instantly(toggleMute),
      d: instantly(toggleDeafen),
      t: focusChat,
      c: toggleChat,
      s: toggleSounds,
      r: () => void requestReplay(),
      k: () => void clipNow(),
      '?': () => tray.toggle('settings.keys'),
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
      focusChat()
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
    <main ref={view} className="pg-room room" data-tray-inert aria-label={t('Room')} data-panel={lay === 'wide' && panelOpen ? 'open' : 'closed'}>
      <div className="ui-drag rm-titlebar" aria-hidden="true" />
      <div className="room-main">
        <div className="hdr-slot">
          <RoomHeader
            space={space}
            channels={pills.length ? pills : [{ id: 'lobby', name: 'Lobby', count: 0, active: true }]}
            here={t('{n} here', { n: here })}
            canMove={online}
            onMove={moveToChannel}
            onChannels={() => tray.open('channels')}
            onNewChannel={() => tray.open('newchannel')}
            inviteLabel={squad ? 'Squad' : undefined}
            onInvite={() => (squad ? tray.open('squad', { space }) : tray.open('invite', { space, locked }))}
          >
            <VoiceLine />
          </RoomHeader>
        </div>
        <div className="stage">
          <MicRow />
          <MicCheckSlot />
          <People alone={alone} />
        </div>
        <RoomActions />
      </div>
    </main>
  )
}
