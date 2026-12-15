import { useEffect, useState } from 'react'
import { Icon } from '@/components/Icon'
import { LevelMeter } from '@/components/LevelMeter'
import { Segmented } from '@/components/Segmented'
import { Group, Note, Panel, Row, ToggleRow } from '@/components/settings-parts'
import { Kbd, keyLabel, ShortcutList } from '@/components/Shortcuts'
import { tray } from '@/components/tray/tray-store'
import { Btn, ChoiceList, PillSlider } from '@/components/tray/ui'
import { useDevices } from '@/hooks/use-devices'
import { useMicPreview } from '@/hooks/use-mic-preview'
import { usePtt } from '@/hooks/use-ptt'
import { usePttBridge } from '@/hooks/use-ptt-bridge'
import { canChooseOutput, GATE_LOOKAHEAD_MS, gateLookaheadMs, SUPPRESSION_LATENCY_MS } from '@/lib/audio'
import { beginRebind, cancelRebind, setInPageKey } from '@/lib/ptt'
import { getEngine, levelStore, sessionStore } from '@/lib/session'
import { playCue } from '@/lib/sounds'
import { MIC_GAIN_MAX_DB, updateSettings, useSetting, type Suppression, type ThemeChoice, type TransmitMode } from '@/lib/settings'
import { useStore } from '@/lib/store'
import { cn } from '@/lib/utils'
import { toggleOverlay, useOverlayOpen } from '@/overlay/controller'
import { overlayPrefs, setOverlayShowAll } from '@/overlay/prefs'

/** Level of the live pipeline in a room, or a throwaway preview outside one. */
function useLiveLevel(): number {
  const phase = useStore(sessionStore, (s) => s.phase)
  const roomLevel = useStore(levelStore, (s) => s.level)
  const micId = useSetting('micId')
  const { level } = useMicPreview(micId, phase === 'lobby', () => undefined)
  return phase === 'room' ? roomLevel : level
}

// ---------------------------------------------------------------- voice

const MODE_OPTIONS: Array<{ value: TransmitMode; label: string }> = [
  { value: 'voice', label: 'Voice' },
  { value: 'ptt', label: 'Push-to-talk' },
  { value: 'open', label: 'Open mic' },
]

const MODE_TEXT: Record<TransmitMode, string> = {
  voice: 'The mic opens when you speak louder than the gate. Quiet rooms only: at a PC club neighbours can open it too.',
  ptt: 'The mic is closed until you hold your key. The right choice when people around you are loud.',
  open: 'Everything the mic hears is sent, always. Use headphones and a quiet room.',
}

export function VoiceSection() {
  const mode = useSetting('transmitMode')
  const threshold = useSetting('threshold')
  const level = useLiveLevel()
  const ptt = usePtt()

  return (
    <Panel description="How your mic decides when to transmit.">
      <div className="sgroup">
        <Segmented label="Transmit mode" value={mode} options={MODE_OPTIONS} onChange={(value) => updateSettings({ transmitMode: value })} />
        <Note>{MODE_TEXT[mode]}</Note>
      </div>

      {mode === 'voice' && (
        <section className="sgroup">
          <h3 className="lbl">Sensitivity</h3>
          <div className="tilebox">
            <div className="pad" style={{ display: 'grid', gap: 14 }}>
              <LevelMeter level={level} threshold={threshold} />
              <PillSlider
                label="Gate"
                value={threshold}
                min={-80}
                max={-10}
                step={1}
                format={(v) => `${v} dB`.replace('-', '\u2212')}
                onChange={(next) => updateSettings({ threshold: next })}
              />
              <p className="note">Put the tick above the background and well below your voice. Further left is more sensitive.</p>
            </div>
          </div>
        </section>
      )}

      {mode === 'ptt' && (
        <Group>
          <Row
            title="Push to talk key"
            description={
              ptt.status === 'connected' && ptt.key
                ? `Helper key: ${ptt.key}. In this tab: ${keyLabel(ptt.inPageKey)}.`
                : `In this tab: ${keyLabel(ptt.inPageKey)}. Run the helper to use it inside the game.`
            }
          >
            <Btn small tone="quiet" label="Set up" onClick={() => tray.go('settings.ptt')} />
          </Row>
        </Group>
      )}

      <MicVolumeGroup />

      <Group title="Loud room">
        <Row title="Check my microphone" description="Listens to the room and to you, then sets the gate, or suggests push to talk.">
          <Btn small tone="quiet" label="Check" onClick={() => tray.go('doctor')} />
        </Row>
      </Group>
    </Panel>
  )
}

