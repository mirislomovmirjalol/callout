import '@/ui/screens/home.css'
import { useMyColor } from '@/lib/room/me'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { Icon } from '@/components/Icon'
import { PersonCircle } from '@/components/PersonCircle'
import { BigCard, RoomRow } from '@/components/room/RoomCard'
import { Setup } from '@/components/settings/Setup'
import { tray } from '@/components/tray/tray-store'
import { Btn, IconButton, Info, Note, Row, Sq, ToggleRow } from '@/ui/kit'
import { openPlanBuilder } from '@/components/tactics/open-builder'
import { readJoinInput, useNameJoin } from '@/components/room/InviteLink'
import { momentsPath, navigate } from '@/lib/app/router'
import { personIndex, useAccount, type Friend, type SquadSummary } from '@/lib/account/account'
import { enterSpace } from '@/lib/call/enter'
import { roomOfSquad, spaceTitle } from '@/lib/room/identity'
import { dismissInstall, useInstallRow } from '@/lib/app/install'
import { peekLine, usePeek } from '@/lib/room/peek'
import { removeRecent, timeAgo, useRecent } from '@/lib/room/recent'
import { updateSettings, useSetting } from '@/lib/app/settings'
import { clearTravel, captureCard, flyOut, peekTravel } from '@/lib/app/travel'
import { t } from '@/lib/i18n'
import { newRoomNow } from '@/lib/room/new-room'
import { recorderStore } from '@/lib/clips/recorder'
import { startSolo, useSolo } from '@/lib/phone/solo'
import { useStore } from '@/lib/app/store'
import { canRecord } from '@/lib/clips/clip-actions'

