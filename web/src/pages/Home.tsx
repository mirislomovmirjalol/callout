import '@/design/friends.css'
import { useMyColor } from '@/lib/me'
import { useLayoutEffect, useRef, useState } from 'react'
import { Icon } from '@/components/Icon'
import { PersonCircle } from '@/components/PersonCircle'
import { HomeCard, TileCard } from '@/components/RoomCard'
import { tray } from '@/components/tray/tray-store'
import { personIndex, useAccount, type Friend } from '@/lib/account'
import { appLink } from '@/lib/app-link'
import { enterSpace } from '@/lib/enter'
import { roomOfSquad, spaceTitle } from '@/lib/identity'
import { removeRecent, timeAgo, useRecent } from '@/lib/recent'
import { navigate } from '@/lib/router'
import { updateSettings, useSetting } from '@/lib/settings'
import { clearTravel, captureCard, flyOut, peekTravel } from '@/lib/travel'

/** A stable colour for the circle before the server hands one out. */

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

export function Home() {
  const nickname = useSetting('nickname')
  const myColor = useMyColor()
  const allRecent = useRecent()
  // Squads have their own cards below (with the account's look); the saved list keeps only temporary rooms.
  const recent = allRecent.filter((r) => !r.space.startsWith('sq-'))
  const available = useAccount((s) => s.available)
  const user = useAccount((s) => s.user)
  const squads = useAccount((s) => s.squads)
  const incoming = useAccount((s) => s.incoming.length)
  const [hint, setHint] = useState(false)
  const root = useRef<HTMLElement>(null)
  const field = useRef<HTMLInputElement>(null)

  // Coming back from a room: its header shrinks into its card here.
  useLayoutEffect(() => {
    const t = peekTravel()
    if (!t || t.kind !== 'out') return
    clearTravel()
    const card = root.current?.querySelector<HTMLElement>(`.rcard[data-space="${CSS.escape(t.space)}"]`)
    if (!card) return
    const items = [...root.current!.querySelectorAll<HTMLElement>('.col > *')]
    void flyOut(t, card, items)
  }, [])

  const open = (space: string, card: HTMLElement) => {
    if (!nickname.trim()) {
      setHint(true)
      field.current?.focus()
      return
    }
    // Runs inside the click: the call code creates its AudioContext right here.
    captureCard(card, space, 'home', true)
    enterSpace(space)
  }

  const newRoom = () => {
    if (!nickname.trim()) {
      setHint(true)
      field.current?.focus()
      return
    }
    tray.open('newroom')
  }

  return (
    <main ref={root} className="view pg-home" data-tray-inert aria-label="Home">
      <div className="col">
        <div className="top">
          <label className="me">
            <PersonCircle name={nickname} color={myColor} size={28} />
            <input
              ref={field}
              id="me-name"
              value={nickname}
              maxLength={24}
              autoComplete="nickname"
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
                  newRoom()
                }
              }}
            />
          </label>
          {available && (
            <button type="button" className={`ibtn${incoming > 0 ? ' dot' : ''}`} aria-label={user ? 'Account' : 'Sign in'} onClick={() => tray.open(user ? 'account' : 'signin')}>
              <Icon name="user" size={22} />
            </button>
          )}
          <button type="button" className="ibtn only-phone" aria-label="Settings" onClick={() => tray.open('settings')}>
            <Icon name="sliders" size={22} />
          </button>
        </div>
        {hint && nickname.trim() === '' && (
          <p id="name-hint" role="status" className="hint-line bad">
            Type your name first, so the squad knows who is who.
          </p>
        )}

        <div className="sec rooms-head">
          <h1 className="h1">Rooms</h1>
          <button type="button" className="plus" aria-label="New room" onClick={newRoom}>
            <Icon name="plus" size={18} stroke={2} />
          </button>
        </div>

        <div className="rgrid">
          {recent.map((r) => (
            <div key={r.space} className="cardwrap" {...longPress(() => tray.open('removeroom', { space: r.space }))}>
              <HomeCard space={r.space} sub={timeAgo(r.at)} onClick={(e) => open(r.space, e.currentTarget)} />
              <button type="button" className="drop" aria-label={`Remove ${spaceTitle(r.space)} from the list`} onClick={() => removeRecent(r.space)}>
                <Icon name="x" size={16} stroke={2} />
              </button>
            </div>
          ))}
          {squads.map((q) => (
            <div key={q.id} className="cardwrap" {...longPress(() => tray.open('squad', { space: q.room }))}>
              <HomeCard space={q.room} sub={`${q.members} ${q.members === 1 ? 'member' : 'members'}${q.locked ? ', locked' : ''}`} onClick={(e) => open(q.room, e.currentTarget)} />
              <button type="button" className="drop" aria-label={`${q.name} settings`} onClick={() => tray.open('squad', { space: q.room })}>
                <Icon name="sliders" size={16} stroke={2} />
              </button>
            </div>
          ))}
          {recent.length === 0 && squads.length === 0 && <TileCard icon="plus" label="New room" onClick={newRoom} />}
          <TileCard icon="link" label="Join with a link" onClick={() => tray.open('join')} />
        </div>

        {user && <FriendsRow onJoin={(room) => enterSpace(room)} />}

        <p className="foot-links">
          <a
            href="/download"
            onClick={(e) => {
              e.preventDefault()
              navigate('/download')
            }}
          >
            Get the desktop app
          </a>
          <a href={appLink('')}>Open in app</a>
        </p>
      </div>
    </main>
  )
}

/** Friends, online first. A friend who is in a squad you are in has a Join pill: one tap and you are in. */
function FriendsRow({ onJoin }: { onJoin: (room: string) => void }) {
  const friends = useAccount((s) => s.friends)
  const presence = useAccount((s) => s.presence)
  const squads = useAccount((s) => s.squads)
  const rank = (f: Friend) => (presence[f.uid]?.squad ? 0 : presence[f.uid]?.online ? 1 : 2)
  const list = [...friends].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name))
  return (
    <section className="friends" aria-label="Friends">
      <div className="sec">
        <h2>Friends</h2>
      </div>
      {list.length === 0 ? (
        <p className="note" style={{ margin: 0 }}>
          No friends yet. Add people from a squad, or send them your link in Account, Friends.
        </p>
      ) : (
        <div className="frow">
          {list.map((f) => {
            const p = presence[f.uid]
            const mine = p?.squad ? squads.find((q) => q.id === p.squad!.id) : undefined
            const status = p?.squad ? p.squad.name : p?.online ? 'Online' : 'Offline'
            const inner = (
              <>
                <PersonCircle name={f.name} color={personIndex(f.color)} glyph={f.glyph} size={56} />
                <span className="nm">{f.name}</span>
                <span className={`st${p?.online ? ' on' : ''}`}>{status}</span>
                {mine && <span className="join">Join</span>}
              </>
            )
            const cls = `fr${p?.online ? '' : ' off'}`
            return mine ? (
              <button key={f.uid} type="button" className={cls} data-uid={f.uid} aria-label={`${f.name} is in ${mine.name}. Join`} onClick={() => onJoin(roomOfSquad(mine.id))}>
                {inner}
              </button>
            ) : (
              <div key={f.uid} className={cls} data-uid={f.uid} role="group" aria-label={`${f.name}, ${status}`}>
                {inner}
              </div>
            )
          })}
        </div>
      )}
    </section>
  )
}
