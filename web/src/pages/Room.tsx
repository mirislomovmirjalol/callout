import { rememberMyColor, useMyColor } from '@/lib/me'
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ChatColumn, focusChat } from '@/components/ChatColumn'
import { Dock } from '@/components/Dock'
import { Icon } from '@/components/Icon'
import { MicRow } from '@/components/MicRow'
import { PersonCircle } from '@/components/PersonCircle'
import { RoomHeader } from '@/components/RoomCard'
import { VoiceLine } from '@/components/VoiceLine'
import { tray } from '@/components/tray/tray-store'
import { useClubCheckDone, setClubCheckDone } from '@/hooks/use-onboarding'
import { useHotkeys } from '@/hooks/use-hotkeys'
import { useMediaQuery } from '@/hooks/use-media-query'
import '@/lib/debug'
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

/** Keyboard actions change instantly, with no motion (the dock buttons and circles skip their transitions for a moment). */
function instantly(action: () => void) {
  return () => {
    const root = document.documentElement
    root.dataset.kb = ''
    action()
    requestAnimationFrame(() => requestAnimationFrame(() => delete root.dataset.kb))
  }
}

/** Circle size: 84 on a phone, 96 in between, 112 on desktop (matches --ps). */
function usePs() {
  const phone = useMediaQuery('(max-width: 640px)')
  const desk = useMediaQuery('(min-width: 900px)')
  return phone ? 84 : desk ? 112 : 96
}

const openPerson = (e: React.MouseEvent<HTMLButtonElement>, id: string) =>
  tray.open('person', { id }, { anchor: e.currentTarget.querySelector<HTMLElement>('.pc') })

const Self = memo(function Self({ ps }: { ps: number }) {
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
    <button type="button" className="person" data-p="self" data-self="1" aria-label={`You${sub ? `, ${sub}` : ''}`} onClick={(e) => openPerson(e, 'self')}>
      <PersonCircle name={v.name} color={color} size={ps} live={v.speaking && v.transmitting && !off} level={level} badge={v.deafened ? 'deafened' : v.muted ? 'muted' : null} />
      <span className="nm">You</span>
      {sub && <span className="sub">{sub}</span>}
    </button>
  )
})

const Peer = memo(function Peer({ id, ps, leaving }: { id: string; ps: number; leaving?: boolean }) {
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
  // Somebody who just left is drawn from what we last knew while they scale and fade away.
  const last = useRef(live)
  if (live) last.current = live
  const v = live ?? (leaving ? last.current : null)
  const level = useStoreLevel(sessionStore, (s) => s.peers.find((p) => p.id === id)?.level ?? 0, id)
  if (!v) return null
  const sub = v.deafened ? 'Deafened' : v.muted ? 'Muted' : v.weak ? 'Weak connection' : v.away ? 'Away' : v.link === 'disconnected' || v.link === 'failed' ? 'Reconnecting' : ''
  return (
    <button type="button" className={leaving ? 'person leaving' : 'person'} data-p={id} disabled={leaving} tabIndex={leaving ? -1 : undefined} aria-hidden={leaving || undefined} aria-label={`${v.name}${sub ? `, ${sub}` : ''}`} onClick={(e) => openPerson(e, id)}>
      <PersonCircle name={v.name} color={v.color} size={ps} live={v.speaking && !v.muted && !v.deafened} level={level} dim={v.away} badge={v.deafened ? 'deafened' : v.muted ? 'muted' : null} />
      <span className="nm">{v.name}</span>
      {sub && <span className="sub">{sub}</span>}
    </button>
  )
})

