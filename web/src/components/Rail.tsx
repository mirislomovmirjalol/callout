import { useEffect, useRef } from 'react'
import { Glyph, Icon } from '@/components/Icon'
import { PersonCircle } from '@/components/PersonCircle'
import { tray } from '@/components/tray/tray-store'
import { enterSpace } from '@/lib/enter'
import { colorVar, spaceTitle } from '@/lib/identity'
import { leaveSession } from '@/lib/join'
import { useAccount } from '@/lib/account'
import { useMyColor } from '@/lib/me'
import { useRecent } from '@/lib/recent'
import { navigate, useRoute } from '@/lib/router'
import { sessionStore } from '@/lib/session-state'
import { settingsStore, useSetting } from '@/lib/settings'
import { RESIZE, Spring, reducedMotion } from '@/lib/spring'
import { captureCard } from '@/lib/travel'
import { useStore } from '@/lib/store'

/** Desktop only (CSS hides it below 900px): you, your rooms, new room, join with a link, settings. */
export function Rail() {
  const route = useRoute()
  const saved = useRecent()
  const squads = useAccount((s) => s.squads)
  const available = useAccount((s) => s.available)
  const user = useAccount((s) => s.user)
  // Temporary rooms from this device, then every squad of the account (with its own look).
  const recent = [
    ...saved.filter((r) => !r.space.startsWith('sq-')),
    ...squads.map((q) => ({ space: q.room, color: q.color, glyph: q.glyph })),
  ]
  const nickname = useSetting('nickname')
  const myColor = useMyColor()
  const phase = useStore(sessionStore, (s) => s.phase)
  const active = route.page === 'room' ? route.space : null
  const rail = useRef<HTMLElement>(null)
  const ind = useRef<HTMLSpanElement>(null)
  const spring = useRef<Spring | null>(null)
  const shown = useRef(false)

  useEffect(() => {
    const node = ind.current
    if (!node) return
    spring.current ??= new Spring(0, { ...RESIZE, eps: 0.05 })
    const sp = spring.current
    sp.on = (v) => (node.style.transform = `translateY(${v}px)`)
    const target = active ? rail.current?.querySelector<HTMLElement>(`[data-room="${CSS.escape(active)}"]`) : null
    if (!target) {
      node.style.opacity = '0'
      shown.current = false
      return
    }
    const y = target.offsetTop + (target.offsetHeight - 24) / 2
    if (!shown.current || reducedMotion()) sp.set(y)
    else void sp.to(y)
    shown.current = true
    node.style.opacity = '1'
  }, [active, recent.length])

  const open = (space: string) => {
    if (space === active && phase === 'room') return
    if (!settingsStore.get().nickname.trim()) {
      navigate('/')
      return
    }
    const card = document.querySelector<HTMLElement>(`.pg-home .rcard[data-space="${CSS.escape(space)}"]`)
    if (card) captureCard(card, space, 'home', true)
    leaveSession()
    enterSpace(space)
  }

  return (
    <nav id="rail" ref={rail} aria-label="Rooms">
      <span ref={ind} className="ind" aria-hidden="true" />
      <button
        type="button"
        className="rme"
        aria-label={nickname.trim() ? `${nickname.trim()}, you` : 'You'}
        onClick={() => {
          if (phase === 'room') tray.open('person', { id: 'self' })
          else {
            navigate('/')
            window.setTimeout(() => document.getElementById('me-name')?.focus(), 30)
          }
        }}
      >
        <PersonCircle name={nickname} color={myColor} size={38} />
      </button>
      <span className="rgap" />
      {recent.map((r) => {
        const look = { color: r.color, glyph: r.glyph }
        return (
          <button
            key={r.space}
            type="button"
            className="rbtn rr"
            data-room={r.space}
            data-col={look.color}
            style={{ '--c': colorVar(look.color) } as React.CSSProperties}
            aria-label={spaceTitle(r.space)}
            aria-current={r.space === active ? 'true' : undefined}
            onClick={() => open(r.space)}
          >
            <Glyph name={look.glyph} size={22} />
            <span className="rtip" aria-hidden="true">
              <b>{spaceTitle(r.space)}</b>
            </span>
          </button>
        )
      })}
      <button type="button" className="rbtn rp" aria-label="New room" onClick={() => tray.open('newroom')}>
        <Icon name="plus" size={22} stroke={2} />
        <span className="rtip" aria-hidden="true">
          <b>New room</b>
        </span>
      </button>
      <button type="button" className="rbtn rj" aria-label="Join with a link" onClick={() => tray.open('join')}>
        <Icon name="link" size={20} />
        <span className="rtip" aria-hidden="true">
          <b>Join with a link</b>
        </span>
      </button>
      <span className="rspace" />
      {phase === 'room' && (
        <button type="button" className="rbtn rs" aria-label="Phone" onClick={() => tray.toggle('phone')}>
          <Icon name="phone" size={20} />
          <span className="rtip" aria-hidden="true">
            <b>Phone</b>
          </span>
        </button>
      )}
      {available && (
        <button type="button" className="rbtn rs" aria-label={user ? 'Account' : 'Sign in'} onClick={() => tray.open(user ? 'account' : 'signin')}>
          <Icon name="user" size={22} />
          <span className="rtip" aria-hidden="true">
            <b>{user ? 'Account' : 'Sign in'}</b>
          </span>
        </button>
      )}
      <button type="button" className="rbtn rs" aria-label="Settings" onClick={() => tray.open('settings')}>
        <Icon name="sliders" size={22} />
        <span className="rtip" aria-hidden="true">
          <b>Settings</b>
        </span>
      </button>
    </nav>
  )
}
