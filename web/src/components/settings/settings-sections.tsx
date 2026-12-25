// The settings pages, one per group (design/SPEC-room-v2.md, Settings). This file is a chunk of its own: nothing of it loads
// until a tray step needs a page (or the browser is idle). The list of rows and what people type to find them is
// lib/app/settings-index.ts; every row here carries `data-row="<id>"` from that list, which is what search scrolls to.
import { lazy, Suspense, useEffect, useState, type CSSProperties } from 'react'
import '@/ui/screens/settings.css'
import { Icon } from '@/components/Icon'
import { LevelMeter } from '@/components/LevelMeter'
import { Places } from '@/components/settings/Places'
import { Disclosure, Group, Hit, Label, meterTone, Row, Sec, ToggleRow, useGlow, useOpenRow } from '@/components/settings/settings-parts'
import { keyLabel, ShortcutList } from '@/components/settings/Shortcuts'
import { tray } from '@/components/tray/tray-store'
import { Btn, ChoiceList, Info, PillSlider, Row as NavRow, Segment, Sq, ToggleRow as SwitchRow } from '@/components/tray/ui'
import { useDevices } from '@/hooks/use-devices'
import { useMicPreview } from '@/hooks/use-mic-preview'
import { usePtt } from '@/hooks/use-ptt'
import { usePttBridge } from '@/hooks/use-ptt-bridge'
import { canChooseOutput } from '@/lib/audio/audio'
import { delayParts, GATE_MS, NOISE_FILTER_MS, SMALL_BUFFER_SAVES_MS } from '@/lib/audio/delay-costs'
import { useFeature } from '@/lib/audio/features-settings'
import { LANGS, lang, setLang, t, type Lang } from '@/lib/i18n'
import { pushNotice } from '@/lib/app/notices'
import { applyPlace, useCurrentPlace } from '@/lib/audio/places'
import { beginRebind, cancelRebind, setInPageKey } from '@/lib/audio/ptt'
import { navigate, momentsPath } from '@/lib/app/router'
import { getEngine, levelStore, sessionStore } from '@/lib/call/session'
import { playCue } from '@/lib/audio/sounds'
import { MIC_GAIN_MAX_DB, updateSettings, useSetting, type Suppression, type ThemeChoice, type TransmitMode } from '@/lib/app/settings'
import { useStore } from '@/lib/app/store'
import { isOverlaySupported, toggleOverlay, useOverlayOpen } from '@/overlay/controller'
import { overlayPrefs, setOverlayShowAll } from '@/overlay/prefs'

// Pages that other people write: loaded only when their row is opened.
const VoiceLabSection = lazy(() => import('@/components/settings/VoiceLab').then((m) => ({ default: m.VoiceLabSection })))
const AssistantBody = lazy(() => import('@/components/settings/VoiceFeatures').then((m) => ({ default: m.AssistantBody })))
const PositionsBody = lazy(() => import('@/components/settings/VoiceFeatures').then((m) => ({ default: m.PositionsBody })))

/** What a group page is given: the row to scroll to and glow, and whether that row opens in place. */
export interface PageProps {
  hl?: string
  open?: boolean
}

/** Level of the live pipeline in a room, or a throwaway preview outside one. */
function useLiveLevel(): number {
  const phase = useStore(sessionStore, (s) => s.phase)
  const roomLevel = useStore(levelStore, (s) => s.level)
  const micId = useSetting('micId')
  const { level } = useMicPreview(micId, phase === 'lobby', () => undefined)
  return phase === 'room' ? roomLevel : level
}

const DEFAULT_DEVICE = 'default'
const dB = (v: number) => `${Math.round(v)} dB`.replace('-', '−')

function deviceName(devices: MediaDeviceInfo[], id: string, fallback: string) {
  if (!id || id === DEFAULT_DEVICE) return t('System default')
  return devices.find((d) => d.deviceId === id)?.label || t(fallback)
}

function deviceChoices(devices: MediaDeviceInfo[], noun: string) {
  return [
    { id: DEFAULT_DEVICE, label: t('System default') },
    ...devices
      .filter((d) => d.deviceId && d.deviceId !== DEFAULT_DEVICE)
      .map((d, i) => ({ id: d.deviceId, label: d.label || `${t(noun)} ${i + 1}` })),
  ]
}

// ================================================================================================ My voice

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