/** Makeup gain after the gate. Auto keeps your speech near -18 dBFS so friends do not have to boost you. */
function MicVolumeGroup() {
  const auto = useSetting('micAuto')
  const gain = useSetting('micGainDb')
  const text = `${gain >= 0.05 ? '+' : ''}${gain.toFixed(1)} dB`
  return (
    <Group title="Mic volume">
      <ToggleRow
        id="mic-auto"
        title="Auto"
        description="Brings your voice to a good level for everyone. Only your own speech counts, never the noise around you."
        checked={auto}
        onChange={(checked) => updateSettings({ micAuto: checked })}
      />
      <div className="pad" style={{ display: 'grid', gap: 10 }}>
        <PillSlider
          label="Boost"
          value={gain}
          min={0}
          max={MIC_GAIN_MAX_DB}
          step={0.5}
          disabled={auto}
          format={() => (auto ? `${text} auto` : text)}
          onChange={(next) => updateSettings({ micGainDb: next })}
        />
        <p className="note">Applied after the gate, so the gate stays as it is. Loud peaks are rounded off softly.</p>
      </div>
    </Group>
  )
}

// ---------------------------------------------------------------- noise

const NOISE_OPTIONS: Array<{ value: Suppression; label: string }> = [
  { value: 'off', label: 'Off' },
  { value: 'browser', label: 'Browser' },
  { value: 'rnnoise', label: 'AI' },
  { value: 'gtcrn', label: 'Max' },
]

const NOISE_TEXT: Record<Suppression, string> = {
  off: 'Your mic, untouched. Lowest delay, every keystroke and fan included.',
  browser: 'The browser’s built-in filter. Light, and no extra delay from us.',
  rnnoise: 'RNNoise runs on your device and removes keyboard clatter, fans and room hiss. The default.',
  gtcrn: 'GTCRN is a heavier neural model that also pushes back voices in the background. It adds some delay.',
}

export function NoiseSection() {
  const suppression = useSetting('suppression')
  const highpass = useSetting('highpass')
  const echoCancellation = useSetting('echoCancellation')

  return (
    <Panel description="Cleans up your mic before it leaves your device.">
      <div className="sgroup">
        <Segmented
          label="Noise suppression"
          value={suppression}
          options={NOISE_OPTIONS}
          onChange={(value) => updateSettings({ suppression: value })}
        />
        <Note>
          {NOISE_TEXT[suppression]}{' '}
          <b style={{ fontWeight: 500, color: 'var(--text)', whiteSpace: 'nowrap' }} className="num">
            {SUPPRESSION_LATENCY_MS[suppression] > 0
              ? `+${Math.round(SUPPRESSION_LATENCY_MS[suppression])} ms delay.`
              : 'No added delay.'}
          </b>
        </Note>
      </div>
      <Group>
        <ToggleRow
          id="highpass"
          title="Headset voice focus"
          description="Cuts rumble below 100 Hz and a little hiss on top. Made for close-talk headset mics."
          checked={highpass}
          onChange={(checked) => updateSettings({ highpass: checked })}
        />
        <ToggleRow
          id="echo"
          title="Echo cancellation"
          description="Stops speaker sound from looping back. Turn it off with headphones for a purer signal."
          checked={echoCancellation}
          onChange={(checked) => updateSettings({ echoCancellation: checked })}
        />
      </Group>
      <LatencyGroup />
    </Panel>
  )
}

