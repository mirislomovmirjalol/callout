import { lazy, Suspense, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { ChatBody } from '@/components/room/ChatPanel'
import { SoundsBody } from '@/components/room/Sounds'
import { Glyph, Icon } from '@/components/Icon'
import { PersonCircle } from '@/components/PersonCircle'
import { HeaderPreview } from '@/components/room/RoomPreview'
import { ACCOUNT_STEPS } from '@/components/tray/account-defs'
import { SETTINGS_STEPS, warmSettings } from '@/components/tray/settings-steps'
import type { StepDef } from '@/components/tray/step-types'
import { NameEditor, readJoinInput, roomLink, useNameJoin } from '@/components/room/InviteLink'
import { QrSquares } from '@/components/QrSquares'
import { tray, type StepName } from '@/components/tray/tray-store'
import { Btn, PillSlider, Row, Sq, TextField, ToggleRow } from '@/components/tray/ui'
import '@/ui/screens/trays.css'
import '@/ui/screens/invite.css'
import { GLYPHS, OBJECT_COLORS, roomLook, spaceTitle, type RoomLook } from '@/lib/room/identity'
import { roomEnd, slugify } from '@/lib/room/slug'
import { freeRoomColor, removeRecent, useRoomLook } from '@/lib/room/recent'
import { CHANNEL_CAPACITY, MAX_CHANNELS, MAX_CHANNEL_NAME } from '@/lib/call/limits'
import { api, refreshSquads, useAccount } from '@/lib/account/account'
import { enterSpace } from '@/lib/call/enter'
import { navigate } from '@/lib/app/router'
import { captureCard } from '@/lib/app/travel'
import { nameLink, useRoomName } from '@/lib/room/names'
import { tap } from '@/lib/app/haptics'
import { createChannel, kickFromRoom, moveToChannel, sessionStore, setAway, setPriority, toggleLocalMute, toggleSoundMute, type PeerView } from '@/lib/call/session'
import { setVolume, useSetting } from '@/lib/app/settings'
import { ROUTE_LABEL } from '@/lib/call/stats'
import { reducedMotion } from '@/lib/app/spring'
import { useStore } from '@/lib/app/store'
import { sameFields, useSelect } from '@/lib/app/ui-store'
import { colorVar } from '@/lib/room/identity'
import { t } from '@/lib/i18n'

const QuickWords = lazy(() => import('@/components/fun/QuickWords'))
const PersonPosition = lazy(() => import('@/components/settings/VoiceFeatures').then((m) => ({ default: m.PersonPosition })))

/* ------------------------------------------------------------------ person */

type PeerStats = Omit<PeerView, 'level'>

function usePeerStats(id: string): PeerStats | null {
  return useSelect(
    sessionStore,
    (s): PeerStats | null => {
      const found = s.peers.find((p) => p.id === id)
      if (!found) return null
      const rest: Partial<PeerView> = { ...found }
      delete rest.level
      return rest as PeerStats
    },
    (a, b) => (a === null || b === null ? a === b : sameFields(a, b)),
  )
}

function route(peer: PeerStats): string {
  if (peer.connectionState === 'connected' && peer.type) return t(ROUTE_LABEL[peer.type])
  if (peer.connectionState === 'disconnected' || peer.connectionState === 'failed') return t('Reconnecting')
  return t('Connecting')
}

function PersonBody({ id }: { id: string }) {
  const self = id === 'self'
  const me = useSelect(
    sessionStore,
    (s) => ({
      name: s.name,
      color: s.channels.flatMap((c) => c.members).find((m) => m.id === s.selfId)?.color ?? 0,
      away: s.away,
      ping: s.serverPing,
    }),
    sameFields,
  )
  const peer = usePeerStats(id)
  const iAmHost = useStore(sessionStore, (s) => s.squad?.role === 'host')
  const name = self ? me.name : (peer?.name ?? '')
  const color = self ? me.color : (peer?.color ?? 0)
  const volume = useSetting('volumes')[name] ?? 100
  const localMuted = useSetting('localMutes')[name] === true
  const soundMuted = useSetting('soundMutes')[name] === true
  const priority = useSetting('priority')[name] === true

  // The person left while their card was open.
  const gone = !self && !peer
  useEffect(() => {
    if (gone) tray.close()
  }, [gone])
  if (gone) return null

  let sub: string
  if (self) sub = me.ping === null ? t('That is you') : t('That is you, {n} ms to the server', { n: me.ping })
  else if (peer) {
    const label = route(peer)
    sub = peer.delayMs === null ? label : `${label}, ${Math.round(peer.delayMs)} ms`
    if (peer.delayMs !== null && peer.delayMs >= 150) sub = t('Weak connection, {n} ms', { n: Math.round(peer.delayMs) })
    if (peer.host) sub = `${t('Host')}, ${sub}`
  } else sub = ''

  return (
    <div>
      <div className="tr-person">
        <PersonCircle name={name} color={color} size={88} />
        <div className="nm">{self ? t('{name} (you)', { name }) : name}</div>
        <div className="sub">{sub}</div>
      </div>
      {self ? (
        <div className="ui-stack">
          <ToggleRow icon="moon" tint="var(--indigo)" label={t('Away')} hint={t('Friends see you as away')} on={me.away} onChange={setAway} />
          <Row icon="mic" tint="var(--red)" label={t('Microphone')} onClick={() => tray.go('settings.mic')} />
        </div>
      ) : (
        <>
          <Suspense fallback={<div className="fun-wordrow" />}>
            <QuickWords id={id} />
          </Suspense>
          <PillSlider
            label={t('Volume')}
            value={volume}
            min={0}
            max={200}
            step={5}
            detent={100}
            onChange={(v) => setVolume(name, v)}
          />
          {volume > 100 && <p className="ui-note tr-warn" data-size="sm" role="status">{t('Boost adds delay. Ask them to raise their mic level instead.')}</p>}
          <div className="ui-stack tr-gap">
            <ToggleRow icon="volumeoff" tint="var(--graphite)" label={t('Mute for me')} on={localMuted} onChange={() => toggleLocalMute(name)} />
            <ToggleRow icon="sound" tint="var(--orange)" label={t('Mute their sounds')} on={soundMuted} onChange={() => toggleSoundMute(name)} />
            <ToggleRow icon="star" tint="var(--gold)" label={t('Priority')} hint={t('Everyone else gets quieter while they talk')} on={priority} onChange={(v) => setPriority(name, v)} />
            <Row icon="seat" tint="var(--violet)" label={t('Their seat')} hint={t('Where you hear them')} onClick={() => tray.go('settings.positions')} />
            <Row icon="wave" tint="var(--teal)" label={t('Connection details')} onClick={() => tray.go('peerstats', { id })} />
            {iAmHost && peer?.uid && !peer.host && (
              <Row
                icon="leave"
                tint="var(--red)"
                tone="danger"
                label={t('Remove from squad')}
                chevron={false}
                onClick={() => {
                  kickFromRoom(id)
                  tray.close()
                }}
              />
            )}
          </div>
          <div className="tr-gap">
            <Suspense fallback={null}>
              <PersonPosition id={id} />
            </Suspense>
          </div>
        </>
      )}
    </div>
  )
}

const ms = (v: number | null) => (v === null ? t('Not measured') : `${Math.round(v)} ms`)

function PeerStatsBody({ id }: { id: string }) {
  const peer = usePeerStats(id)
  if (!peer) return null
  const output = peer.outputMs === null ? t('Not measured') : peer.playout === 'native' ? t('About {n} ms', { n: Math.round(peer.outputMs) }) : `${Math.round(peer.outputMs)} ms`
  const items: Array<[string, string]> = [
    ['Delay', ms(peer.delayMs)],
    ['Route', route(peer)],
    ['Output', output],
    ['Ping', ms(peer.ping)],
    ['Jitter', ms(peer.jitter)],
    ['Buffer', ms(peer.jitterBufferMs)],
    ['Lost', String(peer.packetsLost)],
    ['Frame', ms(peer.frameMs)],
    ['Bitrate', peer.bitrateKbps === null ? t('Not measured') : `${Math.round(peer.bitrateKbps)} kbps`],
  ]
  return (
    <div className="tr-stats">
      {items.map(([k, v]) => (
        <div key={k} className="tr-stat">
          <span>{t(k)}</span>
          <b>{v}</b>
        </div>
      ))}
    </div>
  )
}

/* ------------------------------------------------------------------ invite */

/**
 * The word is the hero (SPEC-room-v2, Invite): the host in small type, the word, "Say it out loud", Copy link and
 * Share, the QR in a darker shade of the room colour, Change the word. Copy link gives the word's short link; the QR
 * and the share sheet give the room's own link, which never runs out (lib/room/names.ts). Without a name server (or for a
 * squad) there is no word: the link and the QR only.
 */
function InviteBody({ space, locked }: { space: string; locked?: boolean }) {
  const [name, setName] = useRoomName(space)
  const look = useRoomLook(space)
  const [editing, setEditing] = useState(false)
  const [copied, setCopied] = useState(false)
  const timer = useRef(0)
  useEffect(() => () => window.clearTimeout(timer.current), [])
  const link = roomLink(space)
  const word = name?.replace(/-/g, ' ')
  const canShare = typeof navigator.share === 'function'
  const copy = async () => {
    tap()
    try {
      await navigator.clipboard.writeText(name ? nameLink(name) : link)
      setCopied(true)
      window.clearTimeout(timer.current)
      timer.current = window.setTimeout(() => setCopied(false), 1600)
    } catch {
      setCopied(false)
    }
  }
  const share = () => void navigator.share({ title: 'Callout', text: t('Join {room} on Callout', { room: spaceTitle(space) }), url: link }).catch(() => undefined)
  return (
    <div className="iv" style={{ '--c': colorVar(look.color) } as React.CSSProperties}>
      {word ? (
        <>
          <p className="iv-host">{location.host}/</p>
          <div className="iv-word">
            <span className="iv-w" data-word>
              {word}
            </span>
            <span className="iv-say">{t('Say it out loud. Friends type it on Callout.')}</span>
          </div>
        </>
      ) : (
        <div className="iv-word">
          <span className="iv-say">{t('Send your friends the link, or let them scan the code.')}</span>
        </div>
      )}
      <div className="iv-acts">
        <button type="button" className="iv-btn" data-done={copied || undefined} onClick={() => void copy()}>
          <span className="lab">
            <span aria-hidden={copied || undefined}>
              <Icon name="copy" size={20} />
              {t('Copy link')}
            </span>
            <span aria-hidden={!copied || undefined}>
              <Icon name="check" size={20} stroke={2.4} />
              {t('Copied')}
            </span>
          </span>
        </button>
        <span className="ui-sr" aria-live="polite">
          {copied ? t('Copied') : ''}
        </span>
        {canShare && (
          <button type="button" className="iv-btn quiet" aria-label={t('Share')} onClick={share}>
            <Icon name="share" size={20} />
          </button>
        )}
      </div>
      <QrSquares className="iv-qr" text={link} label={t('QR code for {link}', { link })} />
      {locked && <p className="iv-note">{t('It has a password: send that separately.')}</p>}
      {name &&
        (editing ? (
          <NameEditor
            className="iv-edit"
            space={space}
            name={name}
            onDone={(n) => {
              if (n) setName(n)
              setEditing(false)
            }}
          />
        ) : (
          <button type="button" className="iv-change" onClick={() => setEditing(true)}>
            {t('Change the word')}
          </button>
        ))}
    </div>
  )
}

/* ------------------------------------------------------------------ new room, join */

/** Asks for a name only when there is none yet, so creating and joining stay one step. */
function NameField({ value, onChange, invalid }: { value: string; onChange: (v: string) => void; invalid: boolean }) {
  return (
    <TextField label={t('Your name')} placeholder={t('Your name')} maxLength={24} autoComplete="nickname" invalid={invalid} value={value} onChange={(e) => onChange(e.target.value)} />
  )
}

/** New room is one step: the card as it will look, its name, glyph and colour, Create. */
function NewRoomBody() {
  const nick = useSetting('nickname')
  const user = useAccount((s) => s.user)
  const [name, setName] = useState('')
  const [need, setNeed] = useState(false)
  const hasNick = nick.trim() !== ''
  const owner = (hasNick ? nick : name).trim()
  const [typed, setTyped] = useState<string | null>(null)
  const title = typed ?? (owner ? t("{name}'s room", { name: owner }) : t('My room'))
  // The random end is picked once, so the id does not change while you type.
  const end = useRef('')
  if (!end.current) end.current = roomEnd()
  const space = `${slugify(title) || 'room'}-${end.current}`
  const [look, setLook] = useState<RoomLook>(() => {
    const h = roomLook(space)
    return { glyph: h.glyph, color: freeRoomColor(h.color) }
  })
  const [squad, setSquad] = useState(false)
  const [bad, setBad] = useState('')
  const [busy, setBusy] = useState(false)
  const prev = useRef<HTMLDivElement>(null)
  const create = async (e?: FormEvent) => {
    e?.preventDefault()
    if (busy) return
    if (!hasNick && !name.trim()) return setNeed(true)
    let room = space
    if (squad && user) {
      // A squad is a permanent room owned by the account; its room name is made by the server.
      setBusy(true)
      try {
        const r = await api<{ room: string }>('/squads', 'POST', { name: title.trim() || 'Squad', color: look.color, glyph: look.glyph })
        room = r.room
        await refreshSquads()
      } catch {
        setBusy(false)
        return setBad('The squad could not be made. Try again.')
      }
    }
    const card = prev.current?.querySelector<HTMLElement>('.rcard')
    if (card) captureCard(card, room, 'flip', true)
    if (enterSpace(room, hasNick ? undefined : name, look)) tray.close({ noFocus: true })
    else setBusy(false)
  }
  return (
    <form className="tr-form" onSubmit={(e) => void create(e)}>
      <div className="tr-prev" ref={prev}>
        <HeaderPreview space={space} look={look} />
      </div>
      <TextField label={t('Room name')} placeholder={t('Room name')} maxLength={24} autoComplete="off" enterKeyHint="go" value={title} onChange={(e) => setTyped(e.target.value)} />
      {!hasNick && <NameField value={name} invalid={need && !name.trim()} onChange={(v) => { setName(v); setNeed(false) }} />}
      <div className="tr-pick" data-kind="glyph" role="radiogroup" aria-label={t('Glyph')} style={{ '--c': colorVar(look.color) } as React.CSSProperties}>
        {GLYPHS.map((g) => (
          <button key={g} type="button" className="tr-gp" role="radio" aria-label={g} aria-checked={look.glyph === g} onClick={() => setLook({ ...look, glyph: g })}>
            <Glyph name={g} size={22} />
          </button>
        ))}
      </div>
      <div className="tr-pick" data-kind="color" role="radiogroup" aria-label={t('Colour')}>
        {OBJECT_COLORS.map((c) => (
          <button key={c} type="button" className="tr-cp" data-c={c} role="radio" aria-label={c} aria-checked={look.color === c} style={{ '--c': colorVar(c) } as React.CSSProperties} onClick={() => setLook({ ...look, color: c })}>
            <span className="tk" aria-hidden="true">
              <Icon name="check" size={22} stroke={2.5} />
            </span>
          </button>
        ))}
      </div>
      {user && <ToggleRow icon="lock" tint="var(--violet)" label={t('Members only')} hint={t('Only people you invite. Keeps its chat.')} on={squad} onChange={setSquad} />}
      {bad && <p className="ui-note" data-tone="bad" role="status">{bad}</p>}
      <Btn label={busy ? t('Creating') : t('Create')} type="submit" disabled={busy || !title.trim()} />
    </form>
  )
}

/** A room name ("billz", "squad of tash"), a room link, or an old six-digit code. */
function JoinBody() {
  const nick = useSetting('nickname')
  const [text, setText] = useState('')
  const [name, setName] = useState('')
  const [need, setNeed] = useState(false)
  const typed = useMemo(() => readJoinInput(text), [text])
  const space = typed?.kind === 'room' ? typed.space : ''
  const lobby = (room: string) => {
    tray.close({ noFocus: true })
    navigate(`/r/${room}`)
  }
  const { state, check, resolve } = useNameJoin(lobby)
  const hasNick = nick.trim() !== ''
  const change = (v: string) => {
    setText(v)
    check(v)
  }
  const go = (e?: FormEvent) => {
    e?.preventDefault()
    if (!space) {
      // A name or an old code: look it up, then the room's page opens.
      if (typed) resolve(text)
      return
    }
    if (!hasNick && !name.trim()) return setNeed(true)
    if (enterSpace(space, hasNick ? undefined : name)) tray.close({ noFocus: true })
  }
  return (
    <form className="tr-form" onSubmit={go}>
      <TextField
        label={t('Room name or link')}
        placeholder={t('Room name or link')}
        autoComplete="off"
        autoCapitalize="none"
        autoFocus
        inputMode="text"
        value={text}
        invalid={state === 'none'}
        onChange={(e) => change(e.target.value)}
      />
      {state === 'none' && <p className="ui-note" data-tone="bad" role="status">{t('No room with that name. A name works for 24 hours after the room is used.')}</p>}
      {state === 'error' && <p className="ui-note" data-tone="bad" role="status">{t('Could not reach the server. Try again.')}</p>}
      {!hasNick && space && <NameField value={name} invalid={need && !name.trim()} onChange={(v) => { setName(v); setNeed(false) }} />}
      <Btn label={state === 'looking' ? t('Looking') : t('Join')} type="submit" disabled={!typed || state === 'looking'} />
    </form>
  )
}

function RemoveRoomBody({ space }: { space: string }) {
  return (
    <div className="tr-body">
      <div className="tr-calm">
        <Sq icon="leave" color="var(--red)" size="xl" />
        <p className="ui-note">{spaceTitle(space)} stays open for everyone else. You can join it again with its link.</p>
      </div>
      <Btn label={t('Remove from this device')} tone="danger" onClick={() => { removeRecent(space); tray.close() }} />
    </div>
  )
}

/* ------------------------------------------------------------------ channels */

function ChannelsBody() {
  const channels = useStore(sessionStore, (s) => s.channels)
  const current = useStore(sessionStore, (s) => s.channel)
  const online = useStore(sessionStore, (s) => s.socket === 'open')
  const full = channels.length >= MAX_CHANNELS
  return (
    <div className="ui-stack tr-ch" role="radiogroup" aria-label={t('Channels')}>
      {channels.map((c) => {
        const active = c.id === current
        const crowded = c.members.length >= CHANNEL_CAPACITY && !active
        return (
          <button
            key={c.id}
            type="button"
            role="radio"
            aria-checked={active}
            className="ui-row"
            disabled={!online || crowded}
            title={crowded ? t('This channel is full') : undefined}
            onClick={() => {
              if (!active) moveToChannel(c.id)
              window.setTimeout(() => tray.close(), reducedMotion() ? 0 : 160)
            }}
          >
            <Sq icon="hash" color="var(--teal)" />
            <span className="lbl">{c.name}</span>
            {c.members.length > 0 && <span className="val ui-num">{c.members.length}</span>}
            <span className="ui-tick">
              <Icon name="check" size={20} stroke={2.25} />
            </span>
          </button>
        )
      })}
      <button type="button" className="ui-row" disabled={!online || full} title={full ? t('A room holds up to {n} channels', { n: MAX_CHANNELS }) : undefined} onClick={() => tray.go('newchannel')}>
        <Sq icon="plus" color="var(--graphite)" />
        <span className="lbl">{t('New channel')}</span>
      </button>
    </div>
  )
}

function NewChannelBody() {
  const [name, setName] = useState('')
  const clean = name.trim().replace(/\s+/g, ' ')
  const go = (e?: FormEvent) => {
    e?.preventDefault()
    if (!clean) return
    createChannel(clean)
    tray.close()
  }
  return (
    <form className="tr-form" onSubmit={go}>
      <TextField label={t('Channel name')} placeholder={t('Channel name')} maxLength={MAX_CHANNEL_NAME} autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} />
      <p className="ui-note">{t('You move into it as soon as it exists.')}</p>
      <Btn label={t('Create')} type="submit" disabled={!clean} />
    </form>
  )
}