const NOISE_OPTIONS: Array<{ value: Suppression; label: string }> = [
  { value: 'off', label: 'Off' },
  { value: 'browser', label: 'Browser' },
  { value: 'rnnoise', label: 'AI' },
  { value: 'gtcrn', label: 'Max' },
]
const NOISE_NAME: Record<Suppression, string> = { off: 'Off', browser: 'Browser', rnnoise: 'AI', gtcrn: 'Max' }
const NOISE_TEXT: Record<Suppression, string> = {
  off: 'Nothing is removed. Fastest, but keys and fans get through.',
  browser: 'Your browser’s own filter. Light, and adds no delay.',
  rnnoise: 'Removes keys, fans and hiss. A good start.',
  gtcrn: 'Also hides voices behind you. Made for loud clubs.',
}

/** "Adds 32 ms", or "Adds no delay" for the filters that add none. */
const addsText = (s: Suppression) => (NOISE_FILTER_MS[s] > 0 ? t('Adds {n} ms', { n: Math.round(NOISE_FILTER_MS[s]) }) : t('Adds no delay'))

function NoiseInfo() {
  return (
    <>
      {NOISE_OPTIONS.map(({ value }) => (
        <p key={value}>
          <b>{t(NOISE_NAME[value])}</b> {t(NOISE_TEXT[value])} {NOISE_FILTER_MS[value] > 0 ? t('Adds {n} ms.', { n: Math.round(NOISE_FILTER_MS[value]) }) : t('Adds no delay.')}
        </p>
      ))}
    </>
  )
}

/** The meter with the gate on it: my voice live, and the mark that decides when the mic opens. */
function GateMeter() {
  const setting = useSetting('threshold')
  const level = useLiveLevel()
  const inRoom = useStore(sessionStore, (s) => s.phase === 'room')
  const liveGate = useStore(levelStore, (s) => s.gate)
  const liveOpen = useStore(levelStore, (s) => s.open)
  // In a room the gate itself says where it is (Only my voice moves it above the slider) and whether it is open.
  const threshold = inRoom ? liveGate : setting
  const sending = inRoom ? liveOpen : level > threshold
  const follows = inRoom && liveGate > setting + 0.5
  return (
    <div className="st-card" data-tone={meterTone(level)} data-gate>
      <div className="st-cap">
        <Label title="How loud you must be" info="Talk, then put the mark above the room noise and below your voice. Further left opens the mic for quieter sounds." />
        <span className="st-state" data-open={sending || undefined}>
          {sending ? t('Sending') : t('Closed')}
        </span>
      </div>
      <LevelMeter level={level} threshold={threshold} />
      {follows && <p className="st-follow">{t('Follows your voice')}</p>}
      <PillSlider label={t('Gate')} value={setting} min={-80} max={-10} step={1} format={dB} onChange={(next) => updateSettings({ threshold: next })} />
    </div>
  )
}

/** Push to talk: the key for this tab, and the helper that sees keys while the game is in front (its port is in the helper's own row). */
function PttRows() {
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
    <>
      <Hit id="ptt">
        <NavRow
          icon="keyboard"
          tint="var(--graphite)"
          label={t('Hold to talk key')}
          hint={t('Works while this tab is in front. Handy for testing.')}
          value={capturing ? t('Press a key') : keyLabel(ptt.inPageKey)}
          chevron={false}
          aria-live="polite"
          onClick={() => setCapturing((v) => !v)}
        />
      </Hit>
      <Hit id="helper">
        <Label
          title="Helper for Windows"
          info={
            <>
              <p>{t('A browser cannot see keys while your game is in front. A small helper on your PC can.')}</p>
              <p>{t('A single portable .exe: no installer, no admin rights. It only watches your push to talk key and never blocks input, so your game binds keep working. Some club PCs block running downloaded programs. If yours does, use the voice gate.')}</p>
            </>
          }
        />
        <div className="st-box">
          <div className="st-pad">
            <div className="st-status">
              <span aria-hidden="true" className="ui-dot" style={{ '--c': connected ? 'var(--good)' : searching ? 'var(--caution)' : 'var(--danger)' } as CSSProperties} />
              <div role="status">
                <p className="st-t">{connected ? t('Helper connected') : searching ? t('Looking for the helper') : t('Helper not found')}</p>
                <p className="st-s">
                  {connected
                    ? `${t('Key: {key}', { key: ptt.key ?? t('not set yet') })}${ptt.helperVersion ? ` · v${ptt.helperVersion}` : ''}`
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
          <Row title="Helper port" description="Only change this if you started the helper on another port.">
            <div className="ui-field st-port">
              <input
                inputMode="numeric"
                aria-label={t('Helper port')}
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
        </div>
      </Hit>
    </>
  )
}