/** Output latency of the audio device: the call's own figure in a space, a throwaway probe context elsewhere. */
function useOutputLatencyMs(): number | null {
  const phase = useStore(sessionStore, (s) => s.phase)
  const low = useSetting('lowLatencyOutput')
  const [value, setValue] = useState<number | null>(null)

  useEffect(() => {
    const round = (seconds: number) => Math.round(seconds * 1000)
    if (phase !== 'lobby') {
      const read = () => setValue((current) => {
        const engine = getEngine()
        return engine ? round((engine.ctx.baseLatency || 0) + (engine.ctx.outputLatency || 0)) : current
      })
      read()
      const timer = window.setInterval(read, 1000)
      return () => window.clearInterval(timer)
    }
    let ctx: AudioContext
    try {
      ctx = new AudioContext({ sampleRate: 48000, latencyHint: low ? 0 : 'interactive' })
    } catch {
      return
    }
    void ctx.resume().catch(() => undefined)
    const timer = window.setTimeout(() => setValue(round((ctx.baseLatency || 0) + (ctx.outputLatency || 0))), 400)
    return () => {
      window.clearTimeout(timer)
      void ctx.close().catch(() => undefined)
    }
  }, [phase, low])

  return value
}

function LatencyLine({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={cn('line', strong && 'strong')}>
      <span>{label}</span>
      <span>{value}</span>
    </div>
  )
}

/** What your voice is delayed by before it leaves the mic chain, recomputed live from the settings. */
function LatencyGroup() {
  const suppression = useSetting('suppression')
  const mode = useSetting('transmitMode')
  const instantGate = useSetting('instantGate')
  const lowLatency = useSetting('lowLatencyOutput')
  const output = useOutputLatencyMs()

  const noiseMs = SUPPRESSION_LATENCY_MS[suppression]
  const gateMs = mode === 'voice' ? gateLookaheadMs(instantGate) : 0
  const total = noiseMs + gateMs + (output ?? 0)
  const fmt = (n: number) => `${Math.round(n)} ms`

  return (
    <Group title="Latency">
      <LatencyLine label="Noise suppression" value={suppression === 'browser' ? 'in capture' : fmt(noiseMs)} />
      <LatencyLine label="Gate look-ahead" value={mode === 'voice' ? fmt(gateMs) : '0 ms'} />
      <LatencyLine label="Audio output" value={output === null ? '…' : `~${fmt(output)}`} />
      <LatencyLine label="Total on this device" value={output === null ? '…' : `~${fmt(total)}`} strong />
      <ToggleRow
        id="instant-gate"
        title={`Instant gate, ${GATE_LOOKAHEAD_MS} ms faster`}
        description="Turns the gate’s look-ahead off. A little faster, but the first few milliseconds of a word can be clipped."
        checked={instantGate}
        onChange={(checked) => updateSettings({ instantGate: checked })}
      />
      <ToggleRow
        id="low-latency-output"
        title="Lowest output latency"
        description="Asks the browser for its smallest audio buffer, about 15 ms less delay. Turns itself off if your device cannot keep up. Applies the next time you join."
        checked={lowLatency}
        onChange={(checked) => updateSettings({ lowLatencyOutput: checked })}
      />
    </Group>
  )
}

// ---------------------------------------------------------------- devices

const DEFAULT_DEVICE = 'default'

function deviceChoices(devices: MediaDeviceInfo[], noun: string) {
  return [
    { id: DEFAULT_DEVICE, label: 'System default' },
    ...devices
      .filter((d) => d.deviceId && d.deviceId !== DEFAULT_DEVICE)
      .map((d, i) => ({ id: d.deviceId, label: d.label || `${noun} ${i + 1}` })),
  ]
}

export function MicSection() {
  const { inputs } = useDevices()
  const micId = useSetting('micId')
  const level = useLiveLevel()
  const choices = deviceChoices(inputs, 'Microphone')
  const known = choices.some((c) => c.id === micId)
  return (
    <div>
      <div className="meter">
        <Icon name="mic" />
        <div style={{ flex: 1 }}>
          <LevelMeter level={level} />
        </div>
        <span className="db num">{`${Math.round(Math.max(-80, level))} dB`.replace('-', '\u2212')}</span>
      </div>
      <Btn label="Check my microphone" onClick={() => tray.go('doctor')} />
      <h3 className="lbl mt">Device</h3>
      <ChoiceList label="Microphone" choices={choices} value={known ? micId : DEFAULT_DEVICE} onChange={(id) => updateSettings({ micId: id === DEFAULT_DEVICE ? '' : id })} />
    </div>
  )
}

