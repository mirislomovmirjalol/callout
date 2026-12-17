import { useEffect, useState } from 'react'
import '@/design/sound.css'
import { Icon } from '@/components/Icon'
import { LevelMeter } from '@/components/LevelMeter'
import { Places } from '@/components/Places'
import { Group, Panel, Row, ToggleRow } from '@/components/settings-parts'
import { Kbd, keyLabel, ShortcutList } from '@/components/Shortcuts'
import { tray } from '@/components/tray/tray-store'
import { Btn, ChoiceList, PillSlider, Row as NavRow, Segment, ToggleRow as SwitchRow } from '@/components/tray/ui'
import { useDevices } from '@/hooks/use-devices'
import { useMicPreview } from '@/hooks/use-mic-preview'
import { usePtt } from '@/hooks/use-ptt'
import { usePttBridge } from '@/hooks/use-ptt-bridge'
import { canChooseOutput, GATE_LOOKAHEAD_MS, gateLookaheadMs, SUPPRESSION_LATENCY_MS } from '@/lib/audio'
import { beginRebind, cancelRebind, setInPageKey } from '@/lib/ptt'
import { getEngine, levelStore, sessionStore } from '@/lib/session'
import { playCue } from '@/lib/sounds'
import { MIC_GAIN_MAX_DB, updateSettings, useSetting, type Suppression, type TransmitMode } from '@/lib/settings'
import { useFeature } from '@/lib/features-settings'
import { canRecord } from '@/lib/clip-actions'
import { navigate } from '@/lib/router'
import { useStore } from '@/lib/store'
import { cn } from '@/lib/utils'
import { isOverlaySupported, toggleOverlay, useOverlayOpen } from '@/overlay/controller'
import { overlayPrefs, setOverlayShowAll } from '@/overlay/prefs'

/** Level of the live pipeline in a room, or a throwaway preview outside one. */
function useLiveLevel(): number {
  const phase = useStore(sessionStore, (s) => s.phase)
  const roomLevel = useStore(levelStore, (s) => s.level)
  const micId = useSetting('micId')
  const { level } = useMicPreview(micId, phase === 'lobby', () => undefined)
  return phase === 'room' ? roomLevel : level
}

// ---------------------------------------------------------------- the sound page

const MODE_OPTIONS: Array<{ value: TransmitMode; label: string }> = [
  { value: 'voice', label: 'Voice' },
  { value: 'ptt', label: 'Push to talk' },
  { value: 'open', label: 'Open mic' },
]

const MODE_TEXT: Record<TransmitMode, string> = {
  voice: 'Your mic opens when you speak. In a loud club, others can open it too.',
  ptt: 'Your mic is shut until you hold your key. Best when people around you are loud.',
  open: 'Your mic is always sending. Use headphones in a quiet room.',
}

const NOISE_NAME: Record<Suppression, string> = { off: 'Off', browser: 'Browser', rnnoise: 'AI', gtcrn: 'Max' }
const DEFAULT_DEVICE = 'default'

function deviceName(devices: MediaDeviceInfo[], id: string, fallback: string) {
  if (!id || id === DEFAULT_DEVICE) return 'System default'
  return devices.find((d) => d.deviceId === id)?.label || fallback
}

/** Everything about how you sound, in one place: the places first, because they fix most things in one tap. */
export function SoundSection() {
  const mode = useSetting('transmitMode')
  const micId = useSetting('micId')
  const outputId = useSetting('outputId')
  const { inputs, outputs } = useDevices()
  const ptt = usePtt()
  return (
    <div className="sound">
      <Places />
      <div className="stack">
        <NavRow icon="wave" label="Check my mic" value="10 seconds" onClick={() => tray.go('doctor')} />
        <NavRow icon="mic" label="Microphone" value={deviceName(inputs, micId, 'Microphone')} onClick={() => tray.go('settings.mic')} />
        {canChooseOutput() && <NavRow icon="headphones" label="Headphones" value={deviceName(outputs, outputId, 'Speaker')} onClick={() => tray.go('settings.out')} />}
      </div>
      <div className="grp">
        <h3 className="lbl">Talk with</h3>
        <Segment label="Talk with" value={mode} options={MODE_OPTIONS} onChange={(value) => updateSettings({ transmitMode: value })} />
        <p className="note" style={{ margin: '0 4px' }}>{MODE_TEXT[mode]}</p>
        {mode === 'ptt' && <NavRow icon="keyboard" label="Push to talk key" value={ptt.status === 'connected' && ptt.key ? ptt.key : keyLabel(ptt.inPageKey)} onClick={() => tray.go('settings.ptt')} />}
      </div>
      <NavRow icon="sliders" label="Fine-tune" onClick={() => tray.go('settings.tune')} />
    </div>
  )
}