function PlaceBlock() {
  const cur = useCurrentPlace()
  // Changing any sound setting by hand leaves every tile unselected: the place is "Custom".
  return (
    <Sec title="Sound place" info="One tap sets the noise filter, the gate and the mic for a room. Hold a saved place to rename or delete it." aside={cur ? null : t('Custom')}>
      <Hit id="place">
        <Places />
      </Hit>
    </Sec>
  )
}

function TalkBlock() {
  const mode = useSetting('transmitMode')
  return (
    <Sec
      title="Talk with"
      info={MODE_OPTIONS().map((o) => (
        <p key={o.value}>
          <b>{o.label}</b> {t(MODE_TEXT[o.value])}
        </p>
      ))}
    >
      <Hit id="talk">
        <Segment label={t('Talk with')} value={mode} options={MODE_OPTIONS()} onChange={(value) => updateSettings({ transmitMode: value })} />
      </Hit>
      {mode === 'voice' && (
        <Hit id="gate">
          <GateMeter />
        </Hit>
      )}
      {mode === 'ptt' && <PttRows />}
    </Sec>
  )
}

function NoiseBlock() {
  const suppression = useSetting('suppression')
  const onlyMe = useSetting('onlyMe')
  return (
    <Sec title="Noise filter" info={<NoiseInfo />} aside={addsText(suppression)}>
      <Hit id="noise">
        <Segment label={t('Noise filter')} value={suppression} options={NOISE_OPTIONS.map((o) => ({ value: o.value, label: t(o.label) }))} onChange={(value) => updateSettings({ suppression: value })} />
      </Hit>
      <p className="st-note">{t(NOISE_TEXT[suppression])}</p>
      <Hit id="onlyme">
        <SwitchRow icon="user" tint="var(--indigo)" label={t('Only my voice')} hint={t("Voices quieter than yours don't open your mic")} on={onlyMe} onChange={(checked) => updateSettings({ onlyMe: checked })} />
      </Hit>
    </Sec>
  )
}

