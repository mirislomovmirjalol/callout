import { useEffect, useState, type CSSProperties } from 'react'
import '@/ui/screens/settings.css'
import { Icon } from '@/components/Icon'
import { LevelMeter } from '@/components/LevelMeter'
import { Places } from '@/components/Places'
import { Group, Label, meterTone, Panel, Row, ToggleRow } from '@/components/settings-parts'
import { Kbd, keyLabel, ShortcutList } from '@/components/Shortcuts'
import { tray } from '@/components/tray/tray-store'
import { Btn, ChoiceList, Info, PillSlider, Row as NavRow, Segment, ToggleRow as SwitchRow } from '@/components/tray/ui'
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
import { t } from '@/lib/i18n'
import { navigate } from '@/lib/router'
import { useStore } from '@/lib/store'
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

const MODE_OPTIONS = (): Array<{ value: TransmitMode; label: string }> => [
  { value: 'voice', label: t('Voice') },
  { value: 'ptt', label: t('Push to talk') },
  { value: 'open', label: t('Open mic') },
]

const MODE_TEXT: Record<TransmitMode, string> = {
  voice: 'Your mic opens when you speak. In a loud club, others can open it too.',
  ptt: 'Your mic is shut until you hold your key. Best when people around you are loud.',
  open: 'Your mic is always sending. Use headphones in a quiet room.',
}

const NOISE_NAME: Record<Suppression, string> = { off: 'Off', browser: 'Browser', rnnoise: 'AI', gtcrn: 'Max' }
const DEFAULT_DEVICE = 'default'

function deviceName(devices: MediaDeviceInfo[], id: string, fallback: string) {
  if (!id || id === DEFAULT_DEVICE) return t('System default')
  return devices.find((d) => d.deviceId === id)?.label || t(fallback)
}

const dB = (v: number) => `${Math.round(v)} dB`.replace('-', '\u2212')

/** The meter with the gate on it: my voice live, and the mark that decides when the mic opens. */
function GateMeter() {
  const mode = useSetting('transmitMode')
  const setting = useSetting('threshold')
  const level = useLiveLevel()
  const inRoom = useStore(sessionStore, (s) => s.phase === 'room')
  const liveGate = useStore(levelStore, (s) => s.gate)
  const liveOpen = useStore(levelStore, (s) => s.open)
  const voice = mode === 'voice'
  // In a room the gate itself says where it is (Only my voice moves it above the slider) and whether it is open.
  const threshold = inRoom ? liveGate : setting
  const sending = inRoom ? liveOpen : level > threshold
  const follows = voice && inRoom && liveGate > setting + 0.5
  return (
    <div className="st-card" data-tone={meterTone(level)} data-gate={voice || undefined}>
      <div className="st-cap">
        {voice ? <Label title="Gate" info="Talk, then put the mark above the room noise and below your voice. Further left opens the mic for quieter sounds." /> : <h3 className="ui-label">{t('Mic level')}</h3>}
        {voice && (
          <span className="st-state" data-open={sending || undefined}>
            {sending ? t('Sending') : t('Closed')}
          </span>
        )}
      </div>
      <LevelMeter level={level} threshold={voice ? threshold : undefined} />
      {follows && <p className="st-follow">{t('Follows your voice')}</p>}
      {voice && <PillSlider label={t('Gate')} value={setting} min={-80} max={-10} step={1} format={dB} onChange={(next) => updateSettings({ threshold: next })} />}
    </div>
  )
}

function NoiseInfo() {
  return (
    <>
      {NOISE_OPTIONS.map(({ value }) => {
        const ms = SUPPRESSION_LATENCY_MS[value]
        return (
          <p key={value}>
            <b>{t(NOISE_NAME[value])}</b> {t(NOISE_TEXT[value])} {ms > 0 ? t('Adds {n} ms.', { n: Math.round(ms) }) : t('Adds no delay.')}
          </p>
        )
      })}
    </>
  )
}

