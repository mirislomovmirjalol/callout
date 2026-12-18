// The desktop sidebar, like Music, Finder or Discord: the places with their names, the room you are in (who is in
// it and its call controls), Record and Phone, then you and Settings at the bottom. Narrow windows (or a click on
// the fold button) leave the icons only, with their names on hover. Content sits right of it (--side-w, ui/frame.css).
// Styles: ui/screens/shell.css (prefix sb-).
import { useLayoutEffect, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react'
import { Glyph, Icon, type IconName } from '@/components/Icon'
import { PersonCircle } from '@/components/PersonCircle'
import { goPlace, loadMoments, placeOf, type Place } from '@/components/shell/places'
import { openPlanBuilder } from '@/components/tactics/open-builder'
import { tray } from '@/components/tray/tray-store'
import { personIndex, useAccount } from '@/lib/account'
import { colorVar, spaceTitle } from '@/lib/identity'
import { t } from '@/lib/i18n'
import { useMyColor } from '@/lib/me'
import { useRoomLook } from '@/lib/recent'
import { useRoute } from '@/lib/router'
import { sessionStore } from '@/lib/session-state'
import { useSetting } from '@/lib/settings'
import { useStore } from '@/lib/store'
import { cn } from '@/lib/utils'
import { layoutStore } from '@/lib/layout'
import { DockButton, SIDE_FULL_MIN, TalkChip, phone, settings, sideStore, toggleSide, useCall, useCallButtons, useRecord } from './controls'

let lastTip = 0
/** Hover names in the icons-only sidebar: the first waits, the next come at once (as in the dock). */
const tipTiming = {
  onPointerEnter: (e: React.PointerEvent<HTMLElement>) => {
    e.currentTarget.querySelector('.ui-tip')?.classList.toggle('instant', Date.now() - lastTip < 500)
    lastTip = Date.now()
  },
  onPointerLeave: () => (lastTip = Date.now()),
}

interface ItemProps {
  icon: ReactNode
  label: string
  current?: boolean
  rec?: boolean
  onClick: () => void
  onKeyDown?: (e: KeyboardEvent<HTMLButtonElement>) => void
}

/** One row: icon and name. The name is the accessible name; folded, it shows on hover. */
function Item({ icon, label, current, rec, onClick, onKeyDown }: ItemProps) {
  return (
    <button type="button" className="sb-item" aria-current={current ? 'page' : undefined} aria-label={label} onClick={onClick} onKeyDown={onKeyDown} {...tipTiming}>
      <span className="sb-ic">
        {icon}
        {rec && <span className="ab-rec" aria-hidden="true" />}
      </span>
      <span className="sb-lab" aria-hidden="true">
        {label}
      </span>
      <span className="ui-tip" aria-hidden="true">
        <span>{label}</span>
      </span>
    </button>
  )
}

const ic = (name: IconName) => <Icon name={name} size={20} />

/** Up and down move between the rows of a group, like a native list. */
function arrows(e: KeyboardEvent<HTMLButtonElement>) {
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
  const group = e.currentTarget.closest('[data-rows]')
  if (!group) return
  const rows = [...group.querySelectorAll<HTMLButtonElement>('.sb-item')]
  const i = rows.indexOf(e.currentTarget)
  const next = rows[(i + (e.key === 'ArrowDown' ? 1 : rows.length - 1)) % rows.length]
  if (!next) return
  e.preventDefault()
  next.focus()
}

function Places({ call }: { call: boolean }) {
  const place = placeOf(useRoute())
  const rows: Array<{ id: Place; label: string; icon: IconName }> = [
    { id: 'room', label: call ? t('Room') : t('Home'), icon: call ? 'headphones' : 'home' },
    { id: 'moments', label: t('Moments'), icon: 'film' },
    { id: 'plans', label: t('Plans'), icon: 'plan' },
  ]
  const i = rows.findIndex((r) => r.id === place)
  return (
    <nav className="sb-places" aria-label={t('Places')} data-rows="" style={{ '--i': i } as CSSProperties} onPointerEnter={() => void loadMoments()}>
      <span className="sb-hl" aria-hidden="true" />
      {rows.map((r) => (
        <div key={r.id} className="sb-row">
          <Item
            icon={
              <>
                {ic(r.icon)}
                {r.id === 'room' && call && <span className="ab-call" aria-hidden="true" />}
              </>
            }
            label={r.label}
            current={r.id === place}
            onClick={() => goPlace(r.id)}
            onKeyDown={arrows}
          />
          {r.id === 'plans' && (
            <button type="button" className="sb-add" aria-label={t('New plan')} onClick={() => openPlanBuilder()} {...tipTiming}>
              <Icon name="plus" size={16} stroke={2} />
              <span className="ui-tip" aria-hidden="true">
                <span>{t('New plan')}</span>
              </span>
            </button>
          )}
        </div>
      ))}
    </nav>
  )
}

/** The room you are in: its name, who is in your channel, and the call's controls. */
function Room({ full }: { full: boolean }) {
  const space = useStore(sessionStore, (s) => s.space)
  const peers = useStore(sessionStore, (s) => s.peers)
  const name = useStore(sessionStore, (s) => s.name)
  const selfId = useStore(sessionStore, (s) => s.selfId)
  const channels = useStore(sessionStore, (s) => s.channels)
  const speaking = useStore(sessionStore, (s) => s.transmitting && !s.muted && !s.deafened)
  const muted = useStore(sessionStore, (s) => (s.deafened ? 'deafened' : s.muted ? 'muted' : null))
  const look = useRoomLook(space)
  const ptt = useSetting('transmitMode') === 'ptt'
  const b = useCallButtons()
  const myColor = channels.flatMap((c) => c.members).find((m) => m.id === selfId)?.color ?? 0
  const people = [{ id: 'me', name, color: myColor, live: speaking, badge: muted } as const, ...peers.map((p) => ({ id: p.id, name: p.name, color: p.color, live: p.speaking, badge: p.deafened ? ('deafened' as const) : p.muted ? ('muted' as const) : null }))]
  const SHOWN = 6
  const more = people.length - SHOWN
  const title = spaceTitle(space)
  return (
    <section className="sb-room" aria-label={t('Room')} style={{ '--c': colorVar(look.color) } as CSSProperties}>
      {full && (
        <div className="sb-room-head">
          <span className="sb-tile" aria-hidden="true">
            <Glyph name={look.glyph} size={18} />
          </span>
          <span className="sb-room-id">
            <span className="sb-room-nm">{title}</span>
            <span className="sb-room-st">{t('{n} here', { n: people.length })}</span>
          </span>
        </div>
      )}
      {full && (
        <ul className="sb-people" aria-label={t('In your channel')}>
          {people.slice(0, SHOWN).map((p) => (
            <li key={p.id} className="sb-person">
              <PersonCircle name={p.name} color={p.color} size={22} live={p.live} badge={p.badge} />
              <span className="sb-pnm">{p.name}</span>
            </li>
          ))}
          {more > 0 && <li className="sb-more">{t('+{n} more', { n: more })}</li>}
        </ul>
      )}
      {full && ptt && <TalkChip />}
      <div className="sb-ctrls" role="toolbar" aria-label={t('Call')} aria-orientation={full ? 'horizontal' : 'vertical'}>
        <DockButton {...b.mic} />
        <DockButton {...b.sound} word={undefined} />
        <DockButton {...b.voice} word={undefined} />
        <DockButton {...b.chat} />
        <DockButton {...b.sounds} word={undefined} />
        <DockButton {...b.leave} word={undefined} />
      </div>
    </section>
  )
}

/** You (account, or your nickname) and Settings. */
function Me() {
  const user = useAccount((s) => s.user)
  const available = useAccount((s) => s.available)
  const incoming = useAccount((s) => s.incoming.length)
  const nickname = useSetting('nickname')
  const myColor = useMyColor()
  const s = settings()
  const who = user ? (
    <PersonCircle name={user.name} color={personIndex(user.color)} glyph={user.glyph} size={24} />
  ) : (
    <PersonCircle name={nickname || '?'} color={myColor} size={24} />
  )
  return (
    <div className="sb-foot" data-rows="">
      {user ? (
        <Item icon={<span className={cn('sb-me', incoming > 0 && 'dot')}>{who}</span>} label={user.name} onClick={() => tray.open('account')} onKeyDown={arrows} />
      ) : available ? (
        <Item icon={<span className="sb-me">{who}</span>} label={t('Sign in')} onClick={() => tray.open('signin')} onKeyDown={arrows} />
      ) : null}
      <Item icon={ic(s.icon)} label={s.label} onClick={s.onClick} onKeyDown={arrows} />
    </div>
  )
}

/** The fold button: the window's own sidebar toggle, like a Mac app's. */
function Fold({ side }: { side: 'full' | 'icons' }) {
  const narrow = useStore(layoutStore, (s) => s.width < SIDE_FULL_MIN)
  const folded = useStore(sideStore, (s) => s.folded)
  if (narrow && !folded) return null
  const label = side === 'full' ? t('Hide names') : t('Show names')
  return (
    <button
      type="button"
      className="sb-fold"
      aria-label={label}
      aria-expanded={side === 'full'}
      onClick={() => {
        // The content slides with the sidebar for a moment (ui/frame.css), then layout is plain again.
        const root = document.documentElement
        root.setAttribute('data-side-moving', '')
        window.setTimeout(() => root.removeAttribute('data-side-moving'), 520)
        toggleSide()
      }}
      {...tipTiming}
    >
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="3.5" y="4.5" width="17" height="15" rx="3" />
        <path d="M9.5 4.5v15" />
      </svg>
      <span className="ui-tip" aria-hidden="true">
        <span>{label}</span>
      </span>
    </button>
  )
}

export function Sidebar({ side }: { side: 'full' | 'icons' }): ReactNode {
  const call = useCall()
  const rec = useRecord()
  const full = side === 'full'
  const p = phone()
  // The frame makes room for it.
  useLayoutEffect(() => {
    const root = document.documentElement
    root.dataset.bar = 'sidebar'
    root.dataset.side = side
    return () => {
      delete root.dataset.side
      if (root.dataset.bar === 'sidebar') delete root.dataset.bar
    }
  }, [side])
  return (
    <aside className="sb" data-side={side} aria-label={t('Sidebar')}>
      <div className="sb-top ui-drag">
        <Fold side={side} />
      </div>
      <div className="sb-scroll">
        <Places call={call} />
        {call && <Room full={full} />}
        <div className="sb-tools" data-rows="">
          {rec && <Item icon={ic(rec.icon)} label={full ? (rec.word ?? rec.label) : rec.label} rec={rec.rec} onClick={rec.onClick} onKeyDown={arrows} />}
          <Item icon={ic(p.icon)} label={p.label} onClick={p.onClick} onKeyDown={arrows} />
        </div>
      </div>
      <Me />
    </aside>
  )
}