/** People as circles in a centred, wrapping grid. Rows are balanced: four people are 2 and 2, never 3 and 1. */
function People() {
  const ids = useSelect(sessionStore, (s) => s.peers.map((p) => p.id), sameList)
  const present = usePresence(useMemo(() => ids.map((id) => ({ id })), [ids]), 260)
  const shownKey = present.map((p) => p.item.id).join(',')
  const ps = usePs()
  const grid = useRef<HTMLDivElement>(null)
  const [cols, setCols] = useState(Math.min(3, ids.length + 1))
  const n = ids.length + 1
  const rects = useRef(new Map<string, DOMRect>())

  useLayoutEffect(() => {
    const el = grid.current
    const col = el?.parentElement
    if (!el || !col) return
    const calc = () => {
      const gap = window.innerWidth >= 900 ? 40 : 32
      const fit = Math.max(1, Math.floor((col.clientWidth + gap) / (ps + gap)))
      const rows = Math.ceil(n / fit)
      setCols(Math.ceil(n / rows))
    }
    calc()
    const ro = new ResizeObserver(calc)
    ro.observe(col)
    return () => ro.disconnect()
  }, [n, ps])

  // People arriving or leaving: the others glide to their new places, the newcomer rises into view.
  const known = useRef<Set<string> | null>(null)
  useLayoutEffect(() => {
    const el = grid.current
    if (!el) return
    const now = new Map<string, DOMRect>()
    el.querySelectorAll<HTMLElement>('.person').forEach((p) => now.set(p.dataset.p!, p.getBoundingClientRect()))
    const before = rects.current
    if (known.current && !reducedMotion()) {
      el.querySelectorAll<HTMLElement>('.person').forEach((p) => {
        if (p.classList.contains('leaving')) {
          // Leaving: scale down and fade, on a spring, then the list drops it.
          if (!p.dataset.out) {
            p.dataset.out = '1'
            const out = new Spring(0, { ...RESIZE, eps: 0.0008 })
            out.on = (v) => {
              p.style.opacity = String(1 - v)
              p.style.transform = `scale(${1 - 0.18 * v})`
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
            p.style.transform = v ? `translateY(${20 * v}px) scale(${1 - 0.18 * v})` : ''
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
  }, [shownKey, cols])

  return (
    <div ref={grid} className="people" role="group" aria-label="People in this room" style={{ '--cols': cols, '--ps': `${ps}px` } as React.CSSProperties}>
      {present.map(({ item, leaving }) => (
        <Peer key={item.id} id={item.id} ps={ps} leaving={leaving} />
      ))}
      <Self ps={ps} />
    </div>
  )
}

/** Shown after a short beat so it never flashes while the first connections come up. */
function Alone() {
  const name = useStore(sessionStore, (s) => s.channels.find((c) => c.id === s.channel)?.name ?? 'this channel')
  const none = useStore(sessionStore, (s) => s.peers.length === 0)
  const [late, setLate] = useState(false)
  useEffect(() => {
    const t = window.setTimeout(() => setLate(true), 600)
    return () => window.clearTimeout(t)
  }, [])
  if (!none || !late) return null
  const space = sessionStore.get().space
  const squad = sessionStore.get().squad
  // A squad's invite is the host's to give.
  if (squad && squad.role !== 'host') return null
  return (
    <div className="alone">
      <span>
        <b>Just you in {name}.</b> Send the invite link to your squad.
      </span>
      <button type="button" className="pill-btn" onClick={() => (squad ? tray.open('squadinvite', { space }) : tray.open('invite', { space, locked: sessionStore.get().locked }))}>
        Show QR code
      </button>
    </div>
  )
}

function ClubNudge() {
  const done = useClubCheckDone()
  const issue = useStore(watchStore, (s) => s.issue !== null)
  if (done || issue) return null
  return (
    <div className="nudge">
      <p>
        <b>Loud room?</b> <span>A 10-second check fixes your mic.</span>
      </p>
      <button type="button" className="pill-btn" onClick={() => tray.open('doctor')}>
        Check my mic
      </button>
      <button type="button" className="x" aria-label="Dismiss" onClick={setClubCheckDone}>
        <Icon name="x" size={18} stroke={2} />
      </button>
    </div>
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

  useEffect(() => {
    document.title = `${space} · Callout`
    return () => {
      document.title = 'Callout'
    }
  }, [space])

  // The card you tapped travels here and becomes the header.
  useLayoutEffect(() => {
    const t = takeTravel(sessionStore.get().space, ['home', 'header', 'flip'])
    const root = view.current
    if (!t || !root) return
    const hdr = root.querySelector<HTMLElement>('.rcard.hdr')
    const dock = document.querySelector<HTMLElement>('.dockwrap')
    const people = [...root.querySelectorAll<HTMLElement>('.person')]
    if (!hdr) return
    hdr.style.visibility = 'hidden'
    people.forEach((p) => p.querySelectorAll<HTMLElement>('.pc,.nm,.sub').forEach((n) => (n.style.opacity = '0')))
    if (dock) dock.style.opacity = '0'
    const raf = requestAnimationFrame(() => {
      people.forEach((p) => p.querySelectorAll<HTMLElement>('.pc,.nm,.sub').forEach((n) => (n.style.opacity = '')))
      void flyIn(t, { hdr, people: [...root.querySelectorAll<HTMLElement>('.person')], dock })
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
      c: () => document.querySelector<HTMLElement>('.dbtn[aria-label="Chat"]')?.click(),
      s: () => tray.toggle('sounds'),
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

  return (
    <>
      <main ref={view} className="view pg-room" data-tray-inert aria-label="Room">
        <div className="col">
          <div className="hdr-slot">
            <RoomHeader
              space={space}
              channels={pills.length ? pills : [{ id: 'lobby', name: 'Lobby', count: 0, active: true }]}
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
          <MicRow />
          <ClubNudge />
          <People />
          <Alone />
        </div>
      </main>
      <Dock />
      <ChatColumn />
    </>
  )
}
