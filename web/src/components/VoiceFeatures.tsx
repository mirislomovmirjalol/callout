import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { PersonCircle } from '@/components/PersonCircle'
import { tray } from '@/components/tray/tray-store'
import { Btn, PillSlider, Row, Segment, ToggleRow } from '@/components/tray/ui'
import { assistantVoiceName, previewAssistant } from '@/lib/assistant'
import { ASSISTANT_EVENTS, setAssistantEvent, setPosition, updateFeatures, useFeature } from '@/lib/features-settings'
import type { AssistantSwitch, Lang } from '@/lib/assistant-core'
import { select } from '@/lib/haptics'
import { clampPosition, layout, POSITION_MAX, POSITION_MIN_PEOPLE } from '@/lib/positions-core'
import { sessionStore } from '@/lib/session-state'
import { clamp, OPEN, Spring } from '@/lib/spring'
import { sameFields, useSelect } from '@/lib/ui-store'
import './features.css'

// ---------------------------------------------------------------- voice assistant

const LANGS: Array<{ value: Lang; label: string }> = [
  { value: 'uz', label: 'Oʻzbek' },
  { value: 'ru', label: 'Русский' },
  { value: 'en', label: 'English' },
]

const EVENT_LABEL: Record<AssistantSwitch, string> = {
  joined: 'Someone joins',
  left: 'Someone leaves',
  muted: 'You mute',
  unmuted: 'You unmute',
  deafened: 'You deafen or undeafen',
  moved: 'You change channel',
  lost: 'Connection lost',
  back: 'Connection back',
  chat: 'New chat message',
}

/** The "Voice assistant" step: a master switch, one switch per notice, the language and the volume. */
export function AssistantBody() {
  const on = useFeature('assistant')
  const lang = useFeature('assistantLang')
  const volume = useFeature('assistantVolume')
  const events = useFeature('assistantEvents')
  const [voice, setVoice] = useState<string | null>(() => assistantVoiceName())
  // Speech voices arrive a moment after the page loads.
  useEffect(() => {
    const synth = typeof speechSynthesis === 'undefined' ? null : speechSynthesis
    const refresh = () => setVoice(assistantVoiceName())
    refresh()
    synth?.addEventListener?.('voiceschanged', refresh)
    return () => synth?.removeEventListener?.('voiceschanged', refresh)
  }, [lang])

  return (
    <div className="stack">
      <ToggleRow icon="talk" label="Voice assistant" hint="Says short notices out loud, so you can keep your eyes on the game" on={on} onChange={(v) => updateFeatures({ assistant: v })} />
      {on && (
        <div className="va-body">
          <h3 className="lbl">Language</h3>
          <Segment label="Language" value={lang} options={LANGS} onChange={(v) => updateFeatures({ assistantLang: v })} />
          <p className="note" style={{ margin: '0 4px' }}>
            {voice ? `Voice: ${voice}. Names are only read when a voice can say them.` : 'This device has no speech voice. You will hear short tones instead.'}
          </p>
          <PillSlider label="Volume" value={Math.round(volume * 100)} min={10} max={100} step={5} onChange={(v) => updateFeatures({ assistantVolume: v / 100 })} />
          <h3 className="lbl">Say it when</h3>
          <div className="stack">
            {ASSISTANT_EVENTS.map((e) => (
              <ToggleRow key={e} label={EVENT_LABEL[e]} on={events[e]} onChange={(v) => setAssistantEvent(e, v)} />
            ))}
          </div>
          <Btn tone="quiet" label="Hear it" onClick={previewAssistant} />
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------- voice positions

interface Who {
  id: string
  name: string
  color: number
}

const sameWho = (a: Who[], b: Who[]) => a.length === b.length && a.every((w, i) => sameFields(w, b[i]))

function useChannelPeople(): Who[] {
  return useSelect(sessionStore, (s) => s.peers.map((p) => ({ id: p.id, name: p.name, color: p.color })), sameWho)
}

/** Where everybody sits right now: the saved spot by name, else the even spread over the whole channel. */
function usePositions(people: Who[]): Record<string, number> {
  const saved = useFeature('positionMap')
  return layout(people, saved)
}

const DOT = 36

function Dot({ who, pan, dragging, onDrag, onEnd, track }: { who: Who; pan: number; dragging: boolean; onDrag: (pan: number) => void; onEnd: () => void; track: React.RefObject<HTMLDivElement | null> }) {
  const el = useRef<HTMLDivElement>(null)
  const target = (pan + POSITION_MAX) / (2 * POSITION_MAX)
  const [spring] = useState(() => new Spring(target, { ...OPEN, eps: 0.001 }))

  useEffect(() => {
    const s = spring
    s.on = (x) => el.current?.style.setProperty('--x', String(x))
    el.current?.style.setProperty('--x', String(s.x))
    return () => {
      s.stop()
      s.on = null
    }
  }, [])
  useEffect(() => {
    const s = spring
    if (dragging) s.set(target)
    else void s.to(target)
  }, [target, dragging])

  const fromPointer = (e: PointerEvent) => {
    const r = track.current!.getBoundingClientRect()
    const usable = r.width - DOT
    const f = clamp((e.clientX - r.left - DOT / 2) / usable, 0, 1)
    let next = clampPosition(f * 2 * POSITION_MAX - POSITION_MAX)
    // Sticks to the middle.
    if (Math.abs(next) < 0.03) next = 0
    return next
  }
  const lastMid = useRef(false)
  const move = (next: number) => {
    const mid = next === 0
    if (mid && !lastMid.current) select()
    lastMid.current = mid
    onDrag(next)
  }
  const onKey = (e: KeyboardEvent) => {
    const d = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 0.05 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -0.05 : 0
    if (!d) return
    e.preventDefault()
    const next = clampPosition(Math.round((pan + d) / 0.05) * 0.05)
    move(Math.abs(next) < 0.025 ? 0 : next)
    onEnd()
  }
  const side = pan < -0.02 ? 'left' : pan > 0.02 ? 'right' : 'centre'
  return (
    <div
      ref={el}
      className="pos-dot"
      role="slider"
      tabIndex={0}
      aria-label={`${who.name} position`}
      aria-valuemin={-100}
      aria-valuemax={100}
      aria-valuenow={Math.round((pan / POSITION_MAX) * 100)}
      aria-valuetext={side}
      data-nodrag
      data-dragging={dragging || undefined}
      data-name={who.name}
      onKeyDown={onKey}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId)
        lastMid.current = pan === 0
        move(fromPointer(e))
      }}
      onPointerMove={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) move(fromPointer(e))
      }}
      onPointerUp={onEnd}
      onPointerCancel={onEnd}
    >
      <PersonCircle name={who.name} color={who.color} size={DOT - 4} />
      <span className="pos-name">{who.name}</span>
    </div>
  )
}

