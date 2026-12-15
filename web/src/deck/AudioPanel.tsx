// Audio tab: noise suppression, how you talk, a live mic level, and the overall volume. Each one is a setting on the PC.
import { useEffect, useRef, useState } from 'react'
import { command, deck, levels } from './client'
import { Icon } from './icons'
import { Seg, Sheet, Slider, SwitchRow } from './ui'
import { wake } from './wake'
import { updateSettings, useSetting } from '@/lib/settings'
import { useStore } from '@/lib/store'
import type { DeckDevice, DeckMode, DeckNoise, DeckSettingKey } from '@/lib/deck-protocol'

const MODES: Array<{ value: DeckMode; label: string }> = [
  { value: 'voice', label: 'Voice' },
  { value: 'ptt', label: 'Push-to-talk' },
  { value: 'open', label: 'Open mic' },
]
const MODE_TEXT: Record<DeckMode, string> = {
  voice: 'Opens when you speak.',
  ptt: 'Hold your key on the PC to talk.',
  open: 'Always sending while unmuted.',
}
const NOISE: Array<{ value: DeckNoise; label: string }> = [
  { value: 'off', label: 'Off' },
  { value: 'browser', label: 'Browser' },
  { value: 'rnnoise', label: 'AI' },
  { value: 'gtcrn', label: 'Max' },
]
const NOISE_TEXT: Record<DeckNoise, string> = {
  off: 'Your mic as it is. Lowest delay.',
  browser: 'Light filtering built into the browser.',
  rnnoise: 'Removes keyboard and fan noise.',
  gtcrn: 'Strongest filtering, a little more delay.',
}

const setting = (key: DeckSettingKey, value: string | number | boolean) => command({ action: 'setting', args: { key, value } })

function MicMeter() {
  const level = useStore(levels, (s) => s.l[0] ?? 0)
  const gate = useStore(levels, (s) => s.l[1] === 1)
  const bar = useRef<HTMLElement>(null)
  useEffect(() => {
    if (bar.current) bar.current.style.transform = `scaleX(${level / 100})`
  }, [level])
  return (
    <div className="meter" role="meter" aria-label="Mic level" aria-valuemin={0} aria-valuemax={100} aria-valuenow={level}>
      <Icon name="mic" size={20} />
      <div className="bar">
        <i ref={bar} className={gate ? '' : 'off'} />
      </div>
      <span className="db">{gate ? 'Sending' : 'Quiet'}</span>
    </div>
  )
}

function DevicePicker({ title, value, list, keyName, open, onClose }: { title: string; value: string; list: DeckDevice[]; keyName: 'micId' | 'outputId'; open: boolean; onClose: () => void }) {
  return (
    <Sheet open={open} title={title} onClose={onClose}>
      <div className="stack">
        <button type="button" role="radio" aria-checked={value === ''} className="row" onClick={() => { setting(keyName, ''); onClose() }}>
          <span className="tx">System default</span>
          <Icon name="check" className="tick" />
        </button>
        {list.map((d) => (
          <button key={d.id} type="button" role="radio" aria-checked={value === d.id} className="row" onClick={() => { setting(keyName, d.id); onClose() }}>
            <span className="tx">{d.label}</span>
            <Icon name="check" className="tick" />
          </button>
        ))}
      </div>
    </Sheet>
  )
}

export function AudioPanel() {
  const st = useStore(deck, (s) => s.state)
  const awake = useStore(wake, (s) => s)
  const [picker, setPicker] = useState<'micId' | 'outputId' | null>(null)
  const [vol, setVol] = useState<number | null>(null)
  const timer = useRef(0)
  const haptics = useSetting('haptics')
  if (!st) return <div className="loading">Loading…</div>
  const label = (list: DeckDevice[], id: string) => (id ? (list.find((d) => d.id === id)?.label ?? 'Unavailable') : 'System default')

  return (
    <>
      <h1 className="h1">Audio</h1>
      <div className="scroll">
        <div className="lbl">Mic level</div>
        <MicMeter />

        <div className="lbl">Talk mode</div>
        <Seg label="Talk mode" value={st.mode} options={MODES} onChange={(v) => setting('transmitMode', v)} />
        <p className="note" style={{ margin: '10px 4px 0' }}>{MODE_TEXT[st.mode]}</p>

        <div className="lbl">Noise level</div>
        <Seg label="Noise suppression" value={st.noise} options={NOISE} onChange={(v) => setting('suppression', v)} />
        <p className="note" style={{ margin: '10px 4px 0' }}>{NOISE_TEXT[st.noise]}</p>

        <div className="lbl">Overall volume</div>
        <Slider
          label="Everyone"
          value={vol ?? st.outputVolume}
          onChange={(v) => {
            setVol(v)
            if (!timer.current) {
              timer.current = window.setTimeout(() => (timer.current = 0), 200)
              setting('outputVolume', v)
            }
          }}
          onCommit={(v) => {
            window.clearTimeout(timer.current)
            timer.current = 0
            setting('outputVolume', v)
            window.setTimeout(() => setVol(null), 600)
          }}
        />

        <div className="lbl">Devices on the PC</div>
        <div className="stack">
          <button type="button" className="row" onClick={() => setPicker('micId')}>
            <span className="tx">Microphone<small>{label(st.inputs, st.micId)}</small></span>
            <Icon name="chevr" />
          </button>
          <button type="button" className="row" onClick={() => setPicker('outputId')}>
            <span className="tx">Headphones<small>{label(st.outputs, st.outputId)}</small></span>
            <Icon name="chevr" />
          </button>
          <SwitchRow label="Join and leave sounds" on={st.cues} onChange={(on) => setting('cues', on)} />
          <SwitchRow label="Haptics" sub="A short tap when you press" on={haptics} onChange={(on) => updateSettings({ haptics: on })} />
        </div>
        <p className="note" style={{ margin: '24px 4px 0' }}>
          {awake.held ? 'This screen stays on while the page is open.' : awake.supported ? 'This screen may dim after a while. Touch it to keep it on.' : 'This browser cannot keep the screen on. Raise the auto-lock time in iPhone settings.'}
        </p>
      </div>
      <DevicePicker title="Microphone" value={st.micId} list={st.inputs} keyName="micId" open={picker === 'micId'} onClose={() => setPicker(null)} />
      <DevicePicker title="Headphones" value={st.outputId} list={st.outputs} keyName="outputId" open={picker === 'outputId'} onClose={() => setPicker(null)} />
    </>
  )
}
