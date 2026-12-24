import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { PersonCircle } from '@/components/PersonCircle'
import { tray } from '@/components/tray/tray-store'
import { Label } from '@/components/settings/settings-parts'
import { Btn, PillSlider, Row, Segment, ToggleRow } from '@/components/tray/ui'
import { assistantVoiceName, previewAssistant } from '@/lib/audio/assistant'
import { Segmented } from '@/components/Segmented'
import { ASSISTANT_EVENTS, setAssistantEvent, setPosition, setSide, setSides, updateFeatures, useFeature } from '@/lib/audio/features-settings'
import type { AssistantSwitch, Lang } from '@/lib/audio/assistant-core'
import { select } from '@/lib/app/haptics'
import { t } from '@/lib/i18n'
import { clampPosition, flipSides, placeAll, POSITION_MAX, type Placement, type Side } from '@/lib/audio/positions-core'
import { meOf, seatStore } from '@/lib/audio/positions'
import { sessionStore } from '@/lib/call/session-state'
import { useStore } from '@/lib/app/store'
import { clamp, OPEN, Spring } from '@/lib/app/spring'
import { sameFields, useSelect } from '@/lib/app/ui-store'
import '@/ui/screens/settings.css'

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
    <div className="ui-stack">
      <ToggleRow icon="talk" tint="var(--violet)" label={t('Voice assistant')} hint={t('Says short notices out loud, so you can keep your eyes on the game')} on={on} onChange={(v) => updateFeatures({ assistant: v })} />
      {on && (
        <div className="st-body">
          <Label title="Language" info={voice ? t('Voice: {name}. Names are only read when a voice can say them.', { name: voice }) : undefined} />
          <Segment label={t('Language')} value={lang} options={LANGS} onChange={(v) => updateFeatures({ assistantLang: v })} />
          {!voice && <p className="ui-note st-intro">{t('No speech voice here. You will hear tones.')}</p>}
          <PillSlider label={t('Volume')} value={Math.round(volume * 100)} min={10} max={100} step={5} onChange={(v) => updateFeatures({ assistantVolume: v / 100 })} />
          <Label title="Say it when" />
          <div className="ui-stack">
            {ASSISTANT_EVENTS.map((e) => (
              <ToggleRow key={e} icon="bell" tint="var(--red)" label={t(EVENT_LABEL[e])} on={events[e]} onChange={(v) => setAssistantEvent(e, v)} />
            ))}
          </div>
          <Btn tone="quiet" label={t('Hear it')} onClick={previewAssistant} />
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
  /** In the same club as me (the call stays on the local network). */
  lan: boolean
}

const sameWho = (a: Who[], b: Who[]) => a.length === b.length && a.every((w, i) => sameFields(w, b[i]))

function useChannelPeople(): Who[] {
  return useSelect(sessionStore, (s) => s.peers.map((p) => ({ id: p.id, name: p.name, color: p.color, lan: p.type === 'lan' })), sameWho)
}

/** Where everybody sits right now, by the same rules the call uses (positions.ts). */
function usePlacement(people: Who[]): Placement {
  const saved = useFeature('positionMap')
  const sides = useFeature('sides')
  const row = useStore(seatStore, (s) => s.row)
  const me = useSelect(sessionStore, meOf, sameFields)
  return placeAll(people, me, { saved, sides, row })
}

const SIDE_OPTIONS: Array<{ value: Side; label: string }> = [
  { value: 'left', label: 'Left' },
  { value: 'right', label: 'Right' },
]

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
    if (Math.abs(next) < 0.06) next = 0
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
    const d = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 0.1 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -0.1 : 0
    if (!d) return
    e.preventDefault()
    const next = clampPosition(Math.round((pan + d) / 0.1) * 0.1)
    move(Math.abs(next) < 0.05 ? 0 : next)
    onEnd()
  }
  const side = pan < -0.02 ? 'left' : pan > 0.02 ? 'right' : 'centre'
  return (
    <div
      ref={el}
      className="pos-dot st-pos-dot"
      role="slider"
      tabIndex={0}
      aria-label={t('{name} position', { name: who.name })}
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
      <span className="st-pos-name">{who.name}</span>
    </div>
  )
}