/** Fine-tune: one row per idea, each its own short page. */
export function TuneSection() {
  const mode = useSetting('transmitMode')
  const suppression = useSetting('suppression')
  const threshold = useSetting('threshold')
  const auto = useSetting('micAuto')
  const gain = useSetting('micGainDb')
  return (
    <div className="stack">
      <NavRow icon="wave" label="Noise filter" value={NOISE_NAME[suppression]} onClick={() => tray.go('settings.noise')} />
      {mode === 'voice' && <NavRow icon="mic" label="How loud you must be" value={`${Math.round(threshold)} dB`.replace('-', '\u2212')} onClick={() => tray.go('settings.gate')} />}
      <NavRow icon="volume" label="Mic volume" value={auto ? 'Auto' : `+${gain.toFixed(1)} dB`} onClick={() => tray.go('settings.level')} />
      <NavRow icon="monitor" label="Delay" onClick={() => tray.go('settings.delay')} />
    </div>
  )
}

/** How loud you must be before the mic opens. */
export function GateSection() {
  const mode = useSetting('transmitMode')
  const threshold = useSetting('threshold')
  const level = useLiveLevel()
  if (mode !== 'voice') {
    return (
      <div className="onepage">
        <p className="note">This is only used when you talk with Voice. You are on {mode === 'ptt' ? 'Push to talk' : 'Open mic'}.</p>
        <Btn tone="quiet" label="Talk with Voice" onClick={() => updateSettings({ transmitMode: 'voice' })} />
      </div>
    )
  }
  return (
    <div className="onepage">
      <div className="tilebox">
        <div className="pad" style={{ display: 'grid', gap: 14 }}>
          <LevelMeter level={level} threshold={threshold} />
          <PillSlider label="Gate" value={threshold} min={-80} max={-10} step={1} format={(v) => `${v} dB`.replace('-', '\u2212')} onChange={(next) => updateSettings({ threshold: next })} />
        </div>
      </div>
      <p className="note">Talk, then put the mark above the room noise and below your voice. Further left opens the mic for quieter sounds.</p>
    </div>
  )
}

