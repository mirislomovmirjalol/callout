// The one screen: a thin top line (room, who is here, Sounds, Chat), the game area, and the big Mute, Deafen and Clip.
import { useRef, useState } from 'react'
import { ChatPanel } from './ChatPanel'
import { Stage } from './ClipCard'
import { command, deck, setDeafened, setMuted } from './client'
import { Filled, Icon } from './icons'
import { SoundsPanel } from './SoundsPanel'
import { Circle, LiveCircle, Sheet, Slider, SwitchRow } from './ui'
import { prettySpace, tick } from './util'
import { useStore } from '@/lib/store'
import type { DeckChannel, DeckPerson } from '@/lib/deck-protocol'

function PersonSheet({ person, onClose }: { person: DeckPerson | null; onClose: () => void }) {
  // Keep showing the last person while the sheet slides out.
  const [kept, setKept] = useState<DeckPerson | null>(person)
  const [local, setLocal] = useState<number | null>(null)
  const timer = useRef(0)
  if (person && person !== kept) {
    if (person.id !== kept?.id) setLocal(null)
    setKept(person)
  }
  const p = person ?? kept
  if (!p) return null
  const shown = local ?? p.volume
  const send = (v: number) => {
    // Enough for a smooth change on the PC without filling the command budget (10 at once, then 5 a second).
    if (timer.current) return
    timer.current = window.setTimeout(() => (timer.current = 0), 200)
    command({ action: 'volume', args: { id: p.id, percent: v } })
  }
  return (
    <Sheet open={!!person} title={p.name} onClose={onClose}>
      <div className="stack">
        <div className="sheet-who">
          <Circle color={p.color} size={72} />
          <p className="note">{p.ping ? `${p.ping} ms away` : 'Connected'}</p>
        </div>
        <Slider
          label="Volume"
          value={shown}
          max={200}
          onChange={(v) => {
            setLocal(v)
            send(v)
          }}
          onCommit={(v) => {
            window.clearTimeout(timer.current)
            timer.current = 0
            command({ action: 'volume', args: { id: p.id, percent: v } })
            window.setTimeout(() => setLocal(null), 600)
          }}
        />
        <SwitchRow label="Mute for me" sub="Only on this PC" on={p.localMuted} onChange={(on) => command({ action: 'local_mute', args: { id: p.id, on } })} />
      </div>
    </Sheet>
  )
}

function Face({ p, slot, onOpen }: { p: DeckPerson; slot: number; onOpen: () => void }) {
  const state = p.deafened ? 'deafened' : p.muted ? 'muted' : p.localMuted ? 'muted for you' : ''
  return (
    <button type="button" className="person" disabled={p.me} onClick={onOpen} aria-label={`${p.me ? `${p.name} (you)` : `${p.name}, volume ${p.volume}%`}${state ? `, ${state}` : ''}`}>
      <LiveCircle
        slot={slot}
        size={30}
        color={p.color}
        badge={
          p.muted || p.deafened ? (
            <span className="badge">
              <Filled name={p.deafened ? 'headphonesoff' : 'micoff'} size={10} />
            </span>
          ) : undefined
        }
      />
    </button>
  )
}

function ChannelSheet({ open, channels, current, onClose }: { open: boolean; channels: DeckChannel[]; current: string; onClose: () => void }) {
  return (
    <Sheet open={open} title="Channel" onClose={onClose}>
      <div className="stack" role="radiogroup" aria-label="Channel">
        {channels.map((c) => (
          <button
            key={c.id}
            type="button"
            role="radio"
            aria-checked={c.id === current}
            className="row"
            onClick={() => {
              if (c.id !== current) command({ action: 'move', args: { channel: c.id } })
              onClose()
            }}
          >
            <span className="tx">
              {c.name}
              <small>{c.people.length} here</small>
            </span>
            <Icon name="check" className="tick" />
          </button>
        ))}
      </div>
    </Sheet>
  )
}

type Sheeted = 'sounds' | 'chat' | 'channels' | null

export function RoomPanel() {
  const view = useStore(deck, (s) => s)
  const st = view.state
  const [openId, setOpenId] = useState<string | null>(null)
  const [sheet, setSheet] = useState<Sheeted>(null)
  const closeSheet = useRef(() => setSheet(null)).current
  if (!st) return <div className="loading">Loading the room…</div>

  const mine = st.channels.find((c) => c.id === st.channel)
  const people = mine?.people ?? []
  const muted = view.pending.muted ?? st.muted
  const deafened = view.pending.deafened ?? st.deafened
  const open = people.find((p) => p.id === openId) ?? null
  const several = st.channels.length > 1
  const name = prettySpace(st.space)

  return (
    <>
      <header className="top">
        {several ? (
          <button type="button" className="rname" aria-label={`${name}, channel ${mine?.name ?? 'Lobby'}. Change channel`} onClick={() => { tick(); setSheet('channels') }}>
            <span>{mine?.name && mine.name !== 'Lobby' ? `${name} · ${mine.name}` : name}</span>
            <Icon name="chevd" size={18} />
          </button>
        ) : (
          <h1 className="rname">
            <span>{name}</span>
          </h1>
        )}
        <div className="faces" role="group" aria-label="People here">
          {people.map((p, i) => (
            <Face key={p.id} p={p} slot={2 + i} onOpen={() => { tick(); setOpenId(p.id) }} />
          ))}
        </div>
        <button type="button" className="iconbtn" aria-label="Sounds" onClick={() => { tick(); setSheet('sounds') }}>
          <Filled name="sounds" size={22} />
        </button>
        <button type="button" className="iconbtn" aria-label={view.unread > 0 ? `Chat, ${view.unread} unread` : 'Chat'} onClick={() => { tick(); setSheet('chat') }}>
          <Filled name="chat" size={22} />
          {view.unread > 0 && <span className="dot" />}
        </button>
      </header>

      <div className="main">
        <Stage game={st.game} rec={!!st.rec} />
        <div className="controls">
          <button type="button" className={`big${muted ? ' on' : ''}`} aria-pressed={muted} onClick={() => { tick(); setMuted(!muted) }}>
            <Filled name={muted ? 'micoff' : 'mic'} size={30} />
            <span>
              {muted ? 'Muted' : 'Mute'}
              <small>{muted ? 'Tap to unmute' : 'You are live'}</small>
            </span>
          </button>
          <button type="button" className={`big${deafened ? ' on' : ''}`} aria-pressed={deafened} onClick={() => { tick(); setDeafened(!deafened) }}>
            <Filled name={deafened ? 'headphonesoff' : 'headphones'} size={30} />
            <span>
              {deafened ? 'Deafened' : 'Deafen'}
              <small>{deafened ? 'Tap to hear' : 'You hear all'}</small>
            </span>
          </button>
          <button type="button" className="big clipbtn" disabled={!st.rec} onClick={() => { tick(); command({ action: 'clip' }) }}>
            <Filled name="film" size={26} />
            <span>
              Clip
              <small>{st.rec ? 'Save the last 30 seconds' : 'Turn on Record on the PC'}</small>
            </span>
          </button>
        </div>
      </div>

      <PersonSheet person={open} onClose={() => setOpenId(null)} />
      <Sheet open={sheet === 'sounds'} title="Sounds" onClose={closeSheet}>
        <SoundsPanel />
      </Sheet>
      <Sheet open={sheet === 'chat'} title="Chat" onClose={closeSheet}>
        <ChatPanel />
      </Sheet>
      <ChannelSheet open={sheet === 'channels'} channels={st.channels} current={st.channel} onClose={closeSheet} />
    </>
  )
}
