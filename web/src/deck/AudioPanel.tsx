// Audio page: what a match needs, in the order a loud room needs it. The noise filter, the gate (how loud you must be
// before the mic opens), how you talk, then each person's volume and mute-for-me. Devices and the rest live on the PC.
import { useRef, useState } from 'react'
import { command, deck, setMuted } from './client'
import { Filled } from './icons'
import { Circle, SwitchRow } from './ui'
import { colorOf } from './util'
import { Info, PillSlider, Segment } from '@/ui/kit'
import { t } from '@/lib/i18n'
import { useStore } from '@/lib/app/store'
import type { DeckMode, DeckNoise, DeckPerson, DeckSettingKey } from '@/lib/phone/deck-protocol'

const MODES = (): Array<{ value: DeckMode; label: string }> => [
  { value: 'voice', label: t('Voice') },
  { value: 'ptt', label: t('Key') },
  { value: 'open', label: t('Open mic') },
]
const NOISE = (): Array<{ value: DeckNoise; label: string }> => [
  { value: 'off', label: t('Off') },
  { value: 'browser', label: t('Browser') },
  { value: 'rnnoise', label: 'AI' },
  { value: 'gtcrn', label: t('Max') },
]
const dB = (v: number) => `${v} dB`

const setting = (key: DeckSettingKey, value: string | number | boolean) => command({ action: 'setting', args: { key, value } })

/** One person: their volume on this PC and a mute-for-me button. */
function VolumeRow({ p }: { p: DeckPerson }) {
  const [local, setLocal] = useState<number | null>(null)
  const timer = useRef(0)
  const send = (v: number) => {
    // Enough for a smooth change on the PC without filling the command budget.
    if (timer.current) return
    timer.current = window.setTimeout(() => (timer.current = 0), 200)
    command({ action: 'volume', args: { id: p.id, percent: v } })
  }
  return (
    <div className="vrow">
      <Circle color={p.color} size={40} />
      <PillSlider
        label={p.name}
        value={local ?? p.volume}
        max={200}
        color={colorOf(p.color)}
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
      <button type="button" className="vmute" aria-pressed={p.localMuted} aria-label={t('Mute {name} for me', { name: p.name })} onClick={() => command({ action: 'local_mute', args: { id: p.id, on: !p.localMuted } })}>
        <Filled name={p.localMuted ? 'headphonesoff' : 'headphones'} size={22} />
      </button>
    </div>
  )
}

/** The gate, moved here from the PC: sent while dragging (a few times a second), and once more on release. */
function Gate({ value }: { value: number }) {
  const [local, setLocal] = useState<number | null>(null)
  const timer = useRef(0)
  return (
    <PillSlider
      label={t('Gate')}
      value={local ?? value}
      min={-80}
      max={-10}
      step={1}
      format={dB}
      onChange={(v) => {
        setLocal(v)
        if (timer.current) return
        timer.current = window.setTimeout(() => (timer.current = 0), 200)
        setting('threshold', v)
      }}
      onCommit={(v) => {
        window.clearTimeout(timer.current)
        timer.current = 0
        setting('threshold', v)
        window.setTimeout(() => setLocal(null), 600)
      }}
    />
  )
}

export function AudioPanel() {
  const view = useStore(deck, (s) => s)
  const st = view.state
  if (!st) return <div className="loading">{t('Loading…')}</div>
  const muted = view.pending.muted ?? st.muted
  const others = (st.channels.find((c) => c.id === st.channel)?.people ?? []).filter((p) => !p.me)

  return (
    <div className="scroll">
      <div className="ui-stack dk-audio">
        <div className="dk-lab">
          <h2 className="ui-label">{t('Noise filter')}</h2>
          <Info about={t('Noise filter')} text={t('Browser: light, no delay. AI: removes keys, fans and hiss. Max: also hides voices behind you, made for loud clubs.')} />
        </div>
        <div className="dk-seg">
          <Segment label={t('Noise filter')} value={st.noise} options={NOISE()} onChange={(v) => setting('suppression', v)} />
        </div>
        {st.mode === 'voice' && st.gate !== undefined && (
          <>
            <div className="dk-lab">
              <h2 className="ui-label">{t('How loud you must be')}</h2>
              <Info about={t('Gate')} text={t('Someone loud next to you opens your mic? Drag right until only your voice gets through.')} />
            </div>
            <Gate value={st.gate} />
          </>
        )}
        <h2 className="ui-label">{t('Talk with')}</h2>
        <div className="dk-seg">
          <Segment label={t('Talk with')} value={st.mode} options={MODES()} onChange={(v) => setting('transmitMode', v)} />
        </div>
        <SwitchRow label={t('Mute my mic')} on={muted} onChange={setMuted} />
        {others.length > 0 && <h2 className="ui-label">{t('Volume')}</h2>}
        {others.length === 0 ? <p className="empty">{t('Nobody else here yet.')}</p> : others.map((p) => <VolumeRow key={p.id} p={p} />)}
      </div>
    </div>
  )
}