/** A strip with one dot per person. Drag a dot to move that voice; it is saved under the person's name. */
function PositionStrip({ people, pans, only }: { people: Who[]; pans: Record<string, number>; only?: string }) {
  const track = useRef<HTMLDivElement>(null)
  const [drag, setDrag] = useState<string | null>(null)
  return (
    <div className="st-pos" data-positions>
      <div ref={track} className="pos-track st-pos-track" style={{ '--dot': `${DOT}px` } as React.CSSProperties}>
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
      <div className="st-pos-end">
        <span>{t('Left')}</span>
        <span>{t('Right')}</span>
      </div>
    </div>
  )
}

/** "Bobur is on my left / right": one tap, remembered by name. */
function SidePick({ who, side, labelHidden }: { who: Who; side: Side; labelHidden?: boolean }) {
  return (
    <Segmented
      className="st-side"
      label={labelHidden ? t('Where {name} sits', { name: who.name }) : who.name}
      labelHidden={labelHidden}
      value={side}
      options={SIDE_OPTIONS.map((o) => ({ value: o.value, label: t(o.label) }))}
      onChange={(v) => setSide(who.name, v)}
    />
  )
}

/** The "Voice positions" step. */
export function PositionsBody() {
  const on = useFeature('positions')
  const map = useFeature('positionMap')
  const sides = useFeature('sides')
  const people = useChannelPeople()
  const placement = usePlacement(people)
  const seats = useStore(seatStore, (s) => s.status)
  const club = people.filter((p) => p.lan)
  const found = placement.source === 'sound'
  const changed = Object.keys(map).length + Object.keys(sides).length > 0
  const state = people.length === 0 ? 'idle' : club.length === 0 ? 'on' : found ? 'found' : seats === 'listening' ? 'listening' : 'club'
  const status = {
    idle: t('Join a channel with friends to place them.'),
    on: t('Active. Drag a friend to move them.'),
    found: t('Seats found in this club.'),
    listening: t('Finding the seats in this club by sound. Talk as usual.'),
    club: t('In this club with you: {names}. Tap the side they sit on.', { names: club.map((w) => w.name).join(', ') }),
  }[state]
  return (
    <div className="ui-stack">
      <ToggleRow icon="users" tint="var(--violet)" label={t('Voice positions')} hint={t('Each voice comes from where that friend sits: friends in your club from their side. A placed voice comes about 16 ms later.')} on={on} onChange={(v) => updateFeatures({ positions: v })} />
      {on && (
        <div className="st-body">
          <p className="st-note" role="status" data-positions-state={state === 'idle' ? 'idle' : 'on'} data-seats={state}>
            {status}
          </p>
          {people.length > 0 && <PositionStrip people={people} pans={placement.pos} />}
          {club.map((w) => (
            <SidePick key={w.id} who={w} side={placement.sides[w.id] ?? 'right'} />
          ))}
          {club.length > 0 && <Btn tone="quiet" label={t('Flip sides')} onClick={() => setSides(flipSides(placement, club, sides))} />}
          {changed && <Btn tone="quiet" label={t('Back to the automatic spread')} onClick={() => updateFeatures({ positionMap: {}, sides: {} })} />}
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
  const placement = usePlacement(people)
  const who = people.find((p) => p.id === id)
  if (!who) return null
  if (!on) return <Row icon="users" tint="var(--violet)" label={t('Voice position')} value={t('Off')} onClick={() => tray.go('settings.positions')} />
  return (
    <div className="st-mt">
      <Label title="Voice position" info={who.lan ? 'In the same club as you: tap the side this friend sits on.' : undefined} />
      {who.lan && <SidePick who={who} side={placement.sides[id] ?? 'right'} labelHidden />}
      <PositionStrip people={people} pans={placement.pos} only={id} />
      {map[who.name] !== undefined && <Btn tone="quiet" small label={t('Automatic')} onClick={() => setPosition(who.name, null)} />}
    </div>
  )
}