/** A strip with one dot per person. Drag a dot to move that voice; it is saved under the person's name. */
export function PositionStrip({ people, only }: { people: Who[]; only?: string }) {
  const track = useRef<HTMLDivElement>(null)
  const pans = usePositions(people)
  const [drag, setDrag] = useState<string | null>(null)
  return (
    <div className="pos" data-positions>
      <div ref={track} className="pos-track" style={{ '--dot': `${DOT}px` } as React.CSSProperties}>
        {people.filter((w) => !only || w.id === only).map((w) => (
          <Dot
            key={w.id}
            who={w}
            pan={pans[w.id] ?? 0}
            dragging={drag === w.id}
            track={track}
            onDrag={(p) => {
              setDrag(w.id)
              setPosition(w.name, p)
            }}
            onEnd={() => setDrag(null)}
          />
        ))}
      </div>
      <div className="pos-end">
        <span>Left</span>
        <span>Right</span>
      </div>
    </div>
  )
}

/** The "Voice positions" step. */
export function PositionsBody() {
  const on = useFeature('positions')
  const map = useFeature('positionMap')
  const people = useChannelPeople()
  const total = people.length + 1
  const active = on && total >= POSITION_MIN_PEOPLE
  const saved = Object.keys(map).length
  return (
    <div className="stack">
      <ToggleRow icon="users" label="Voice positions" hint="Friends sit a little left or right, so you can tell who is talking" on={on} onChange={(v) => updateFeatures({ positions: v })} />
      {on && (
        <div className="va-body">
          <p className="note warn" style={{ margin: '0 4px' }}>While it is active your friends play through the audio engine, which adds about 15 ms of delay. It is off in 1:1 calls.</p>
          <p className="note" role="status" style={{ margin: '0 4px' }} data-positions-state={active ? 'on' : 'idle'}>
            {total < POSITION_MIN_PEOPLE ? `Starts when 3 or more people are in your channel. Right now there ${total === 1 ? 'is 1' : 'are ' + total}.` : 'Active in this channel. Drag a friend to move them.'}
          </p>
          {people.length > 0 ? <PositionStrip people={people} /> : <p className="note" style={{ margin: '0 4px' }}>Join a channel with friends to place them.</p>}
          {saved > 0 && <Btn tone="quiet" label="Back to the automatic spread" onClick={() => updateFeatures({ positionMap: {} })} />}
        </div>
      )}
    </div>
  )
}

/** One person's spot, in their tray. Off: a row that leads to the switch. */
export function PersonPosition({ id }: { id: string }) {
  const on = useFeature('positions')
  const map = useFeature('positionMap')
  const people = useChannelPeople()
  const me = people.find((p) => p.id === id)
  if (!me) return null
  if (!on) return <Row icon="users" label="Voice position" value="Off" onClick={() => tray.go('settings.positions')} />
  const total = people.length + 1
  return (
    <div className="mt">
      <h3 className="lbl">Voice position</h3>
      <PositionStrip people={people} only={id} />
      {total < POSITION_MIN_PEOPLE && <p className="note" style={{ margin: '8px 4px 0' }}>Used when 3 or more people are in the channel.</p>}
      {map[me.name] !== undefined && <Btn tone="quiet" small label="Automatic" onClick={() => setPosition(me.name, null)} style={{ marginTop: 8 }} />}
    </div>
  )
}