/** Everything about how you sound, on one page: who opens your mic, the filter, the place, how you talk. */
/** The mic check is fetched with the Sound page, so a tap on "Check my mic" starts it at once (iPhone wants sound to start inside the tap). */
let doctor: typeof import('@/lib/mic-doctor') | null = null
function useDoctorReady() {
  useEffect(() => {
    void import('@/lib/mic-doctor').then((m) => (doctor = m)).catch(() => undefined)
  }, [])
}

function checkMyMic() {
  doctor?.startDoctor()
  tray.go('doctor')
}

export function SoundSection() {
  useDoctorReady()
  const mode = useSetting('transmitMode')
  const suppression = useSetting('suppression')
  const micId = useSetting('micId')
  const outputId = useSetting('outputId')
  const { inputs, outputs } = useDevices()
  const ptt = usePtt()
  return (
    <div className="st-page">
      <GateMeter />
      <section className="st-sec">
        <Label title="Noise filter" info={<NoiseInfo />} />
        <Segment label={t('Noise filter')} value={suppression} options={NOISE_OPTIONS.map((o) => ({ value: o.value, label: t(o.label) }))} onChange={(value) => updateSettings({ suppression: value })} />
      </section>
      <Places />
      <section className="st-sec">
        <Label
          title="Talk with"
          info={
            <>
              {MODE_OPTIONS().map((o) => (
                <p key={o.value}>
                  <b>{o.label}</b> {t(MODE_TEXT[o.value])}
                </p>
              ))}
            </>
          }
        />
        <Segment label={t('Talk with')} value={mode} options={MODE_OPTIONS()} onChange={(value) => updateSettings({ transmitMode: value })} />
        {mode === 'ptt' && <NavRow icon="keyboard" tint="var(--graphite)" label={t('Push to talk key')} value={ptt.status === 'connected' && ptt.key ? ptt.key : keyLabel(ptt.inPageKey)} onClick={() => tray.go('settings.ptt')} />}
      </section>
      <div className="ui-stack">
        <NavRow icon="mic" tint="var(--blue)" label={t('Microphone')} value={deviceName(inputs, micId, 'Microphone')} onClick={() => tray.go('settings.mic')} />
        {canChooseOutput() && <NavRow icon="headphones" tint="var(--teal)" label={t('Headphones')} value={deviceName(outputs, outputId, 'Speaker')} onClick={() => tray.go('settings.out')} />}
        <NavRow icon="wave" tint="var(--violet)" label={t('Check my mic')} onClick={checkMyMic} />
        <NavRow icon="sliders" tint="var(--graphite)" label={t('More sound settings')} onClick={() => tray.go('settings.tune')} />
      </div>
    </div>
  )
}

/** More sound settings: what is left after the Sound page. */
export function TuneSection() {
  const highpass = useSetting('highpass')
  const echoCancellation = useSetting('echoCancellation')
  const auto = useSetting('micAuto')
  const gain = useSetting('micGainDb')
  const onlyMe = useSetting('onlyMe')
  return (
    <div className="ui-stack">
      <SwitchRow icon="user" tint="var(--indigo)" label={t('Only my voice')} hint={t("Voices quieter than yours don't open your mic")} on={onlyMe} onChange={(checked) => updateSettings({ onlyMe: checked })} />
      <NavRow icon="volume" tint="var(--blue)" label={t('Mic volume')} value={auto ? t('Auto') : `+${gain.toFixed(1)} dB`} onClick={() => tray.go('settings.level')} />
      <SwitchRow icon="wave" tint="var(--violet)" label={t('Voice focus')} hint={t('Cuts rumble and hiss. Best on a headset')} on={highpass} onChange={(checked) => updateSettings({ highpass: checked })} />
      <SwitchRow icon="headphones" tint="var(--teal)" label={t('Stop echo')} hint={t('Keeps speakers from looping back. Off is cleaner on headphones')} on={echoCancellation} onChange={(checked) => updateSettings({ echoCancellation: checked })} />
      <NavRow icon="monitor" tint="var(--orange)" label={t('Delay')} onClick={() => tray.go('settings.delay')} />
    </div>
  )
}

