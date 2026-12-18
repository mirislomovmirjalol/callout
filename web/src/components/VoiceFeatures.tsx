import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { PersonCircle } from '@/components/PersonCircle'
import { tray } from '@/components/tray/tray-store'
import { Label } from '@/components/settings-parts'
import { Btn, PillSlider, Row, Segment, ToggleRow } from '@/components/tray/ui'
import { assistantVoiceName, previewAssistant } from '@/lib/assistant'
import { ASSISTANT_EVENTS, setAssistantEvent, setPosition, updateFeatures, useFeature } from '@/lib/features-settings'
import type { AssistantSwitch, Lang } from '@/lib/assistant-core'
import { select } from '@/lib/haptics'
import { t } from '@/lib/i18n'
import { clampPosition, layout, POSITION_MAX, POSITION_MIN_PEOPLE } from '@/lib/positions-core'
import { sessionStore } from '@/lib/session-state'
import { clamp, OPEN, Spring } from '@/lib/spring'
import { sameFields, useSelect } from '@/lib/ui-store'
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
export function PositionStrip({ people, only }: { people: Who[]; only?: string }) {
  const track = useRef<HTMLDivElement>(null)
  const pans = usePositions(people)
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

/** The "Voice positions" step. */
export function PositionsBody() {
  const on = useFeature('positions')
  const map = useFeature('positionMap')
  const people = useChannelPeople()
  const total = people.length + 1
  const active = on && total >= POSITION_MIN_PEOPLE
  const saved = Object.keys(map).length
  return (
    <div className="ui-stack">
      <ToggleRow icon="users" tint="var(--violet)" label={t('Voice positions')} hint={t('Friends sit a little left or right, so you can tell who is talking. While it is active it adds about 15 ms of delay. It is off in 1:1 calls.')} on={on} onChange={(v) => updateFeatures({ positions: v })} />
      {on && (
        <div className="st-body">
          <p className="st-note" role="status" data-positions-state={active ? 'on' : 'idle'}>
            {total < POSITION_MIN_PEOPLE ? t('Starts with 3 or more people.') : t('Active. Drag a friend to move them.')}
          </p>
          {people.length > 0 ? <PositionStrip people={people} /> : <p className="st-note">{t('Join a channel with friends to place them.')}</p>}
          {saved > 0 && <Btn tone="quiet" label={t('Back to the automatic spread')} onClick={() => updateFeatures({ positionMap: {} })} />}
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
  if (!on) return <Row icon="users" tint="var(--violet)" label={t('Voice position')} value={t('Off')} onClick={() => tray.go('settings.positions')} />
  const total = people.length + 1
  return (
    <div className="st-mt">
      <Label title="Voice position" info={total < POSITION_MIN_PEOPLE ? 'Used when 3 or more people are in the channel.' : undefined} />
      <PositionStrip people={people} only={id} />
      {map[me.name] !== undefined && <Btn tone="quiet" small label={t('Automatic')} onClick={() => setPosition(me.name, null)} />}
    </div>
  )
}
