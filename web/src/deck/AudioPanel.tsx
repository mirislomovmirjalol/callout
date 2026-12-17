// Audio tab: only what a match needs. My mic, how I talk, noise suppression, and each person's volume and mute-for-me.
// Devices, haptics and the rest live in Settings on the PC.
import { useRef, useState } from 'react'
import { command, deck, setMuted } from './client'
import { Filled } from './icons'
import { setShowDeath, showDeath } from './DeathReplay'
import { Circle, Seg, Slider, SwitchRow } from './ui'
import { useStore } from '@/lib/store'
import type { DeckMode, DeckPerson, DeckSettingKey } from '@/lib/deck-protocol'

const MODES: Array<{ value: DeckMode; label: string }> = [
  { value: 'voice', label: 'Voice' },
  { value: 'ptt', label: 'Push-to-talk' },
  { value: 'open', label: 'Open mic' },
]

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
      <Circle color={p.color} size={32} />
      <Slider
        label={p.name}
        value={local ?? p.volume}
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
      <button type="button" className="vmute" aria-pressed={p.localMuted} aria-label={`Mute ${p.name} for me`} onClick={() => command({ action: 'local_mute', args: { id: p.id, on: !p.localMuted } })}>
        <Filled name={p.localMuted ? 'headphonesoff' : 'headphones'} size={20} />
      </button>
    </div>
  )
}

export function AudioPanel() {
  const view = useStore(deck, (s) => s)
  const st = view.state
  if (!st) return <div className="loading">Loading…</div>
  const muted = view.pending.muted ?? st.muted
  const showMine = useStore(showDeath, (s) => s.on)
  const others = (st.channels.find((c) => c.id === st.channel)?.people ?? []).filter((p) => !p.me)

  return (
    <>
      <div className="stack" style={{ flex: 'none' }}>
        <SwitchRow label="Mute my mic" on={muted} onChange={setMuted} />
        <Seg label="Talk mode" value={st.mode} options={MODES} onChange={(v) => setting('transmitMode', v)} />
        <SwitchRow label="Noise suppression" on={st.noise !== 'off'} onChange={(on) => setting('suppression', on ? 'rnnoise' : 'off')} />
        <SwitchRow label="Show my death" sub="Replays how you died, at half speed" on={showMine} onChange={setShowDeath} />
      </div>
      <div className="scroll">
        <div className="stack">
          {others.length === 0 ? (
            <p className="empty">Nobody else here yet.</p>
          ) : (
            others.map((p) => <VolumeRow key={p.id} p={p} />)
          )}
        </div>
      </div>
    </>
  )
}
