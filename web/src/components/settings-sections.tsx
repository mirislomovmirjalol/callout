import { Download } from 'lucide-react'
import { useEffect, useState } from 'react'
import { ClubCheck } from '@/components/ClubCheck'
import { DeviceSelect } from '@/components/DeviceSelect'
import { LevelMeter } from '@/components/LevelMeter'
import { Segmented } from '@/components/Segmented'
import { Group, Note, Panel, Row, ToggleRow } from '@/components/settings-parts'
import { Kbd, keyLabel, ShortcutList } from '@/components/Shortcuts'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Slider } from '@/components/ui/slider'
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
import { overlayPrefs, setOverlayShowAll } from '@/overlay/prefs'

export type SectionId = 'voice' | 'noise' | 'devices' | 'mictest' | 'sounds' | 'ptt' | 'appearance' | 'shortcuts'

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

export function VoiceSection({ goto }: { goto: (section: SectionId) => void }) {
  const mode = useSetting('transmitMode')
  const threshold = useSetting('threshold')
  const level = useLiveLevel()
  const [checking, setChecking] = useState(false)
  const ptt = usePtt()

  if (checking) {
    return (
      <Panel title="Club check" description="Listens to the room, then to you, and places the gate between them.">
        <ClubCheck onFinish={() => setChecking(false)} onSkip={() => setChecking(false)} />
      </Panel>
    )
  }

  return (
    <Panel title="Voice" description="How your mic decides when to transmit.">
      <div className="grid gap-2.5">
        <Segmented
          label="Transmit mode"
          value={mode}
          options={MODE_OPTIONS}
          onChange={(value) => updateSettings({ transmitMode: value })}
        />
        <Note>{MODE_TEXT[mode]}</Note>
      </div>

      {mode === 'voice' && (
        <Group title="Sensitivity">
          <div className="grid gap-3 px-4 py-3.5">
            <div className="flex items-baseline justify-between">
              <label htmlFor="sensitivity" className="text-[15px] font-medium">
                Gate
              </label>
              <span className="text-xs text-muted-foreground tabular-nums">{`${threshold} dB`.replace('-', '−')}</span>
            </div>
            <LevelMeter level={level} threshold={threshold} className="my-1" />
            <Slider
              id="sensitivity"
              aria-label="Voice gate threshold"
              min={-80}
              max={-10}
              step={1}
              value={[threshold]}
              onValueChange={([next]) => updateSettings({ threshold: next })}
            />
            <p className="text-[13px] leading-snug text-muted-foreground">
              Put the tick above the background and well below your voice. Further left is more sensitive.
            </p>
          </div>
        </Group>
      )}

      {mode === 'ptt' && (
        <Group>
          <Row
            title="Push-to-talk key"
            description={
              ptt.status === 'connected' && ptt.key
                ? `Helper key: ${ptt.key}. In this tab: ${keyLabel(ptt.inPageKey)}.`
                : `In this tab: ${keyLabel(ptt.inPageKey)}. Run the helper to use it inside the game.`
            }
          >
            <Button variant="outline" size="sm" onClick={() => goto('ptt')}>
              Set up
            </Button>
          </Row>
        </Group>
      )}

      <MicVolumeGroup />

      <Group title="Club check">
        <Row title="Measure this room" description="Sets the gate for where you are sitting, or recommends push-to-talk.">
          <Button variant="outline" size="sm" onClick={() => setChecking(true)}>
            {mode === 'voice' ? 'Recalibrate' : 'Run check'}
          </Button>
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
      <div className={cn('grid gap-3 px-4 py-3.5 transition-opacity duration-150', auto && 'opacity-60')}>
        <div className="flex items-baseline justify-between">
          <label htmlFor="mic-gain" className="text-[15px] font-medium">
            Boost
          </label>
          <span className="text-xs text-muted-foreground tabular-nums">{auto ? `${text} (auto)` : text}</span>
        </div>
        <Slider
          id="mic-gain"
          aria-label="Mic volume"
          min={0}
          max={MIC_GAIN_MAX_DB}
          step={0.5}
          disabled={auto}
          value={[gain]}
          onValueChange={([next]) => updateSettings({ micGainDb: next })}
        />
        <p className="text-[13px] leading-snug text-muted-foreground">
          Applied after the gate, so the gate and Club check stay as they are. Loud peaks are rounded off softly.
        </p>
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
    <Panel title="Noise" description="Cleans up your mic before it leaves your device.">
      <div className="grid gap-2.5">
        <Segmented
          label="Noise suppression"
          value={suppression}
          options={NOISE_OPTIONS}
          onChange={(value) => updateSettings({ suppression: value })}
        />
        <Note>
          {NOISE_TEXT[suppression]}{' '}
          <span className="font-medium whitespace-nowrap text-foreground tabular-nums">
            {SUPPRESSION_LATENCY_MS[suppression] > 0
              ? `+${Math.round(SUPPRESSION_LATENCY_MS[suppression])} ms delay.`
              : 'No added delay.'}
          </span>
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
    <div className="flex items-baseline justify-between gap-4 px-4 py-2.5">
      <span className={cn('text-[15px]', strong ? 'font-semibold' : 'font-medium')}>{label}</span>
      <span className={cn('text-[15px] tabular-nums', strong ? 'font-semibold' : 'text-muted-foreground')}>{value}</span>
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
        title={`Instant gate (−${GATE_LOOKAHEAD_MS} ms)`}
        description="Turns the gate’s look-ahead off. A little faster, but the first few milliseconds of a word can be clipped."
        checked={instantGate}
        onChange={(checked) => updateSettings({ instantGate: checked })}
      />
      <ToggleRow
        id="low-latency-output"
        title="Lowest output latency"
        description="Asks the browser for its smallest audio buffer. Can crackle on slow PCs. Applies the next time you join."
        checked={lowLatency}
        onChange={(checked) => updateSettings({ lowLatencyOutput: checked })}
      />
    </Group>
  )
}

