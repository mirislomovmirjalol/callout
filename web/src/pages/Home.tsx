import { useLayoutEffect, useRef, useState } from 'react'
import { Icon } from '@/components/Icon'
import { PersonCircle } from '@/components/PersonCircle'
import { HomeCard, TileCard } from '@/components/RoomCard'
import { tray } from '@/components/tray/tray-store'
import { appLink } from '@/lib/app-link'
import { enterSpace } from '@/lib/enter'
import { spaceTitle } from '@/lib/identity'
import { removeRecent, timeAgo, useRecent } from '@/lib/recent'
import { navigate } from '@/lib/router'
import { updateSettings, useSetting } from '@/lib/settings'
import { clearTravel, captureCard, flyOut, peekTravel } from '@/lib/travel'

/** A stable colour for the circle before the server hands one out. */
const MY_COLOR = 1

export function Home() {
  const nickname = useSetting('nickname')
  const recent = useRecent()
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
            <PersonCircle name={nickname} color={MY_COLOR} size={28} />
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
            <div key={r.space} className="cardwrap">
              <HomeCard space={r.space} sub={timeAgo(r.at)} onClick={(e) => open(r.space, e.currentTarget)} />
              <button type="button" className="drop" aria-label={`Remove ${spaceTitle(r.space)} from the list`} onClick={() => removeRecent(r.space)}>
                <Icon name="x" size={16} stroke={2} />
              </button>
            </div>
          ))}
          {recent.length === 0 && <TileCard icon="plus" label="New room" onClick={newRoom} />}
          <TileCard icon="link" label="Join with a link" onClick={() => tray.open('join')} />
        </div>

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
