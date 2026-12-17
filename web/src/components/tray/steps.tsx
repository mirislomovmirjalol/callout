import { lazy, Suspense, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { ChatBody } from '@/components/ChatPanel'
import { SoundsBody } from '@/components/Sounds'
import { Glyph, Icon } from '@/components/Icon'
import { PersonCircle } from '@/components/PersonCircle'
import { HeaderPreview } from '@/components/RoomPreview'
import { ACCOUNT_STEPS } from '@/components/tray/account-defs'
import { SETTINGS_STEPS, warmSettings } from '@/components/tray/settings-steps'
import type { StepDef } from '@/components/tray/step-types'
import { QrDots } from '@/components/tray/QrDots'
import { tray, type StepName } from '@/components/tray/tray-store'
import { Btn, PillSlider, Row, TextField, ToggleRow } from '@/components/tray/ui'
import { GLYPHS, OBJECT_COLORS, roomLook, spaceTitle, type RoomLook } from '@/lib/identity'
import { roomEnd, slugify } from '@/lib/slug'
import { freeRoomColor, removeRecent, useRoomLook } from '@/lib/recent'
import { CHANNEL_CAPACITY, MAX_CHANNELS, MAX_CHANNEL_NAME } from '@/lib/limits'
import { api, refreshSquads, useAccount } from '@/lib/account'
import { enterSpace } from '@/lib/enter'
import { finalizeSpace, SPACE_RE } from '@/lib/router'
import { captureCard } from '@/lib/travel'
import { createChannel, kickFromRoom, moveToChannel, sessionStore, setAway, setPriority, toggleLocalMute, toggleSoundMute, type PeerView } from '@/lib/session'
import { setVolume, useSetting } from '@/lib/settings'
import { ROUTE_LABEL } from '@/lib/stats'
import { reducedMotion } from '@/lib/spring'
import { useStore } from '@/lib/store'
import { sameFields, useSelect } from '@/lib/ui-store'
import { colorVar } from '@/lib/identity'

const PersonPosition = lazy(() => import('@/components/VoiceFeatures').then((m) => ({ default: m.PersonPosition })))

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
  if (peer.connectionState === 'connected' && peer.type) return ROUTE_LABEL[peer.type]
  if (peer.connectionState === 'disconnected' || peer.connectionState === 'failed') return 'Reconnecting'
  return 'Connecting'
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
  if (self) sub = me.ping === null ? 'That is you' : `That is you, ${me.ping} ms to the server`
  else if (peer) {
    const label = route(peer)
    sub = peer.delayMs === null ? label : `${label}, ${Math.round(peer.delayMs)} ms`
    if (peer.delayMs !== null && peer.delayMs >= 150) sub = `Weak connection, ${Math.round(peer.delayMs)} ms`
    if (peer.host) sub = `Host, ${sub}`
  } else sub = ''

  return (
    <div>
      <div className="ptop">
        <PersonCircle name={name} color={color} size={72} />
        <div className="nm">{self ? `${name} (you)` : name}</div>
        <div className="sub num">{sub}</div>
      </div>
      {self ? (
        <div className="stack">
          <ToggleRow icon="moon" label="Away" hint="Friends see you as away" on={me.away} onChange={setAway} />
          <Row icon="mic" label="Microphone" onClick={() => tray.go('settings.mic')} />
        </div>
      ) : (
        <>
          <PillSlider
            label="Volume"
            value={volume}
            min={0}
            max={200}
            step={5}
            detent={100}
            onChange={(v) => setVolume(name, v)}
          />
          {volume > 100 && <p className="note warn" role="status" style={{ marginTop: 8 }}>Boost adds delay. Ask them to raise their mic level instead.</p>}
          <div className="stack mt">
            <ToggleRow icon="volumeoff" label="Mute for me" on={localMuted} onChange={() => toggleLocalMute(name)} />
            <ToggleRow icon="sound" label="Mute their sounds" on={soundMuted} onChange={() => toggleSoundMute(name)} />
            <ToggleRow icon="star" label="Priority" hint="Everyone else gets quieter while they talk" on={priority} onChange={(v) => setPriority(name, v)} />
            <Row icon="wave" label="Connection details" onClick={() => tray.go('peerstats', { id })} />
            {iAmHost && peer?.uid && !peer.host && (
              <Row
                icon="leave"
                label="Remove from squad"
                chevron={false}
                onClick={() => {
                  kickFromRoom(id)
                  tray.close()
                }}
              />
            )}
          </div>
          <Suspense fallback={null}>
            <PersonPosition id={id} />
          </Suspense>
        </>
      )}
    </div>
  )
}

const ms = (v: number | null) => (v === null ? 'Not measured' : `${Math.round(v)} ms`)