// ---------------------------------------------------------------- devices

export function DevicesSection() {
  const { inputs, outputs } = useDevices()
  const micId = useSetting('micId')
  const outputId = useSetting('outputId')
  return (
    <Panel title="Devices">
      <Group>
        <DeviceSelect
          id="settings-mic"
          label="Microphone"
          noun="Microphone"
          value={micId}
          devices={inputs}
          className="grid gap-2 px-4 py-3"
          onChange={(deviceId) => updateSettings({ micId: deviceId })}
        />
        {canChooseOutput() && (
          <DeviceSelect
            id="settings-output"
            label="Output"
            noun="Speaker"
            value={outputId}
            devices={outputs}
            className="grid gap-2 px-4 py-3"
            onChange={(deviceId) => updateSettings({ outputId: deviceId })}
          />
        )}
      </Group>
    </Panel>
  )
}

// ---------------------------------------------------------------- sounds

export function SoundsSection() {
  const cues = useSetting('cues')
  const volume = useSetting('cueVolume')
  const soundVolume = useSetting('soundVolume')
  return (
    <Panel title="Sounds" description="Short cues when people join, leave, move or change state.">
      <Group>
        <ToggleRow
          id="cues"
          title="Sound cues"
          description="Soft tones for join, leave, move, mute, deafen and push-to-talk."
          checked={cues}
          onChange={(checked) => updateSettings({ cues: checked })}
        />
        <div className={cn('grid gap-3 px-4 py-3.5 transition-opacity duration-150', !cues && 'opacity-50')}>
          <div className="flex items-baseline justify-between">
            <label htmlFor="cue-volume" className="text-[15px] font-medium">
              Volume
            </label>
            <span className="text-xs text-muted-foreground tabular-nums">{Math.round(volume * 100)}%</span>
          </div>
          <Slider
            id="cue-volume"
            aria-label="Cue volume"
            min={0}
            max={100}
            step={5}
            value={[Math.round(volume * 100)]}
            disabled={!cues}
            onValueChange={([next]) => updateSettings({ cueVolume: next / 100 })}
            onValueCommit={([next]) => playCue('join', next / 100)}
          />
        </div>
        <div className="grid gap-3 px-4 py-3.5">
          <div className="flex items-baseline justify-between">
            <label htmlFor="soundboard-volume" className="text-[15px] font-medium">
              Soundboard volume
            </label>
            <span className="text-xs text-muted-foreground tabular-nums">{Math.round(soundVolume * 100)}%</span>
          </div>
          <Slider
            id="soundboard-volume"
            aria-label="Soundboard volume"
            min={0}
            max={100}
            step={5}
            value={[Math.round(soundVolume * 100)]}
            onValueChange={([next]) => updateSettings({ soundVolume: next / 100 })}
          />
        </div>
        <div className="flex items-center justify-between gap-3 px-4 py-3">
          <span className="text-[13px] text-muted-foreground">Preview</span>
          <div className="flex gap-1">
            {(['join', 'leave', 'mute'] as const).map((kind) => (
              <Button key={kind} variant="outline" size="sm" disabled={!cues} onClick={() => playCue(kind, volume)}>
                {kind[0].toUpperCase() + kind.slice(1)}
              </Button>
            ))}
          </div>
        </div>
      </Group>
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
    <Panel
      title="Push-to-talk"
      description="Browsers cannot see keys while the game has focus. A tiny helper on your PC can."
    >
      <Group title="Helper">
        <div className="flex items-start gap-3 px-4 py-3.5">
          <span
            aria-hidden="true"
            className={cn('mt-[7px] size-2 shrink-0 rounded-full', connected ? 'bg-ok' : searching ? 'bg-warn' : 'bg-muted-foreground/50')}
          />
          <div className="grid gap-0.5" role="status">
            <p className="text-[15px] font-medium">
              {connected ? 'Helper connected' : searching ? 'Looking for the helper…' : 'Helper not found'}
            </p>
            <p className="text-[13px] leading-snug text-muted-foreground">
              {connected
                ? `Key: ${ptt.key ?? 'not set yet'}${ptt.helperVersion ? ` · version ${ptt.helperVersion}` : ''}`
                : ptt.status === 'unavailable' && ptt.error
                  ? ptt.error
                  : 'Run it on the PC where you play, then keep its window open.'}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 px-4 py-3">
          <Button asChild variant={connected ? 'outline' : 'default'} size="sm">
            <a href="/download/callout-ptt.exe" download>
              <Download /> Download for Windows
            </a>
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={!connected}
            onClick={() => (ptt.rebinding ? cancelRebind() : beginRebind())}
          >
            {ptt.rebinding ? 'Press a key or mouse button… (cancel)' : 'Rebind key'}
          </Button>
        </div>
        <p className="px-4 pt-3 pb-3.5 text-[13px] leading-snug text-muted-foreground">
          A single portable .exe: no installer, no admin rights. It only watches your push-to-talk key and never blocks
          input, so your game binds keep working. Some club PCs block running downloaded programs. If yours does, use the voice gate.
        </p>
      </Group>

      <Group title="In this tab">
        <Row title="Hold-to-talk key" description="Works while this tab is in front. Handy for testing.">
          <Button
            variant="outline"
            size="sm"
            aria-live="polite"
            onClick={() => setCapturing((v) => !v)}
            className="min-w-[5.5rem] tabular-nums"
          >
            {capturing ? 'Press a key…' : <Kbd>{keyLabel(ptt.inPageKey)}</Kbd>}
          </Button>
        </Row>
        <Row title="Helper port" description="Only change this if you started the helper on another port.">
          <Input
            inputMode="numeric"
            aria-label="Helper port"
            value={portText}
            onChange={(e) => setPortText(e.target.value.replace(/\D/g, '').slice(0, 5))}
            onBlur={() => {
              const next = Number(portText)
              if (next > 0 && next < 65536) updateSettings({ pttHelperPort: next })
              else setPortText(String(port))
            }}
            className="h-9 w-24 text-center text-sm tabular-nums"
          />
        </Row>
      </Group>
    </Panel>
  )
}

// ---------------------------------------------------------------- appearance

const THEMES: Array<{ value: ThemeChoice; label: string }> = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
]

export function AppearanceSection() {
  const theme = useSetting('theme')
  const showAll = useStore(overlayPrefs, (s) => s.showAll)
  return (
    <Panel title="Appearance">
      <Segmented label="Theme" value={theme} options={THEMES} onChange={(value) => updateSettings({ theme: value })} />
      <Group title="Overlay">
        <ToggleRow
          id="overlay-all"
          title="Show everyone"
          description="The overlay lists only the people who are talking. Turn this on to list the whole channel."
          checked={showAll}
          onChange={setOverlayShowAll}
        />
      </Group>
    </Panel>
  )
}

export function ShortcutsSection() {
  return (
    <Panel title="Shortcuts" description="Single keys, active while this tab is in front.">
      <ShortcutList />
    </Panel>
  )
}