/** Mic volume: Auto, or a boost you set. */
export function LevelSection() {
  const auto = useSetting('micAuto')
  const gain = useSetting('micGainDb')
  const text = `${gain >= 0.05 ? '+' : ''}${gain.toFixed(1)} dB`
  return (
    <div className="onepage">
      <SwitchRow icon="volume" label="Auto" hint="Keeps your voice at a good level for everyone" on={auto} onChange={(checked) => updateSettings({ micAuto: checked })} />
      <PillSlider label="Boost" value={gain} min={0} max={MIC_GAIN_MAX_DB} step={0.5} disabled={auto} format={() => (auto ? `${text} auto` : text)} onChange={(next) => updateSettings({ micGainDb: next })} />
      <p className="note">Applies after the gate, so the gate stays as it is. Loud peaks are rounded off softly.</p>
    </div>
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
  off: 'Nothing is removed. Fastest, but keys and fans get through.',
  browser: 'Your browser\u2019s own filter. Light, and adds no delay.',
  rnnoise: 'Removes keys, fans and hiss. A good start.',
  gtcrn: 'Also hides voices behind you. Made for loud clubs.',
}

export function NoiseSection() {
  const suppression = useSetting('suppression')
  const highpass = useSetting('highpass')
  const echoCancellation = useSetting('echoCancellation')
  const ms = SUPPRESSION_LATENCY_MS[suppression]
  return (
    <div className="onepage">
      <Segment label="Noise filter" value={suppression} options={NOISE_OPTIONS} onChange={(value) => updateSettings({ suppression: value })} />
      <p className="note">
        {NOISE_TEXT[suppression]}{' '}
        <b style={{ fontWeight: 500, color: 'var(--text)', whiteSpace: 'nowrap' }} className="num">
          {ms > 0 ? `Adds ${Math.round(ms)} ms.` : 'Adds no delay.'}
        </b>
      </p>
      <div className="stack">
        <SwitchRow label="Voice focus" hint="Cuts rumble and hiss. Best on a headset" on={highpass} onChange={(checked) => updateSettings({ highpass: checked })} />
        <SwitchRow label="Stop echo" hint="Keeps speakers from looping back. Off is cleaner on headphones" on={echoCancellation} onChange={(checked) => updateSettings({ echoCancellation: checked })} />
      </div>
    </div>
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

/** What delays your voice before it leaves you, worked out from your settings. */
export function DelaySection() {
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
    <div className="onepage">
      <div className="tilebox">
        <LatencyLine label="Noise filter" value={suppression === 'browser' ? 'in the browser' : fmt(noiseMs)} />
        <LatencyLine label="Gate" value={fmt(gateMs)} />
        <LatencyLine label="Speakers" value={output === null ? '\u2026' : `~${fmt(output)}`} />
        <LatencyLine label="Total" value={output === null ? '\u2026' : `~${fmt(total)}`} strong />
      </div>
      <div className="stack">
        <SwitchRow label={`Instant gate, ${GATE_LOOKAHEAD_MS} ms faster`} hint="Opens the mic at once. The first sound of a word can be clipped" on={instantGate} onChange={(checked) => updateSettings({ instantGate: checked })} />
        <SwitchRow label="Smallest audio buffer" hint="About 15 ms faster. Applies the next time you join" on={lowLatency} onChange={(checked) => updateSettings({ lowLatencyOutput: checked })} />
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- devices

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
    <div className="onepage">
      <div className="lvl">
        <Icon name="mic" />
        <LevelMeter level={level} />
        <span className="db num">{`${Math.round(Math.max(-80, level))} dB`.replace('-', '\u2212')}</span>
      </div>
      <ChoiceList label="Microphone" choices={choices} value={known ? micId : DEFAULT_DEVICE} onChange={(id) => updateSettings({ micId: id === DEFAULT_DEVICE ? '' : id })} />
    </div>
  )
}

export function OutputSection() {
  const { outputs } = useDevices()
  const outputId = useSetting('outputId')
  const choices = deviceChoices(outputs, 'Speaker')
  const known = choices.some((c) => c.id === outputId)
  if (!canChooseOutput()) return <p className="note">Your browser plays through the system default. Change it in your system sound settings.</p>
  return <ChoiceList label="Headphones" choices={choices} value={known ? outputId : DEFAULT_DEVICE} onChange={(id) => updateSettings({ outputId: id === DEFAULT_DEVICE ? '' : id })} />
}

// ---------------------------------------------------------------- alerts

export function AlertsSection() {
  const cues = useSetting('cues')
  const volume = useSetting('cueVolume')
  const soundVolume = useSetting('soundVolume')
  const assistant = useFeature('assistant')
  return (
    <div className="onepage">
      <SwitchRow icon="bell" label="Sound cues" hint="Soft tones when people join, leave or mute" on={cues} onChange={(checked) => updateSettings({ cues: checked })} />
      <div className="grp">
        <PillSlider label="Cue volume" value={Math.round(volume * 100)} min={0} max={100} step={5} disabled={!cues} onChange={(next) => updateSettings({ cueVolume: next / 100 })} onCommit={(next) => playCue('join', next / 100)} />
        <PillSlider label="Soundboard volume" value={Math.round(soundVolume * 100)} min={0} max={100} step={5} onChange={(next) => updateSettings({ soundVolume: next / 100 })} />
      </div>
      <div style={{ display: 'flex', gap: 8 }}>
        {(['join', 'leave', 'mute'] as const).map((kind) => (
          <Btn key={kind} small tone="quiet" label={kind[0].toUpperCase() + kind.slice(1)} aria-label={`Play the ${kind} cue`} disabled={!cues} onClick={() => playCue(kind, volume)} style={{ flex: 1 }} />
        ))}
      </div>
      <NavRow icon="talk" label="Voice assistant" value={assistant ? 'On' : 'Off'} onClick={() => tray.go('settings.assistant')} />
    </div>
  )
}

// ---------------------------------------------------------------- more

export function MoreSection() {
  const positions = useFeature('positions')
  const haptics = useSetting('haptics')
  return (
    <div className="stack">
      <NavRow icon="keyboard" label="Shortcuts" onClick={() => tray.go('settings.keys')} />
      {isOverlaySupported() && <NavRow icon="monitor" label="Overlay" onClick={() => tray.go('settings.overlay')} />}
      <NavRow icon="users" label="Voice positions" value={positions ? 'On' : 'Off'} onClick={() => tray.go('settings.positions')} />
      {canRecord() && <NavRow icon="film" label="Game" value="CS2" onClick={() => tray.go('settings.game')} />}
      <NavRow icon="record" label="Moments" onClick={() => tray.go('settings.moments')} />
      <NavRow icon="flask" label="Voice lab" onClick={() => tray.go('settings.lab')} />
      <SwitchRow icon="phone" label="Vibration" hint="A short tap on your phone for presses and messages" on={haptics} onChange={(checked) => updateSettings({ haptics: checked })} />
      <NavRow
        icon="download"
        label="Desktop app"
        onClick={() => {
          tray.close()
          navigate('/download')
        }}
      />
    </div>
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
    <Panel description="A browser cannot see keys while your game is in front. A small helper on your PC can.">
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