export function OutputSection() {
  const { outputs } = useDevices()
  const outputId = useSetting('outputId')
  const choices = deviceChoices(outputs, 'Speaker')
  const known = choices.some((c) => c.id === outputId)
  if (!canChooseOutput()) return <p className="note">Your browser plays through the system default output. Change it in your system sound settings.</p>
  return (
    <div>
      <h3 className="lbl">Device</h3>
      <ChoiceList label="Output" choices={choices} value={known ? outputId : DEFAULT_DEVICE} onChange={(id) => updateSettings({ outputId: id === DEFAULT_DEVICE ? '' : id })} />
    </div>
  )
}

// ---------------------------------------------------------------- sounds

export function SoundsSection() {
  const cues = useSetting('cues')
  const haptics = useSetting('haptics')
  const volume = useSetting('cueVolume')
  const soundVolume = useSetting('soundVolume')
  return (
    <Panel description="Short cues when people join, leave, move or change state.">
      <Group>
        <ToggleRow
          id="cues"
          title="Sound cues"
          description="Soft tones for join, leave, move, mute, deafen and push to talk."
          checked={cues}
          onChange={(checked) => updateSettings({ cues: checked })}
        />
        <ToggleRow
          id="haptics"
          title="Haptics"
          description="A short tap on your phone for presses, tabs, sounds and sent messages."
          checked={haptics}
          onChange={(checked) => updateSettings({ haptics: checked })}
        />
      </Group>
      <div className="sgroup">
        <PillSlider
          label="Cue volume"
          value={Math.round(volume * 100)}
          min={0}
          max={100}
          step={5}
          disabled={!cues}
          onChange={(next) => updateSettings({ cueVolume: next / 100 })}
          onCommit={(next) => playCue('join', next / 100)}
        />
        <PillSlider
          label="Soundboard volume"
          value={Math.round(soundVolume * 100)}
          min={0}
          max={100}
          step={5}
          onChange={(next) => updateSettings({ soundVolume: next / 100 })}
        />
      </div>
      <section className="sgroup">
        <h3 className="lbl">Preview</h3>
        <div style={{ display: 'flex', gap: 8 }}>
          {(['join', 'leave', 'mute'] as const).map((kind) => (
            <Btn key={kind} small tone="quiet" label={kind[0].toUpperCase() + kind.slice(1)} disabled={!cues} onClick={() => playCue(kind, volume)} style={{ flex: 1 }} />
          ))}
        </div>
      </section>
    </Panel>
  )
}

// ---------------------------------------------------------------- push-to-talk