function PeerStatsBody({ id }: { id: string }) {
  const peer = usePeerStats(id)
  if (!peer) return null
  const output = peer.outputMs === null ? 'Not measured' : peer.playout === 'native' ? `About ${Math.round(peer.outputMs)} ms` : `${Math.round(peer.outputMs)} ms`
  const items: Array<[string, string]> = [
    ['Delay', ms(peer.delayMs)],
    ['Route', route(peer)],
    ['Output', output],
    ['Ping', ms(peer.ping)],
    ['Jitter', ms(peer.jitter)],
    ['Buffer', ms(peer.jitterBufferMs)],
    ['Lost', String(peer.packetsLost)],
    ['Frame', ms(peer.frameMs)],
    ['Bitrate', peer.bitrateKbps === null ? 'Not measured' : `${Math.round(peer.bitrateKbps)} kbps`],
  ]
  return (
    <div className="stats">
      {items.map(([k, v]) => (
        <div key={k} className="stat">
          <span>{k}</span>
          <b>{v}</b>
        </div>
      ))}
    </div>
  )
}

/* ------------------------------------------------------------------ invite */

function InviteBody({ space, locked }: { space: string; locked?: boolean }) {
  const [copied, setCopied] = useState(false)
  const timer = useRef(0)
  useEffect(() => () => window.clearTimeout(timer.current), [])
  const link = `${location.origin}/r/${space}`
  const look = useRoomLook(space)
  const color = look.color === 'graphite' ? 'violet' : look.color === 'gold' ? 'graphite' : look.color
  const canShare = typeof navigator.share === 'function'
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link)
      setCopied(true)
      window.clearTimeout(timer.current)
      timer.current = window.setTimeout(() => setCopied(false), 1800)
    } catch {
      setCopied(false)
    }
  }
  return (
    <div>
      <QrDots text={link} color={colorVar(color)} label={`QR code for ${link}`} intro />
      <div className="linkrow num">
        <Icon name="link" size={18} />
        <span>{link.replace(/^https?:\/\//, '')}</span>
      </div>
      {locked && <p className="note" style={{ margin: '-8px 4px 14px', textAlign: 'center' }}>It has a password, so send that separately.</p>}
      <Btn label={copied ? 'Copied' : 'Copy link'} onClick={copy} aria-live="polite" />
      {canShare && (
        <Btn
          label="Share"
          tone="quiet"
          className="mt8"
          onClick={() => navigator.share({ title: 'Callout', text: `Join ${spaceTitle(space)} on Callout`, url: link }).catch(() => undefined)}
        />
      )}
    </div>
  )
}

/* ------------------------------------------------------------------ new room, join */

/** Asks for a name only when there is none yet, so creating and joining stay one step. */
function NameField({ value, onChange, invalid }: { value: string; onChange: (v: string) => void; invalid: boolean }) {
  return (
    <div className="mt8">
      <TextField label="Your name" placeholder="Your name" maxLength={24} autoComplete="nickname" invalid={invalid} value={value} onChange={(e) => onChange(e.target.value)} />
    </div>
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
  const title = typed ?? (owner ? `${owner}'s room` : 'My room')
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
    <form onSubmit={(e) => void create(e)}>
      <div className="prev" ref={prev}>
        <HeaderPreview space={space} look={look} />
      </div>
      <TextField label="Room name" placeholder="Room name" maxLength={24} autoComplete="off" enterKeyHint="go" value={title} onChange={(e) => setTyped(e.target.value)} />
      {!hasNick && <NameField value={name} invalid={need && !name.trim()} onChange={(v) => { setName(v); setNeed(false) }} />}
      <div className="gpick mt" role="radiogroup" aria-label="Glyph">
        {GLYPHS.map((g) => (
          <button key={g} type="button" className="gp" role="radio" aria-label={g} aria-checked={look.glyph === g} onClick={() => setLook({ ...look, glyph: g })}>
            <Glyph name={g} size={20} />
          </button>
        ))}
      </div>
      <div className="cpick" role="radiogroup" aria-label="Colour">
        {OBJECT_COLORS.map((c) => (
          <button key={c} type="button" className="cp" data-c={c} role="radio" aria-label={c} aria-checked={look.color === c} style={{ '--c': colorVar(c) } as React.CSSProperties} onClick={() => setLook({ ...look, color: c })} />
        ))}
      </div>
      {user && (
        <div className="stack" style={{ marginBottom: 14 }}>
          <ToggleRow icon="lock" label="Members only" hint="Only people you invite. Keeps its chat." on={squad} onChange={setSquad} />
        </div>
      )}
      {bad && <p className="note bad" role="status" style={{ margin: '0 4px 12px' }}>{bad}</p>}
      <Btn label={busy ? 'Creating' : 'Create'} type="submit" disabled={busy || !title.trim()} />
    </form>
  )
}

function JoinBody() {
  const nick = useSetting('nickname')
  const [text, setText] = useState('')
  const [name, setName] = useState('')
  const [need, setNeed] = useState(false)
  const space = useMemo(() => {
    const t = text.trim()
    const m = /\/r\/([^/?#\s]+)/.exec(t)
    return finalizeSpace(m ? decodeURIComponent(m[1]) : t)
  }, [text])
  const ok = SPACE_RE.test(space)
  const hasNick = nick.trim() !== ''
  const go = (e?: FormEvent) => {
    e?.preventDefault()
    if (!ok) return
    if (!hasNick && !name.trim()) return setNeed(true)
    if (enterSpace(space, hasNick ? undefined : name)) tray.close({ noFocus: true })
  }
  return (
    <form onSubmit={go}>
      <TextField label="Room link" placeholder="Paste a room link" autoComplete="off" autoCapitalize="none" inputMode="url" value={text} onChange={(e) => setText(e.target.value)} />
      {!hasNick && <NameField value={name} invalid={need && !name.trim()} onChange={(v) => { setName(v); setNeed(false) }} />}
      <p className="note" style={{ margin: '12px 4px 16px' }}>Ask a friend for their link, or scan their code.</p>
      <Btn label="Join" type="submit" disabled={!ok} />
    </form>
  )
}

function RemoveRoomBody({ space }: { space: string }) {
  return (
    <div>
      <p className="note" style={{ margin: '0 4px 16px' }}>{spaceTitle(space)} stays open for everyone else. You can join it again with its link.</p>
      <Btn label="Remove from this device" tone="danger" onClick={() => { removeRecent(space); tray.close() }} />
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
    <div className="stack" role="radiogroup" aria-label="Channels">
      {channels.map((c) => {
        const active = c.id === current
        const crowded = c.members.length >= CHANNEL_CAPACITY && !active
        return (
          <button
            key={c.id}
            type="button"
            role="radio"
            aria-checked={active}
            className="row"
            disabled={!online || crowded}
            title={crowded ? 'This channel is full' : undefined}
            onClick={() => {
              if (!active) moveToChannel(c.id)
              window.setTimeout(() => tray.close(), reducedMotion() ? 0 : 160)
            }}
          >
            <Icon name="hash" />
            <span>{c.name}</span>
            {c.members.length > 0 && <span className="v num">{c.members.length}</span>}
            <span className="tick">
              <Icon name="check" size={20} stroke={2} />
            </span>
          </button>
        )
      })}
      <button type="button" className="row" disabled={!online || full} title={full ? `A room holds up to ${MAX_CHANNELS} channels` : undefined} onClick={() => tray.go('newchannel')}>
        <Icon name="plus" />
        <span>New channel</span>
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
    <form onSubmit={go}>
      <div className="field">
        <input type="text" placeholder="Channel name" aria-label="Channel name" maxLength={MAX_CHANNEL_NAME} autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} />
      </div>
      <p className="note" style={{ margin: '12px 4px 16px' }}>You move into it as soon as it exists.</p>
      <Btn label="Create" type="submit" disabled={!clean} />
    </form>
  )
}

/* ------------------------------------------------------------------ home screen */

/** The two steps on an iPhone, drawn: the Share button, then Add to Home Screen. */
function HomeScreenBody() {
  return (
    <div className="hs-steps">
      <div className="hs-step">
        <span className="hs-n num">1</span>
        <span className="hs-t">Tap Share in the bar</span>
        <span className="hs-art" aria-hidden="true">
          <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 15V3.5M8 7l4-4 4 4" />
            <path d="M7.5 10H7a2 2 0 0 0-2 2v6.5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V12a2 2 0 0 0-2-2h-.5" />
          </svg>
        </span>
      </div>
      <div className="hs-step">
        <span className="hs-n num">2</span>
        <span className="hs-t">Choose Add to Home Screen</span>
        <span className="hs-art wide" aria-hidden="true">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
            <rect x="3.5" y="3.5" width="17" height="17" rx="4.5" />
            <path d="M12 8v8M8 12h8" />
          </svg>
          <span>Add to Home Screen</span>
        </span>
      </div>
      <p className="note">Callout then opens full screen, like any other app.</p>
    </div>
  )
}

/* ------------------------------------------------------------------ registry */

export const STEPS: Record<StepName, StepDef> = {
  person: { title: () => '', aria: (p) => `${p.id === 'self' ? 'You' : (sessionStore.get().peers.find((x) => x.id === p.id)?.name ?? 'Person')}`, Body: PersonBody },
  peerstats: { title: () => 'Connection', Body: PeerStatsBody },
  sounds: { title: () => 'Sounds', Body: SoundsBody },
  invite: { title: () => 'Invite', Body: InviteBody },
  removeroom: { title: (p) => spaceTitle(String(p.space ?? '')), Body: RemoveRoomBody },
  newroom: { title: () => 'New room', Body: NewRoomBody },
  newroom2: { title: () => 'New room', Body: NewRoomBody },
  homescreen: { title: () => 'Home Screen', Body: HomeScreenBody },
  join: { title: () => 'Join with a link', Body: JoinBody },
  channels: { title: () => 'Channels', Body: ChannelsBody },
  newchannel: { title: () => 'New channel', Body: NewChannelBody },
  chat: { title: () => 'Chat', Body: ChatBody },
  ...SETTINGS_STEPS,
  ...ACCOUNT_STEPS,
}


export { warmSettings }
