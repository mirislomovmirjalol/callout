import '@/design/friends.css'
import { useMyColor } from '@/lib/me'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Icon } from '@/components/Icon'
import { PersonCircle } from '@/components/PersonCircle'
import { BigCard, RoomRow } from '@/components/RoomCard'
import { ServiceSwitch } from '@/components/shell/Services'
import { tray } from '@/components/tray/tray-store'
import { Btn } from '@/components/tray/ui'
import { personIndex, useAccount, type Friend, type SquadSummary } from '@/lib/account'
import { enterSpace } from '@/lib/enter'
import { roomOfSquad, spaceTitle } from '@/lib/identity'
import { dismissInstall, useInstallRow } from '@/lib/install'
import { peekLine, usePeek } from '@/lib/peek'
import { removeRecent, timeAgo, useRecent } from '@/lib/recent'
import { updateSettings, useSetting } from '@/lib/settings'
import { clearTravel, captureCard, flyOut, peekTravel } from '@/lib/travel'

/** Touch and pen: holding a card opens its remove tray. The click that ends the hold is swallowed. */
function longPress(fire: () => void) {
  let timer = 0
  let fired = false
  const stop = () => window.clearTimeout(timer)
  return {
    onPointerDown: (e: React.PointerEvent) => {
      if (e.pointerType === 'mouse') return
      fired = false
      stop()
      timer = window.setTimeout(() => {
        fired = true
        fire()
      }, 520)
    },
    onPointerUp: stop,
    onPointerLeave: stop,
    onPointerCancel: stop,
    onPointerMove: (e: React.PointerEvent) => {
      if (Math.abs(e.movementX) + Math.abs(e.movementY) > 6) stop()
    },
    onContextMenu: (e: React.MouseEvent) => {
      if ((e.nativeEvent as PointerEvent).pointerType !== 'mouse') e.preventDefault()
    },
    onClickCapture: (e: React.MouseEvent) => {
      if (fired) {
        fired = false
        e.preventDefault()
        e.stopPropagation()
      }
    },
  }
}

interface HomeRoom {
  space: string
  /** What to say when the server cannot tell who is in. */
  fallback: string
  squad?: SquadSummary
  at?: number
}

