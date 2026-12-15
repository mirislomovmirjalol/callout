// Room tab: the room card, who is here and talking, tap a person for volume, and the big Mute and Deafen.
import { useEffect, useRef, useState } from 'react'
import { command, deck, levels, setDeafened, setMuted } from './client'
import { Filled, Glyph } from './icons'
import { Circle, LiveCircle, Sheet, Slider, SwitchRow } from './ui'
import { prettySpace, spaceColor, tick } from './util'
import { useStore } from '@/lib/store'
import type { DeckPerson } from '@/lib/deck-protocol'

/** A thin line that follows my mic. It is the card's one moving thing. */
function Wave() {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const cv = ref.current!
    const ctx = cv.getContext('2d')!
    const hist: number[] = new Array(48).fill(0)
    const draw = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      const w = cv.clientWidth
      const h = cv.clientHeight
      if (cv.width !== Math.round(w * dpr)) {
        cv.width = Math.round(w * dpr)
        cv.height = Math.round(h * dpr)
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, w, h)
      ctx.beginPath()
      const mid = h - 14
      hist.forEach((v, i) => {
        const x = (i / (hist.length - 1)) * w
        const y = mid - (v / 100) * (h - 24)
        if (i === 0) ctx.moveTo(x, y)
        else {
          const px = ((i - 0.5) / (hist.length - 1)) * w
          ctx.quadraticCurveTo(px, (mid - (hist[i - 1] / 100) * (h - 24) + y) / 2, x, y)
        }
      })
      ctx.strokeStyle = 'rgba(255,255,255,.9)'
      ctx.lineWidth = 2.5
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      ctx.stroke()
    }
    draw()
    return levels.subscribe(() => {
      hist.push(levels.get().l[0] ?? 0)
      hist.shift()
      draw()
    })
  }, [])
  return <canvas ref={ref} aria-hidden="true" />
}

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
          <p className="note">{p.ping === null ? 'Connecting' : `${p.ping} ms`}</p>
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

export function RoomPanel() {
  const view = useStore(deck, (s) => s)
  const st = view.state
  const [openId, setOpenId] = useState<string | null>(null)
  if (!st) return <div className="loading">Loading the room…</div>

  const mine = st.channels.find((c) => c.id === st.channel)
  const people = mine?.people ?? []
  const muted = view.pending.muted ?? st.muted
  const deafened = view.pending.deafened ?? st.deafened
  const open = people.find((p) => p.id === openId) ?? null
  const color = spaceColor(st.space)

  return (
    <div className="roomwrap">
      <div className="rleft">
        <div className="rcard" style={{ ['--c' as string]: color } as React.CSSProperties}>
          <span className="g">
            <Glyph index={st.space.length} size={28} />
          </span>
          <div className="rn">{prettySpace(st.space)}</div>
          <div className="rs">
            {mine?.name ?? 'Lobby'} · {people.length} here
          </div>
          <Wave />
        </div>
        <div className="chips" role="group" aria-label="Channels">
          {st.channels.map((c) => (
            <button key={c.id} type="button" className="chip" aria-pressed={c.id === st.channel} onClick={() => c.id !== st.channel && command({ action: 'move', args: { channel: c.id } })}>
              {c.name}
              <i>{c.people.length}</i>
            </button>
          ))}
        </div>
        <div className="actions">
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
        </div>
      </div>
      <div className="scroll rright">
        {people.length === 0 ? (
          <p className="empty">Nobody here yet.</p>
        ) : (
          <div className="people">
            {people.map((p, i) => (
              <button key={p.id} type="button" className="person" disabled={p.me} onClick={() => { tick(); setOpenId(p.id) }} aria-label={p.me ? `${p.name} (you)` : `${p.name}, volume ${p.volume}%`}>
                <LiveCircle
                  slot={2 + i}
                  color={p.color}
                  badge={
                    p.muted || p.deafened ? (
                      <span className="badge">
                        <Filled name={p.deafened ? 'headphonesoff' : 'micoff'} size={16} />
                      </span>
                    ) : undefined
                  }
                />
                <span className="nm">{p.me ? 'You' : p.name}</span>
                <span className="sub">{p.deafened ? 'Deafened' : p.muted ? 'Muted' : p.away ? 'Away' : p.localMuted ? 'Muted for you' : ' '}</span>
              </button>
            ))}
          </div>
        )}
      </div>
      <PersonSheet person={open} onClose={() => setOpenId(null)} />
    </div>
  )
}