export function PttSection() {
  usePttBridge(true)
  const ptt = usePtt()
  const port = useSetting('pttHelperPort')
  const [portText, setPortText] = useState(String(port))
  const [capturing, setCapturing] = useState(false)

  useEffect(() => setPortText(String(port)), [port])

  useEffect(() => {
    if (!capturing) return
    const onKey = (event: KeyboardEvent) => {
      event.preventDefault()
      event.stopPropagation()
      if (event.code !== 'Escape') setInPageKey(event.code)
      setCapturing(false)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [capturing])

  const connected = ptt.status === 'connected'
  const searching = ptt.status === 'connecting' || ptt.status === 'off'

  return (
    <Panel description="Browsers cannot see keys while the game has focus. A tiny helper on your PC can.">
      <Group title="Helper">
        <div className="pad" style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
          <span aria-hidden="true" className={cn('dot', connected ? 'ok' : searching ? 'warn' : '')} style={{ marginTop: 7 }} />
          <div role="status" style={{ display: 'grid', gap: 2 }}>
            <p style={{ fontSize: 16, fontWeight: 500 }}>{connected ? 'Helper connected' : searching ? 'Looking for the helper' : 'Helper not found'}</p>
            <p className="note">
              {connected
                ? `Key: ${ptt.key ?? 'not set yet'}${ptt.helperVersion ? `, version ${ptt.helperVersion}` : ''}`
                : ptt.status === 'unavailable' && ptt.error
                  ? ptt.error
                  : 'Run it on the PC where you play, then keep its window open.'}
            </p>
          </div>
        </div>
        <div className="pad" style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <a className={cn('btn sm', !connected ? '' : 'quiet')} href="/download/callout-ptt.exe" download style={{ display: 'inline-grid' }}>
            Download for Windows
          </a>
          <Btn small tone="quiet" disabled={!connected} label={ptt.rebinding ? 'Press a key, or cancel' : 'Rebind key'} onClick={() => (ptt.rebinding ? cancelRebind() : beginRebind())} />
        </div>
        <p className="note pad">
          A single portable .exe: no installer, no admin rights. It only watches your push to talk key and never blocks input, so your game binds keep working.
          Some club PCs block running downloaded programs. If yours does, use the voice gate.
        </p>
      </Group>

      <Group title="In this tab">
        <Row title="Hold to talk key" description="Works while this tab is in front. Handy for testing.">
          <button type="button" className="btn sm quiet" aria-live="polite" onClick={() => setCapturing((v) => !v)} style={{ minWidth: 92 }}>
            {capturing ? 'Press a key' : <Kbd>{keyLabel(ptt.inPageKey)}</Kbd>}
          </button>
        </Row>
        <Row title="Helper port" description="Only change this if you started the helper on another port.">
          <div className="field" style={{ width: 96, height: 40, padding: '0 8px' }}>
            <input
              inputMode="numeric"
              aria-label="Helper port"
              value={portText}
              onChange={(e) => setPortText(e.target.value.replace(/\D/g, '').slice(0, 5))}
              onBlur={() => {
                const next = Number(portText)
                if (next > 0 && next < 65536) updateSettings({ pttHelperPort: next })
                else setPortText(String(port))
              }}
              style={{ textAlign: 'center', fontSize: 14 }}
              className="num"
            />
          </div>
        </Row>
      </Group>
    </Panel>
  )
}

// ---------------------------------------------------------------- appearance

const THEMES: Array<{ value: ThemeChoice; label: string; bg: string; bar: string }> = [
  { value: 'light', label: 'Light', bg: '#fff', bar: '#E3E3E7' },
  { value: 'dark', label: 'Dark', bg: '#000', bar: '#2E2E2E' },
  { value: 'system', label: 'System', bg: '#fff', bar: '#bbb' },
]

export function AppearanceSection() {
  const theme = useSetting('theme')
  return (
    <div className="theme3" role="radiogroup" aria-label="Theme">
      {THEMES.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={o.value === theme} className="th" onClick={() => updateSettings({ theme: o.value })}>
          <span className="sw" style={{ background: o.value === 'system' ? 'linear-gradient(90deg,#fff 50%,#000 50%)' : o.bg, boxShadow: 'inset 0 0 0 1px rgba(128,128,128,.35)' }}>
            <i style={{ top: 12, background: o.bar }} />
            <i style={{ top: 24, width: '40%', right: 'auto', background: o.bar }} />
          </span>
          {o.label}
        </button>
      ))}
    </div>
  )
}

export function OverlaySection() {
  const showAll = useStore(overlayPrefs, (s) => s.showAll)
  const open = useOverlayOpen()
  const inRoom = useStore(sessionStore, (s) => s.phase !== 'lobby')
  return (
    <div className="stack">
      <Group>
        <Row title={open ? 'Overlay is open' : 'Show the overlay'} description={inRoom ? 'A small window that stays over your game and lists who is talking.' : 'Join a room first. The overlay lists who is talking in it.'}>
          {/* Straight from the click: the browser only opens the window inside a user gesture. */}
          <Btn small label={open ? 'Close' : 'Open'} disabled={!inRoom && !open} onClick={() => void toggleOverlay()} />
        </Row>
        <ToggleRow
          id="overlay-all"
          title="Show everyone"
          description="The overlay lists only the people who are talking. Turn this on to list the whole channel."
          checked={showAll}
          onChange={setOverlayShowAll}
        />
      </Group>
    </div>
  )
}

export function ShortcutsSection() {
  return <ShortcutList />
}