export function Home() {
  const nickname = useSetting('nickname')
  const myColor = useMyColor()
  const allRecent = useRecent()
  const available = useAccount((s) => s.available)
  const user = useAccount((s) => s.user)
  const squads = useAccount((s) => s.squads)
  const incoming = useAccount((s) => s.incoming.length)
  const installRow = useInstallRow()
  const [hint, setHint] = useState(false)
  const root = useRef<HTMLElement>(null)
  const field = useRef<HTMLInputElement>(null)

  // Your rooms, the one you were in last first. Squads are rooms like any other: they sit among them by when you were last there.
  const rooms = useMemo<HomeRoom[]>(() => {
    const out: HomeRoom[] = []
    const seen = new Set<string>()
    for (const r of allRecent) {
      const squad = squads.find((q) => q.room === r.space)
      if (r.space.startsWith('sq-') && !squad) continue
      seen.add(r.space)
      out.push({ space: r.space, fallback: `Last here ${timeAgo(r.at)}`, squad, at: r.at })
    }
    for (const q of squads) {
      if (!seen.has(q.room)) out.push({ space: q.room, fallback: `${q.members} ${q.members === 1 ? 'member' : 'members'}`, squad: q })
    }
    return out
  }, [allRecent, squads])
  const peek = usePeek(useMemo(() => rooms.slice(0, 8).map((r) => r.space), [rooms]))

  const first = rooms.length === 0
  const [a, ...others] = rooms

  // Coming back from a room: its header shrinks into its card here.
  useLayoutEffect(() => {
    const t = peekTravel()
    if (!t || t.kind !== 'out') return
    clearTravel()
    const card = root.current?.querySelector<HTMLElement>(`.rcard[data-space="${CSS.escape(t.space)}"]`)
    if (!card) return
    const items = [...root.current!.querySelectorAll<HTMLElement>('.hfade')]
    void flyOut(t, card, items)
  }, [])

  const needName = () => {
    if (nickname.trim()) return false
    setHint(true)
    field.current?.focus()
    return true
  }

  const open = (space: string, card: HTMLElement) => {
    if (needName()) return
    // Runs inside the click: the call code creates its AudioContext right here.
    captureCard(card, space, 'home', true)
    enterSpace(space)
  }

  const newRoom = () => {
    if (needName()) return
    tray.open('newroom')
  }
  const joinLink = () => tray.open('join')

  const nameField = (big: boolean) => (
    <input
      ref={field}
      id="me-name"
      className={big ? 'first-name' : undefined}
      value={nickname}
      maxLength={24}
      autoComplete="nickname"
      autoCapitalize="words"
      enterKeyHint="go"
      placeholder="Your name"
      aria-label="Your name"
      aria-describedby={hint ? 'name-hint' : undefined}
      aria-invalid={hint && nickname.trim() === ''}
      onChange={(e) => {
        updateSettings({ nickname: e.target.value })
        if (e.target.value.trim()) setHint(false)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault()
          if (first) newRoom()
          else (e.target as HTMLInputElement).blur()
        }
      }}
    />
  )

  const hintLine = hint && nickname.trim() === '' && (
    <p id="name-hint" role="status" className="hint-line bad">
      Type your name first, so your friends know who is who.
    </p>
  )

  const settings = (
    <button type="button" className="ibtn" aria-label="Settings" onClick={() => tray.open('settings')}>
      <Icon name="sliders" size={22} />
    </button>
  )

  if (first) {
    return (
      <main ref={root} className="view pg-home" data-first data-tray-inert aria-label="Home">
        <div className="home">
          <div className="top hfade">
            <span className="grow" />
            <ServiceSwitch className="svc-wide" />
            {settings}
          </div>
          <div className="hblocks">
            <section className="ha first-a" aria-label="You">
              <PersonCircle name={nickname} color={myColor} size={112} />
              {nameField(true)}
              {hintLine}
            </section>
            <section className="hb first-b hfade" aria-label="Start">
              <Btn label="Start a room" onClick={newRoom} />
              <Btn label="I have a link" tone="quiet" onClick={joinLink} />
              {available && !user && (
                <button type="button" className="text-btn" onClick={() => tray.open('signin')}>
                  Sign in
                </button>
              )}
            </section>
          </div>
        </div>
      </main>
    )
  }

  const status = (r: HomeRoom) => peekLine(peek[r.space], r.fallback)
  const rowOf = (r: HomeRoom) => (
    <div key={r.space} {...longPress(() => (r.squad ? tray.open('squad', { space: r.space }) : tray.open('removeroom', { space: r.space })))}>
      <RoomRow space={r.space} status={status(r)} onOpen={(sq) => open(r.space, sq)}>
        {r.squad ? (
          <button type="button" className="rr-x show" aria-label={`${r.squad.name} settings`} onClick={() => tray.open('squad', { space: r.space })}>
            <Icon name="sliders" size={18} />
          </button>
        ) : (
          <button type="button" className="rr-x" aria-label={`Remove ${spaceTitle(r.space)} from the list`} onClick={() => removeRecent(r.space)}>
            <Icon name="x" size={16} stroke={2} />
          </button>
        )}
      </RoomRow>
    </div>
  )

  return (
    <main ref={root} className="view pg-home" data-tray-inert aria-label="Home">
      <div className="home">
        <div className="top hfade">
          {user ? (
            <button type="button" className={`me-c${incoming > 0 ? ' dot' : ''}`} aria-label="Account" onClick={() => tray.open('account')}>
              <PersonCircle name={nickname} color={myColor} size={32} />
            </button>
          ) : (
            <span className="me-c">
              <PersonCircle name={nickname} color={myColor} size={32} />
            </span>
          )}
          <label className="me">{nameField(false)}</label>
          <ServiceSwitch className="svc-wide" />
          {available && !user && (
            <button type="button" className="pill-btn quiet" onClick={() => tray.open('signin')}>
              Sign in
            </button>
          )}
          {settings}
        </div>
        {hintLine}

        <div className="hblocks">
          <section className="ha" aria-label="Your room">
            <div {...longPress(() => (a.squad ? tray.open('squad', { space: a.space }) : tray.open('removeroom', { space: a.space })))} className="bigwrap">
              <BigCard
                space={a.space}
                status={status(a)}
                people={peek[a.space]?.people}
                n={peek[a.space]?.n}
                shifted={!!a.squad}
                onClick={(e) => open(a.space, e.currentTarget)}
              />
              {a.squad && (
                <button type="button" className="bc-set" aria-label={`${a.squad.name} settings`} onClick={() => tray.open('squad', { space: a.space })}>
                  <Icon name="sliders" size={18} />
                </button>
              )}
            </div>
          </section>

          <section className="hb" aria-label="More">
            {others.length > 0 && <div className="rrows hfade">{others.map(rowOf)}</div>}
            {user && <FriendsRow onJoin={(room) => enterSpace(room)} />}
            <div className="pills hfade">
              <button type="button" className="pill-btn quiet" onClick={newRoom}>
                New room
              </button>
              <button type="button" className="pill-btn quiet" onClick={joinLink}>
                Join with a link
              </button>
            </div>
            {installRow && (
              <div className="hs-row hfade">
                <button type="button" className="hs-main" onClick={() => tray.open('homescreen')}>
                  Put Callout on your Home Screen
                </button>
                <button type="button" className="hs-x" aria-label="Hide this" onClick={dismissInstall}>
                  <Icon name="x" size={16} stroke={2} />
                </button>
              </div>
            )}
          </section>
        </div>
      </div>
    </main>
  )
}

/** Friends who are online, one scrolling row of circles. A friend who is in a squad you are in has a Join pill: one tap and you are in. Hidden when nobody is online. */
function FriendsRow({ onJoin }: { onJoin: (room: string) => void }) {
  const friends = useAccount((s) => s.friends)
  const presence = useAccount((s) => s.presence)
  const squads = useAccount((s) => s.squads)
  const rank = (f: Friend) => (presence[f.uid]?.squad ? 0 : 1)
  const list = friends.filter((f) => presence[f.uid]?.online).sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name))
  if (list.length === 0) return null
  return (
    <section className="friends hfade" aria-label="Friends online">
      <div className="frow">
        {list.map((f) => {
          const p = presence[f.uid]
          const mine = p?.squad ? squads.find((q) => q.id === p.squad!.id) : undefined
          const status = p?.squad ? p.squad.name : 'Online'
          const inner = (
            <>
              <PersonCircle name={f.name} color={personIndex(f.color)} glyph={f.glyph} size={56} />
              <span className="nm">{f.name}</span>
              <span className="st on">{status}</span>
              {mine && <span className="join">Join</span>}
            </>
          )
          return mine ? (
            <button key={f.uid} type="button" className="fr" data-uid={f.uid} aria-label={`${f.name} is in ${mine.name}. Join`} onClick={() => onJoin(roomOfSquad(mine.id))}>
              {inner}
            </button>
          ) : (
            <div key={f.uid} className="fr" data-uid={f.uid} role="group" aria-label={`${f.name}, ${status}`}>
              {inner}
            </div>
          )
        })}
      </div>
    </section>
  )
}