/* ------------------------------------------------------------------ home screen */

/** The two steps on an iPhone, drawn: the Share button, then Add to Home Screen. */
function HomeScreenBody() {
  return (
    <div className="tr-hs">
      <div className="tr-hs-step">
        <div className="tr-hs-top">
          <span className="tr-hs-n">1</span>
          <span className="tr-hs-t">{t('Tap Share in the bar')}</span>
        </div>
        <div className="tr-hs-menu" aria-hidden="true">
          <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 15V3.5M8 7l4-4 4 4" />
            <path d="M7.5 10H7a2 2 0 0 0-2 2v6.5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V12a2 2 0 0 0-2-2h-.5" />
          </svg>
        </div>
      </div>
      <div className="tr-hs-step">
        <div className="tr-hs-top">
          <span className="tr-hs-n">2</span>
          <span className="tr-hs-t">{t('Choose Add to Home Screen')}</span>
        </div>
        <div className="tr-hs-menu" aria-hidden="true">
          <span>{t('Add to Home Screen')}</span>
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
            <rect x="3.5" y="3.5" width="17" height="17" rx="4.5" />
            <path d="M12 8v8M8 12h8" />
          </svg>
        </div>
      </div>
      <p className="ui-note">{t('Callout then opens full screen, like any other app.')}</p>
    </div>
  )
}

/* ------------------------------------------------------------------ registry */

export const STEPS: Record<StepName, StepDef> = {
  person: { title: () => '', aria: (p) => `${p.id === 'self' ? t('You') : (sessionStore.get().peers.find((x) => x.id === p.id)?.name ?? t('Person'))}`, Body: PersonBody },
  peerstats: { title: () => t('Connection'), Body: PeerStatsBody },
  sounds: { title: () => t('Sounds'), Body: SoundsBody },
  invite: { title: () => t('Invite'), Body: InviteBody },
  removeroom: { title: (p) => spaceTitle(String(p.space ?? '')), Body: RemoveRoomBody },
  newroom: { title: () => t('New room'), Body: NewRoomBody },
  newroom2: { title: () => t('New room'), Body: NewRoomBody },
  homescreen: { title: () => t('Home Screen'), Body: HomeScreenBody },
  join: { title: () => t('Join with a link'), Body: JoinBody },
  channels: { title: () => t('Channels'), Body: ChannelsBody },
  newchannel: { title: () => t('New channel'), Body: NewChannelBody },
  chat: { title: () => t('Chat'), Body: ChatBody },
  ...SETTINGS_STEPS,
  ...ACCOUNT_STEPS,
}


export { warmSettings }