/** The first Home of this visit rises in; coming back from a room does not. */
let arrived = false
/** The stagger index of a block (home.css: .hm-r). */
const at = (i: number) => ({ '--i': i }) as CSSProperties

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
  const solo = useSolo()
  const recording = useStore(recorderStore, (s) => s.state === 'on')
  const voiceOff = useSetting('voiceOff')
  const [hint, setHint] = useState(false)
  const root = useRef<HTMLElement>(null)
  const field = useRef<HTMLInputElement>(null)
  const rise = useRef(!arrived)
  useEffect(() => {
    arrived = true
  }, [])

  // Your rooms, the one you were in last first. Squads are rooms like any other: they sit among them by when you were last there.
  const rooms = useMemo<HomeRoom[]>(() => {
    const out: HomeRoom[] = []
    const seen = new Set<string>()
    for (const r of allRecent) {
      const squad = squads.find((q) => q.room === r.space)
      if (r.space.startsWith('sq-') && !squad) continue
      seen.add(r.space)
      out.push({ space: r.space, fallback: t('Last here {when}', { when: timeAgo(r.at) }), squad, at: r.at })
    }
    for (const q of squads) {
      if (!seen.has(q.room)) out.push({ space: q.room, fallback: q.members === 1 ? t('1 member') : t('{n} members', { n: q.members }), squad: q })
    }
    return out
  }, [allRecent, squads])
  const peek = usePeek(useMemo(() => rooms.slice(0, 8).map((r) => r.space), [rooms]))

  const friendsList = useAccount((s) => s.friends)
  const presence = useAccount((s) => s.presence)
  const friendsOnline = friendsList.some((f) => presence[f.uid]?.online)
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

  /** One tap: the room is there, its link is the first button in it. The tray is for picking a name and a colour. */
  const newRoom = () => {
    if (!needName()) newRoomNow()
  }
  const pickRoom = () => {
    if (!needName()) tray.open('newroom')
  }
  const joinLink = () => tray.open('join')
  const goRoom = (space: string) => navigate(`/r/${space}`)

  const nameField = (big: boolean) => (
    <input
      ref={field}
      id="me-name"
      className={big ? 'ui-input hm-first-name first-name' : 'hm-name'}
      value={nickname}
      maxLength={24}
      autoComplete="nickname"
      autoCapitalize="words"
      enterKeyHint="go"
      placeholder={t('Your name')}
      aria-label={t('Your name')}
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
    <Note id="name-hint" role="status" tone="bad" small className="hm-hint">
      {t('Type your name first, so your friends know who is who.')}
    </Note>
  )

  const settings = <IconButton icon="sliders" iconSize={22} label={t('Settings')} className="ibtn" onClick={() => tray.open('settings')} />

  /** For people who only want the deck, the clips and the plans. Remembered. */
  const quiet = (
    <ToggleRow
      icon="micoff"
      tint="var(--graphite)"
      label={t('Enter without voice')}
      hint={t('You join muted and hear nobody. Chat, the deck, clips and plans all work. Press Unmute any time.')}
      on={voiceOff}
      onChange={(v) => updateSettings({ voiceOff: v })}
    />
  )

  if (first) {
    return (
      <main ref={root} className="view hm-page pg-home" data-first data-rise={rise.current ? '' : undefined} data-tray-inert aria-label={t('Home')}>
        <div className="hm-wrap">
          <div className="hm-top ui-topbar ui-drag hfade hm-r" style={at(0)}>
            <span className="ui-grow" />
            {available && !user && <Btn small tone="quiet" label={t('Sign in')} className="ibtn" onClick={() => tray.open('signin')} />}
            {settings}
          </div>
          <div className="hm-body">
            <section className="hm-ha hm-intro intro hm-r" style={at(1)} aria-label={t('Callout')}>
              <h1 className="hm-h intro-h">
                {t('See how you died. On your phone, before the next round.')}
                <Info about={t('Callout')}>
                  <p>{t('Callout keeps the last seconds of your CS2 screen. Die, tap Replay on your phone, and watch it slowed down. No account, nothing to install.')}</p>
                </Info>
              </h1>
              {!canRecord() ? (
                <Note>{t('Open this page on your PC to start. Then scan the code with this phone.')}</Note>
              ) : solo || recording ? (
                <Setup />
              ) : (
                <Btn className="hm-try intro-try" label={t('Try it now')} onClick={() => startSolo(() => tray.open('phone'))} />
              )}
              <Faq />
            </section>
            <section className="hm-hb hm-voice first-b hfade hm-r" style={at(2)} aria-label={t('Voice for your squad')}>
              <h2 className="ui-label hm-eyebrow">{t('Voice for your squad')}</h2>
              <div className="hm-first-voice">
                <PersonCircle name={nickname} color={myColor} size={44} />
                {nameField(true)}
              </div>
              {hintLine}
              <Btn label={t('Start a room')} tone={canRecord() ? 'quiet' : undefined} onClick={newRoom} />
              <Btn label={t('Join a room')} tone="quiet" onClick={joinLink} />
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

  const others2 = others.length > 0 || (user && friendsOnline)
  return (
    <main ref={root} className="view hm-page pg-home" data-rise={rise.current ? '' : undefined} data-tray-inert aria-label={t('Home')}>
      <div className="hm-wrap hm-dashwrap">
        <div className="hm-top ui-topbar ui-drag hfade hm-r" style={at(0)}>
          {user ? (
            <button type="button" className={`hm-me ibtn${incoming > 0 ? ' dot' : ''}`} aria-label={t('Account')} onClick={() => tray.open('account')}>
              <PersonCircle name={nickname} color={myColor} size={32} />
            </button>
          ) : (
            <span className="hm-me">
              <PersonCircle name={nickname} color={myColor} size={32} />
            </span>
          )}
          <label className="hm-who me">{nameField(false)}</label>
          {available && !user && <Btn small tone="quiet" label={t('Sign in')} className="ibtn" onClick={() => tray.open('signin')} />}
          {settings}
        </div>
        {hintLine}

        <div className="hm-body hm-dash">
          <div className="hm-col">
            <section className="hm-blk hm-r" style={{ ...at(1), '--o': 10 } as CSSProperties} aria-label={t('Your room')}>
              <div {...longPress(() => (a.squad ? tray.open('squad', { space: a.space }) : tray.open('removeroom', { space: a.space })))} className="hm-bigwrap bigwrap">
                <BigCard
                  space={a.space}
                  status={status(a)}
                  people={peek[a.space]?.people}
                  n={peek[a.space]?.n}
                  shifted={!!a.squad}
                  onClick={(e) => open(a.space, e.currentTarget)}
                />
                {a.squad && <IconButton icon="sliders" iconSize={18} tone="glass" label={`${a.squad.name} settings`} className="hm-cardset bc-set" onClick={() => tray.open('squad', { space: a.space })} />}
              </div>
            </section>

            <section className="hm-blk hm-r" style={{ ...at(2), '--o': 20 } as CSSProperties} aria-label={t('Join a room')}>
              <JoinCode onRoom={goRoom} />
            </section>

            <div className="hm-blk hm-actions hm-newb hfade" style={{ '--o': 70 } as CSSProperties}>
              <Btn label={t('New room')} onClick={newRoom} />
              <IconButton icon="more" size="lg" tip label={t('New room with a name')} onClick={pickRoom} />
            </div>
          </div>

          <div className="hm-col">
            {others2 && (
              <section className="hm-blk hm-r" style={{ ...at(3), '--o': 30 } as CSSProperties} aria-label={t('Your rooms')}>
                {others.length > 0 && (
                  <>
                    <h2 className="ui-label hm-eyebrow">{t('Your rooms')}</h2>
                    <div className="hm-rows hfade">{others.map(rowOf)}</div>
                  </>
                )}
                {user && <FriendsRow onJoin={(room) => enterSpace(room)} />}
              </section>
            )}

            <div className="hm-blk hm-r" style={{ ...at(4), '--o': 40 } as CSSProperties}>
              <Setup title className="hfade" />
            </div>

            <section className="hm-blk hm-r" style={{ ...at(5), '--o': 50 } as CSSProperties} aria-label={t('Plans')}>
              <h2 className="ui-label hm-eyebrow">{t('Plans')}</h2>
              <div className="hm-pair hfade">
                <Row icon="plan" tint="var(--blue)" label={t('My plans')} onClick={() => navigate(momentsPath('plans'))} />
                <Row icon="plus" tint="var(--green)" label={t('New plan')} chevron={false} onClick={() => openPlanBuilder()} />
              </div>
            </section>

            <div className="hm-blk hm-more hfade" style={{ '--o': 60 } as CSSProperties}>
              {quiet}
              {installRow && (
                <div className="hm-install hs-row">
                  <button type="button" className="hm-install-main hs-main" onClick={() => tray.open('homescreen')}>
                    <Sq icon="plus" color="var(--indigo)" />
                    <span>{t('Put Callout on your Home Screen')}</span>
                  </button>
                  <IconButton icon="x" iconSize={16} tone="plain" label={t('Hide this')} className="hm-install-x hs-x" onClick={dismissInstall} />
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </main>
  )
}

/** Type a room name ("billz", "squad of tash"), paste a room link, or type an old six-digit code: straight to that room's page, where one tap joins. */
function JoinCode({ onRoom }: { onRoom: (space: string) => void }) {
  const [text, setText] = useState('')
  const [bad, setBad] = useState(false)
  const { state, check, resolve } = useNameJoin(onRoom)
  const change = (v: string) => {
    setText(v)
    setBad(false)
    // A pasted link needs no Enter.
    const r = readJoinInput(v)
    if (r?.kind === 'room' && v.includes('/r/')) return onRoom(r.space)
    check(v)
  }
  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    const r = readJoinInput(text)
    if (r?.kind === 'room') onRoom(r.space)
    else if (!resolve(text)) setBad(true)
  }
  const msg = state === 'none' ? t('No room with that name. A name works for 24 hours after the room is used.') : state === 'error' ? t('Could not reach the server. Try again.') : bad ? t('Type the room name or paste a link.') : ''
  return (
    <form className="hm-join" onSubmit={submit}>
      <h2 className="ui-label hm-eyebrow">{t('Join a room')}</h2>
      <div className="ui-field hm-joinf" data-invalid={!!msg || undefined}>
        <input
          type="text"
          inputMode="text"
          enterKeyHint="go"
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          placeholder={t('Room name or link')}
          aria-label={t('Room name or link')}
          aria-invalid={!!msg || undefined}
          value={text}
          onChange={(e) => change(e.target.value)}
        />
        {state === 'looking' && <span className="hm-joinw" aria-hidden="true" />}
      </div>
      {msg && <Note small tone="bad" role="status">{msg}</Note>}
    </form>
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
    <section className="hm-friends friends hfade" aria-label={t('Friends online')}>
      <div className="hm-frow frow">
        {list.map((f) => {
          const p = presence[f.uid]
          const mine = p?.squad ? squads.find((q) => q.id === p.squad!.id) : undefined
          const status = p?.squad ? p.squad.name : 'Online'
          const inner = (
            <>
              <PersonCircle name={f.name} color={personIndex(f.color)} glyph={f.glyph} size={56} />
              <span className="nm">{f.name}</span>
              <span className="st on">{status}</span>
              {mine && <span className="join">{t('Join')}</span>}
            </>
          )
          return mine ? (
            <button key={f.uid} type="button" className="hm-fr fr" data-uid={f.uid} aria-label={t('{name} is in {room}. Join', { name: f.name, room: mine.name })} onClick={() => onJoin(roomOfSquad(mine.id))}>
              {inner}
            </button>
          ) : (
            <div key={f.uid} className="hm-fr fr" data-uid={f.uid} role="group" aria-label={`${f.name}, ${status}`}>
              {inner}
            </div>
          )
        })}
      </div>
    </section>
  )
}

/** The questions a new player asks before trying it, as small chips; the answer opens in a bubble. Answers say only what is true today (no FPS number until it is measured). */
function Faq() {
  const items: Array<[string, string]> = [
    [t('Is it a cheat?'), t('No. Callout never reads or changes the game. It records your screen the way OBS or Discord does, and reads only what CS2 itself sends through Valve\'s Game State Integration: your health, money and the round. During a match CS2 sends nothing about the enemy.')],
    [t('Does it cost FPS?'), t('Recording uses the video encoder in your graphics card, the part streamers use, at 720p and 30 frames a second. We have not measured it on many PCs yet: if your FPS drops, turn Record off.')],
    [t('Is my screen uploaded?'), t('No. The last 30 seconds stay in this browser on your PC. A replay goes straight to your phone, or through our server without being kept.')],
  ]
  return (
    <ul className="hm-faq">
      {items.map(([q, a]) => (
        <li key={q}>
          {q}
          <Info about={q} text={a} />
        </li>
      ))}
    </ul>
  )
}