/** The microphones, with my live level, as the list under the Microphone row. */
function MicList() {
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

function MicBlock({ openRow, toggle }: { openRow: string | null; toggle: (id: string) => void }) {
  const { inputs } = useDevices()
  const micId = useSetting('micId')
  const highpass = useSetting('highpass')
  const echoCancellation = useSetting('echoCancellation')
  const auto = useSetting('micAuto')
  const gain = useSetting('micGainDb')
  const text = `${gain >= 0.05 ? '+' : ''}${gain.toFixed(1)} dB`
  return (
    <Sec title="Microphone">
      <div className="ui-stack">
        <Disclosure id="mic" icon="mic" tint="var(--blue)" label={t('Microphone')} value={deviceName(inputs, micId, 'Microphone')} open={openRow === 'mic'} onToggle={() => toggle('mic')}>
          <MicList />
        </Disclosure>
        <Hit id="micvol">
          <div className="ui-stack">
            <SwitchRow icon="volume" tint="var(--blue)" label={t('Automatic mic volume')} hint={t('Keeps your voice at a good level for everyone')} on={auto} onChange={(checked) => updateSettings({ micAuto: checked })} />
            {!auto && (
              <div className="st-card">
                <Label title="Boost" info="Applies after the gate, so the gate stays as it is. Loud peaks are rounded off softly." />
                <PillSlider label={t('Boost')} value={gain} min={0} max={MIC_GAIN_MAX_DB} step={0.5} format={() => text} onChange={(next) => updateSettings({ micGainDb: next })} />
              </div>
            )}
          </div>
        </Hit>
        <Hit id="focus">
          <SwitchRow icon="wave" tint="var(--violet)" label={t('Voice focus')} hint={t('Cuts rumble and hiss. Best on a headset')} on={highpass} onChange={(checked) => updateSettings({ highpass: checked })} />
        </Hit>
        <Hit id="echo">
          <SwitchRow icon="headphones" tint="var(--teal)" label={t('Stop echo')} hint={t('Keeps speakers from looping back. Off is cleaner on headphones')} on={echoCancellation} onChange={(checked) => updateSettings({ echoCancellation: checked })} />
        </Hit>
        <Disclosure id="lab" icon="flask" tint="var(--violet)" label={t('Hear myself')} hint={t('Record 5 seconds, then compare the filters')} open={openRow === 'lab'} onToggle={() => toggle('lab')}>
          <Suspense fallback={null}>
            <VoiceLabSection />
          </Suspense>
        </Disclosure>
      </div>
    </Sec>
  )
}

export function VoicePage({ hl, open }: PageProps) {
  const root = useGlow(hl)
  const [openRow, toggle] = useOpenRow(hl, open)
  return (
    <div className="st-page" data-gap="lg" ref={root}>
      <PlaceBlock />
      <TalkBlock />
      <NoiseBlock />
      <MicBlock openRow={openRow} toggle={toggle} />
    </div>
  )
}

// ================================================================================================ What I hear

function OutputList() {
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

export function HearPage({ hl, open }: PageProps) {
  const root = useGlow(hl)
  const [openRow, toggle] = useOpenRow(hl, open)
  const { outputs } = useDevices()
  const outputId = useSetting('outputId')
  const soundVolume = useSetting('soundVolume')
  return (
    <div className="st-page" data-gap="lg" ref={root}>
      <Hit id="positions">
        <Suspense fallback={null}>
          <PositionsBody />
        </Suspense>
      </Hit>
      <Sec title="Volumes">
        <div className="ui-stack">
          <Hit id="soundvol">
            <PillSlider label={t('Soundboard volume')} value={Math.round(soundVolume * 100)} min={0} max={100} step={5} onChange={(next) => updateSettings({ soundVolume: next / 100 })} />
          </Hit>
          <Hit id="people">
            <NavRow
              icon="users"
              tint="var(--teal)"
              label={t('A friend is too loud or quiet')}
              hint={t('Tap their circle in the room')}
              onClick={() => {
                tray.close()
                pushNotice('info', t('Tap a circle to change their volume'))
              }}
            />
          </Hit>
        </div>
      </Sec>
      <Sec title="Headphones">
        <Disclosure id="out" icon="headphones" tint="var(--teal)" label={t('Headphones')} value={canChooseOutput() ? deviceName(outputs, outputId, 'Speaker') : t('System default')} open={openRow === 'out'} onToggle={() => toggle('out')}>
          <OutputList />
        </Disclosure>
      </Sec>
    </div>
  )
}

// ================================================================================================ Delay

/** Output latency of the audio device: the call's own figure in a space, a throwaway probe context elsewhere. */
function useOutputLatencyMs(): number | null {
  const phase = useStore(sessionStore, (s) => s.phase)
  const low = useSetting('lowLatencyOutput')
  const [value, setValue] = useState<number | null>(null)

  useEffect(() => {
    const round = (seconds: number) => Math.round(seconds * 1000)
    if (phase !== 'lobby') {
      const read = () =>
        setValue((current) => {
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

export function DelayPage({ hl }: PageProps) {
  const root = useGlow(hl)
  const suppression = useSetting('suppression')
  const mode = useSetting('transmitMode')
  const instantGate = useSetting('instantGate')
  const lowLatency = useSetting('lowLatencyOutput')
  const fastLane = useSetting('fastLane')
  const positionsOn = useFeature('positions')
  const inRoom = useStore(sessionStore, (s) => s.phase === 'room')
  const others = useStore(sessionStore, (s) => s.peers.length)
  const cur = useCurrentPlace()
  const speakers = useOutputLatencyMs()
  // Positions place friends: alone in a room there is nobody to place. Before joining, count them as on.
  const parts = delayParts({ suppression, gate: mode === 'voice', instantGate, positions: positionsOn && (!inRoom || others > 0), speakers })
  const fmt = (n: number) => `${Math.round(n)} ${t('ms')}`
  return (
    <div className="st-page" data-gap="lg" ref={root}>
      <Sec>
        <Hit id="total">
          <div className="st-box">
            <LatencyLine label={`${t('Noise filter')}, ${t(NOISE_NAME[suppression])}`} value={suppression === 'browser' ? t('in the browser') : fmt(parts.noise)} />
            {mode === 'voice' && <LatencyLine label={t('Gate')} value={fmt(parts.gate)} />}
            {parts.positions > 0 && <LatencyLine label={t('Voice positions')} value={fmt(parts.positions)} />}
            <LatencyLine label={t('Speakers')} value={parts.speakers === null ? '…' : `~${fmt(parts.speakers)}`} />
            <LatencyLine label={t('Total')} value={parts.total === null ? '…' : `~${fmt(parts.total)}`} strong />
          </div>
        </Hit>
        <p className="st-note">{t('Your voice reaches friends this much later, plus the network.')}</p>
      </Sec>
      <Sec title="Make it faster">
        <div className="ui-stack">
          <Hit id="instant">
            <SwitchRow icon="wave" tint="var(--orange)" label={t('Instant gate, {n} ms faster', { n: GATE_MS })} hint={t('Opens the mic at once. The first sound of a word can be clipped')} on={instantGate} onChange={(checked) => updateSettings({ instantGate: checked })} />
          </Hit>
          <Hit id="buffer">
            <SwitchRow icon="monitor" tint="var(--orange)" label={t('Smallest audio buffer')} hint={t('About {n} ms faster. Applies the next time you join', { n: SMALL_BUFFER_SAVES_MS })} on={lowLatency} onChange={(checked) => updateSettings({ lowLatencyOutput: checked })} />
          </Hit>
          <Hit id="lane">
            <SwitchRow icon="wave" tint="var(--orange)" label={t('Fast local voice')} hint={t('For friends on the same network. Applies the next time you join')} on={fastLane} onChange={(checked) => updateSettings({ fastLane: checked })} />
          </Hit>
          <Hit id="fast">
            <NavRow icon="wave" tint="var(--green)" label={t('Use Least delay')} hint={t('Browser filter and the instant gate')} value={cur?.id === 'preset:delay' ? t('On') : undefined} chevron={false} onClick={() => applyPlace('preset:delay')} />
          </Hit>
        </div>
      </Sec>
    </div>
  )
}

// ================================================================================================ Alerts

export function AlertsPage({ hl, open }: PageProps) {
  const root = useGlow(hl)
  const [openRow, toggle] = useOpenRow(hl, open)
  const cues = useSetting('cues')
  const volume = useSetting('cueVolume')
  const haptics = useSetting('haptics')
  const assistant = useFeature('assistant')
  return (
    <div className="st-page" data-gap="lg" ref={root}>
      <Hit id="cues">
        <div className="ui-stack">
          <SwitchRow icon="bell" tint="var(--red)" label={t('Sound cues')} hint={t('Soft tones when people join, leave or mute')} on={cues} onChange={(checked) => updateSettings({ cues: checked })} />
          <PillSlider label={t('Cue volume')} value={Math.round(volume * 100)} min={0} max={100} step={5} disabled={!cues} onChange={(next) => updateSettings({ cueVolume: next / 100 })} onCommit={(next) => playCue('join', next / 100)} />
          <div className="st-row2">
            <Btn small tone="quiet" label={t('Join')} aria-label={t('Play the join cue')} disabled={!cues} onClick={() => playCue('join', volume)} />
            <Btn small tone="quiet" label={t('Leave')} aria-label={t('Play the leave cue')} disabled={!cues} onClick={() => playCue('leave', volume)} />
            <Btn small tone="quiet" label={t('Mute')} aria-label={t('Play the mute cue')} disabled={!cues} onClick={() => playCue('mute', volume)} />
          </div>
        </div>
      </Hit>
      <div className="ui-stack">
        <Disclosure id="assistant" icon="talk" tint="var(--violet)" label={t('Voice assistant')} hint={t('Says out loud who joined, left or lost connection')} value={assistant ? t('On') : t('Off')} open={openRow === 'assistant'} onToggle={() => toggle('assistant')}>
          <Suspense fallback={null}>
            <AssistantBody />
          </Suspense>
        </Disclosure>
        <Hit id="haptics">
          <SwitchRow icon="phone" tint="var(--pink)" label={t('Vibration')} hint={t('A short tap on your phone for presses and messages')} on={haptics} onChange={(checked) => updateSettings({ haptics: checked })} />
        </Hit>
      </div>
    </div>
  )
}

// ================================================================================================ App

const LANG_OPTIONS = LANGS.map((l) => ({ value: l.id, label: l.label }))
const THEMES = (): Array<{ value: ThemeChoice; label: string }> => [
  { value: 'system', label: t('System') },
  { value: 'light', label: t('Light') },
  { value: 'dark', label: t('Dark') },
]

function OverlayBody() {
  const showAll = useStore(overlayPrefs, (s) => s.showAll)
  const open = useOverlayOpen()
  const inRoom = useStore(sessionStore, (s) => s.phase !== 'lobby')
  return (
    <Group>
      <Row title={open ? 'Overlay is open' : 'Show the overlay'} description={inRoom ? 'A small window that stays over your game and lists who is talking.' : 'Join a room first. The overlay lists who is talking in it.'}>
        {/* Straight from the click: the browser only opens the window inside a user gesture. */}
        <Btn small label={open ? t('Close') : t('Open')} disabled={!inRoom && !open} onClick={() => void toggleOverlay()} />
      </Row>
      <ToggleRow title="Show everyone" description="The overlay lists only the people who are talking. Turn this on to list the whole channel." checked={showAll} onChange={setOverlayShowAll} />
    </Group>
  )
}

export function AppPage({ hl, open }: PageProps) {
  const root = useGlow(hl)
  const [openRow, toggle] = useOpenRow(hl, open)
  const theme = useSetting('theme')
  const overlayOpen = useOverlayOpen()
  return (
    <div className="st-page" data-gap="lg" ref={root}>
      <Sec title="Appearance">
        <Hit id="theme">
          <Segment label={t('Appearance')} value={theme} options={THEMES()} onChange={(v) => updateSettings({ theme: v })} />
        </Hit>
      </Sec>
      <Sec title="Language">
        <Hit id="lang">
          <Segment label={t('Language')} value={lang()} options={LANG_OPTIONS} onChange={(v: Lang) => setLang(v)} />
        </Hit>
      </Sec>
      <Sec title="Shortcuts" aside={t('With a keyboard')}>
        <Hit id="keys">
          <ShortcutList />
        </Hit>
      </Sec>
      <Sec title="More ways to use Callout">
        <div className="ui-stack">
          <Hit id="phone">
            <NavRow icon="phone" tint="var(--blue)" label={t('Phone remote')} hint={t('Mute and play sounds from your phone')} onClick={() => tray.go('phone')} />
          </Hit>
          {isOverlaySupported() && (
            <Disclosure id="overlay" icon="monitor" tint="var(--violet)" label={t('Overlay')} hint={t('Who talks, over the game')} value={overlayOpen ? t('On') : undefined} open={openRow === 'overlay'} onToggle={() => toggle('overlay')}>
              <OverlayBody />
            </Disclosure>
          )}
          <Hit id="desktop">
            <NavRow
              icon="download"
              tint="var(--graphite)"
              label={t('Desktop app')}
              hint={t('For Windows. Push to talk inside the game')}
              onClick={() => {
                tray.close()
                navigate('/download')
              }}
            />
          </Hit>
        </div>
      </Sec>
    </div>
  )
}

// ================================================================================================ Game tools

/** A way out of Settings into a page of its own: the tray closes first. */
function goTo(path: string) {
  tray.close()
  navigate(path)
}

export function ToolsPage({ hl }: PageProps) {
  const root = useGlow(hl)
  return (
    <div className="st-page" data-gap="lg" ref={root}>
      <Sec title="Open">
        <div className="ui-stack">
          <Hit id="moments">
            <NavRow icon="film" tint="var(--pink)" label={t('Moments')} hint={t('Your clips, deaths and best rounds')} onClick={() => goTo(momentsPath('clips'))} />
          </Hit>
          <Hit id="plans">
            <NavRow icon="plan" tint="var(--teal)" label={t('Plans')} hint={t('Smokes and tactics on the map')} onClick={() => goTo(momentsPath('plans'))} />
          </Hit>
          <Hit id="cs2">
            <NavRow icon="star" tint="var(--orange)" label="Counter-Strike 2" hint={t('Shows the live round')} onClick={() => tray.go('cs2')} />
          </Hit>
          <Hit id="highlights">
            <div className="ui-row" data-soon aria-disabled="true">
              <Sq icon="star" color="var(--graphite)" />
              <span className="tx">
                <span>{t('Highlights from Steam or Faceit')}</span>
                <small>{t('From your Steam or Faceit matches')}</small>
              </span>
              <span className="st-soon">{t('Soon')}</span>
            </div>
          </Hit>
        </div>
      </Sec>
      <Sec title="Recording">
        <Hit id="recording">
          <NavRow icon="record" tint="var(--orange)" label={t('Recording')} hint={t('Record every time, show my death, share my view')} onClick={() => tray.go('moments.settings')} />
        </Hit>
      </Sec>
    </div>
  )
}