/** How loud you must be before the mic opens (the old page; the Sound page has the same control on its meter). */
export function GateSection() {
  const mode = useSetting('transmitMode')
  const threshold = useSetting('threshold')
  const level = useLiveLevel()
  if (mode !== 'voice') {
    return (
      <div className="st-page">
        <p className="st-note">{t('The gate works with Voice.')}</p>
        <Btn tone="quiet" label={t('Talk with Voice')} onClick={() => updateSettings({ transmitMode: 'voice' })} />
      </div>
    )
  }
  return (
    <div className="st-page">
      <div className="st-card" data-tone={meterTone(level)}>
        <div className="st-cap">
          <Label title="Gate" info="Talk, then put the mark above the room noise and below your voice. Further left opens the mic for quieter sounds." />
        </div>
        <LevelMeter level={level} threshold={threshold} />
        <PillSlider label={t('Gate')} value={threshold} min={-80} max={-10} step={1} format={dB} onChange={(next) => updateSettings({ threshold: next })} />
      </div>
    </div>
  )
}

/** Mic volume: Auto, or a boost you set. */
export function LevelSection() {
  const auto = useSetting('micAuto')
  const gain = useSetting('micGainDb')
  const text = `${gain >= 0.05 ? '+' : ''}${gain.toFixed(1)} dB`
  return (
    <div className="st-page">
      <SwitchRow icon="volume" tint="var(--blue)" label={t('Auto')} hint={t('Keeps your voice at a good level for everyone')} on={auto} onChange={(checked) => updateSettings({ micAuto: checked })} />
      <section className="st-sec">
        <Label title="Boost" info="Applies after the gate, so the gate stays as it is. Loud peaks are rounded off softly." />
        <PillSlider label={t('Boost')} value={gain} min={0} max={MIC_GAIN_MAX_DB} step={0.5} disabled={auto} format={() => (auto ? `${text} ${t('auto')}` : text)} onChange={(next) => updateSettings({ micGainDb: next })} />
      </section>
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
  return (
    <div className="st-page">
      <section className="st-sec">
        <Label title="Noise filter" info={<NoiseInfo />} />
        <Segment label={t('Noise filter')} value={suppression} options={NOISE_OPTIONS.map((o) => ({ value: o.value, label: t(o.label) }))} onChange={(value) => updateSettings({ suppression: value })} />
      </section>
      <div className="ui-stack">
        <SwitchRow icon="wave" tint="var(--violet)" label={t('Voice focus')} hint={t('Cuts rumble and hiss. Best on a headset')} on={highpass} onChange={(checked) => updateSettings({ highpass: checked })} />
        <SwitchRow icon="headphones" tint="var(--teal)" label={t('Stop echo')} hint={t('Keeps speakers from looping back. Off is cleaner on headphones')} on={echoCancellation} onChange={(checked) => updateSettings({ echoCancellation: checked })} />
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
    <div className="st-kv" data-strong={strong || undefined}>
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
  const fmt = (n: number) => `${Math.round(n)} ${t('ms')}`

  return (
    <div className="st-page">
      <div className="st-box">
        <LatencyLine label={t('Noise filter')} value={suppression === 'browser' ? t('in the browser') : fmt(noiseMs)} />
        <LatencyLine label={t('Gate')} value={fmt(gateMs)} />
        <LatencyLine label={t('Speakers')} value={output === null ? '\u2026' : `~${fmt(output)}`} />
        <LatencyLine label={t('Total')} value={output === null ? '\u2026' : `~${fmt(total)}`} strong />
      </div>
      <div className="ui-stack">
        <SwitchRow icon="wave" tint="var(--orange)" label={t('Instant gate, {n} ms faster', { n: GATE_LOOKAHEAD_MS })} hint={t('Opens the mic at once. The first sound of a word can be clipped')} on={instantGate} onChange={(checked) => updateSettings({ instantGate: checked })} />
        <SwitchRow icon="monitor" tint="var(--orange)" label={t('Smallest audio buffer')} hint={t('About 15 ms faster. Applies the next time you join')} on={lowLatency} onChange={(checked) => updateSettings({ lowLatencyOutput: checked })} />
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- devices

function deviceChoices(devices: MediaDeviceInfo[], noun: string) {
  return [
    { id: DEFAULT_DEVICE, label: t('System default') },
    ...devices
      .filter((d) => d.deviceId && d.deviceId !== DEFAULT_DEVICE)
      .map((d, i) => ({ id: d.deviceId, label: d.label || `${t(noun)} ${i + 1}` })),
  ]
}

export function MicSection() {
  const { inputs } = useDevices()
  const micId = useSetting('micId')
  const level = useLiveLevel()
  const choices = deviceChoices(inputs, 'Microphone')
  const known = choices.some((c) => c.id === micId)
  return (
    <div className="st-page">
      <div className="st-meter" data-tone={meterTone(level)}>
        <Icon name="mic" />
        <LevelMeter level={level} />
        <span className="db ui-num">{dB(Math.max(-80, level))}</span>
      </div>
      <ChoiceList label={t('Microphone')} choices={choices} value={known ? micId : DEFAULT_DEVICE} onChange={(id) => updateSettings({ micId: id === DEFAULT_DEVICE ? '' : id })} />
    </div>
  )
}

export function OutputSection() {
  const { outputs } = useDevices()
  const outputId = useSetting('outputId')
  const choices = deviceChoices(outputs, 'Speaker')
  const known = choices.some((c) => c.id === outputId)
  if (!canChooseOutput())
    return (
      <div className="st-line">
        <p className="st-note">{t('Plays through the system default.')}</p>
        <Info text={t('Your browser plays through the system default. Change it in your system sound settings.')} about={t('Headphones')} />
      </div>
    )
  return <ChoiceList label={t('Headphones')} choices={choices} value={known ? outputId : DEFAULT_DEVICE} onChange={(id) => updateSettings({ outputId: id === DEFAULT_DEVICE ? '' : id })} />
}

// ---------------------------------------------------------------- alerts

export function AlertsSection() {
  const cues = useSetting('cues')
  const volume = useSetting('cueVolume')
  const soundVolume = useSetting('soundVolume')
  const assistant = useFeature('assistant')
  return (
    <div className="st-page">
      <SwitchRow icon="bell" tint="var(--red)" label={t('Sound cues')} hint={t('Soft tones when people join, leave or mute')} on={cues} onChange={(checked) => updateSettings({ cues: checked })} />
      <div className="ui-stack">
        <PillSlider label={t('Cue volume')} value={Math.round(volume * 100)} min={0} max={100} step={5} disabled={!cues} onChange={(next) => updateSettings({ cueVolume: next / 100 })} onCommit={(next) => playCue('join', next / 100)} />
        <PillSlider label={t('Soundboard volume')} value={Math.round(soundVolume * 100)} min={0} max={100} step={5} onChange={(next) => updateSettings({ soundVolume: next / 100 })} />
      </div>
      <div className="st-row2">
        <Btn small tone="quiet" label={t('Join')} aria-label={t('Play the join cue')} disabled={!cues} onClick={() => playCue('join', volume)} />
        <Btn small tone="quiet" label={t('Leave')} aria-label={t('Play the leave cue')} disabled={!cues} onClick={() => playCue('leave', volume)} />
        <Btn small tone="quiet" label={t('Mute')} aria-label={t('Play the mute cue')} disabled={!cues} onClick={() => playCue('mute', volume)} />
      </div>
      <NavRow icon="talk" tint="var(--violet)" label={t('Voice assistant')} value={assistant ? t('On') : t('Off')} onClick={() => tray.go('settings.assistant')} />
    </div>
  )
}

// ---------------------------------------------------------------- more

export function MoreSection() {
  const positions = useFeature('positions')
  const haptics = useSetting('haptics')
  return (
    <div className="ui-stack">
      <NavRow icon="keyboard" tint="var(--graphite)" label={t('Shortcuts')} onClick={() => tray.go('settings.keys')} />
      <NavRow icon="users" tint="var(--violet)" label={t('Voice positions')} value={positions ? t('On') : t('Off')} onClick={() => tray.go('settings.positions')} />
      <NavRow icon="film" tint="var(--orange)" label={t('Recording')} onClick={() => tray.go('moments.settings')} />
      <NavRow icon="star" tint="var(--gold)" label="Counter-Strike 2" onClick={() => tray.go('cs2')} />
      <NavRow icon="flask" tint="var(--violet)" label={t('Voice lab')} onClick={() => tray.go('settings.lab')} />
      <SwitchRow icon="phone" tint="var(--pink)" label={t('Vibration')} hint={t('A short tap on your phone for presses and messages')} on={haptics} onChange={(checked) => updateSettings({ haptics: checked })} />
      <NavRow
        icon="download"
        tint="var(--green)"
        label={t('Desktop app')}
        onClick={() => {
          tray.close()
          navigate('/download')
        }}
      />
    </div>
  )
}

/** The overlay's row, for the end of the phone tray. Nothing where the browser cannot open one. */
export function OverlayRow() {
  const open = useOverlayOpen()
  if (!isOverlaySupported()) return null
  return <NavRow icon="monitor" tint="var(--teal)" label={t('Overlay')} value={open ? t('On') : undefined} onClick={() => tray.go('settings.overlay')} />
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
    <Panel>
      <Group
        title="Helper"
        info={
          <>
            <p>{t('A browser cannot see keys while your game is in front. A small helper on your PC can.')}</p>
            <p>{t('A single portable .exe: no installer, no admin rights. It only watches your push to talk key and never blocks input, so your game binds keep working. Some club PCs block running downloaded programs. If yours does, use the voice gate.')}</p>
          </>
        }
      >
        <div className="st-pad">
          <div className="st-status">
            <span aria-hidden="true" className="ui-dot" style={{ '--c': connected ? 'var(--good)' : searching ? 'var(--caution)' : 'var(--danger)' } as CSSProperties} />
            <div role="status">
              <p className="st-t">{connected ? t('Helper connected') : searching ? t('Looking for the helper') : t('Helper not found')}</p>
              <p className="st-s">
                {connected
                  ? `${t('Key: {key}', { key: ptt.key ?? t('not set yet') })}${ptt.helperVersion ? ` \u00b7 v${ptt.helperVersion}` : ''}`
                  : ptt.status === 'unavailable' && ptt.error
                    ? ptt.error
                    : t('Run it on your PC and keep it open.')}
              </p>
            </div>
          </div>
        </div>
        <div className="st-pad st-actions-row">
          <a className="ui-btn" data-size="sm" data-tone={connected ? 'quiet' : undefined} href="/download/callout-ptt.exe" download>
            {t('Download for Windows')}
          </a>
          <Btn small tone="quiet" disabled={!connected} label={ptt.rebinding ? t('Press a key') : t('Rebind key')} onClick={() => (ptt.rebinding ? cancelRebind() : beginRebind())} />
        </div>
      </Group>

      <Group title="In this tab">
        <Row title="Hold to talk key" description="Works while this tab is in front. Handy for testing.">
          <button type="button" className="ui-btn st-keybtn" data-size="sm" data-tone="quiet" aria-live="polite" onClick={() => setCapturing((v) => !v)}>
            {capturing ? t('Press a key') : <Kbd>{keyLabel(ptt.inPageKey)}</Kbd>}
          </button>
        </Row>
        <Row title="Helper port" description="Only change this if you started the helper on another port.">
          <div className="ui-field st-port">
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
              className="ui-num"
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
    <div className="st-page">
      <Group>
        <Row title={open ? 'Overlay is open' : 'Show the overlay'} description={inRoom ? 'A small window that stays over your game and lists who is talking.' : 'Join a room first. The overlay lists who is talking in it.'}>
          {/* Straight from the click: the browser only opens the window inside a user gesture. */}
          <Btn small label={open ? t('Close') : t('Open')} disabled={!inRoom && !open} onClick={() => void toggleOverlay()} />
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
