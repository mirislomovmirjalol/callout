import '@/ui/screens/settings.css'
import { useEffect, useRef, useState } from 'react'
import { LevelMeter } from '@/components/LevelMeter'
import { Segmented } from '@/components/Segmented'
import { Group, meterTone, Note, Panel, Row, ToggleRow } from '@/components/settings/settings-parts'
import { Btn, IconButton, Info, TextField } from '@/ui/kit'
import { t } from '@/lib/i18n'
import { usePttBridge } from '@/hooks/use-ptt-bridge'
import { gateLookaheadMs } from '@/lib/audio/audio'
import { monitorDelayMs, monitorWarning, startMonitor } from '@/lib/audio/mictest'
import { sessionStore } from '@/lib/call/session'
import { settingsStore, updateSettings, useSetting } from '@/lib/app/settings'
import { useStore } from '@/lib/app/store'
import {
  acquireMonitorEngine,
  applyVariant,
  cancelRecording,
  currentVariant,
  LAB_KINDS,
  LabBusyError,
  LabError,
  labStore,
  MAX_CLIPS,
  playbackProgress,
  playerStore,
  playVariant,
  RECORD_MS,
  recordClip,
  releaseLab,
  removeClip,
  renameClip,
  selectClip,
  stopPlayback,
  suppressionToKind,
  variantKey,
  variantLatency,
  type LabKind,
  type MonitorLease,
  type Variant,
} from '@/lib/audio/voicelab'

function Glyph({ shape }: { shape: 'play' | 'stop' }) {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true">
      {shape === 'play' ? <path d="M3 1.6v8.8a.6.6 0 0 0 .9.5l7-4.4a.6.6 0 0 0 0-1l-7-4.4a.6.6 0 0 0-.9.5z" /> : <rect x="2" y="2" width="8" height="8" rx="1.6" />}
    </svg>
  )
}

const ms = (value: number) => `${Math.round(value)} ${t('ms')}`

/** Latency line under a chip: what the option itself adds. The browser's own filter works inside capture, where we cannot measure it. */
function chipLatency(kind: LabKind): string {
  if (kind === 'browser') return t('in capture')
  const { suppressionMs } = variantLatency({ kind, filter: false, gate: false }, false)
  return t('+{n} ms', { n: Math.round(suppressionMs) })
}

function useVariant(): Variant {
  const lab = useStore(labStore, (s) => s)
  const suppression = useSetting('suppression')
  const highpass = useSetting('highpass')
  const mode = useSetting('transmitMode')
  return {
    kind: lab.kind ?? suppressionToKind(suppression),
    filter: lab.filter ?? highpass,
    gate: lab.gate ?? mode === 'voice',
  }
}

export function VoiceLabSection() {
  const phase = useStore(sessionStore, (s) => s.phase)
  const mode = useSetting('transmitMode')
  usePttBridge(mode === 'ptt')

  // Free the lab's audio context when the section closes (recordings stay in memory).
  useEffect(
    () => () => {
      cancelRecording()
      releaseLab()
    },
    [],
  )

  return (
    <div className="st-lab-wrap">
      <Panel>
        <HearYourself inSpace={phase !== 'lobby'} />
        <Compare inSpace={phase !== 'lobby'} />
      </Panel>
    </div>
  )
}

// ---------------------------------------------------------------- hear yourself

function HearYourself({ inSpace }: { inSpace: boolean }) {
  const [state, setState] = useState<'idle' | 'opening' | 'monitoring'>('idle')
  const [level, setLevel] = useState(-120)
  const [error, setError] = useState('')
  const [delay, setDelay] = useState(0)
  const lease = useRef<MonitorLease | null>(null)
  const stopMonitor = useRef<(() => void) | null>(null)
  const mode = useSetting('transmitMode')

  const stop = () => {
    stopMonitor.current?.()
    stopMonitor.current = null
    lease.current?.release()
    lease.current = null
    setLevel(-120)
    setState('idle')
  }
  const stopRef = useRef(stop)
  useEffect(() => {
    stopRef.current = stop
  })

  useEffect(
    () => () => {
      stopMonitor.current?.()
      lease.current?.release()
    },
    [],
  )
  // Recording uses the mic too and would pick up the monitor: stop it first.
  useEffect(() => {
    const onRecord = () => stopRef.current()
    window.addEventListener('callout:lab-record', onRecord)
    return () => window.removeEventListener('callout:lab-record', onRecord)
  }, [])

  const toggle = async () => {
    if (state === 'monitoring') return stop()
    if (state === 'opening') return
    setError('')
    setState('opening')
    try {
      const opened = await acquireMonitorEngine(setLevel)
      lease.current = opened
      stopMonitor.current = startMonitor(opened.engine, { onFeedback: () => stopRef.current() })
      setDelay(monitorDelayMs(opened.engine))
      setState('monitoring')
    } catch (err) {
      lease.current?.release()
      lease.current = null
      setState('idle')
      setError(
        err instanceof LabBusyError
          ? t('The call is still connecting. Try again in a moment.')
          : t('The microphone could not be opened. Check the permission and the device.'),
      )
    }
  }

  return (
    <div className="st-labsec">
      <Group title="Live" info={`${t('Hear what your friends hear, and compare noise filters by ear.')} ${state === 'monitoring' ? '' : monitorWarning(undefined)}`.trim()}>
        <div className="st-lv" data-tone={meterTone(level)}>
          <div className="st-cap">
            <span role="status">
              {state === 'monitoring'
                ? mode === 'ptt'
                  ? t('Hold your key to open the gate.')
                  : t('This is what friends hear')
                : t('Mic level')}
            </span>
            {state === 'opening' && <span className="ui-spin" aria-hidden="true" />}
          </div>
          <LevelMeter level={level} />
        </div>
        <Row
          title="Hear yourself"
          description={
            inSpace
              ? 'Through the call’s own chain, so you hear what is being sent right now.'
              : 'Through noise suppression, voice focus and the gate you would use in a room.'
          }
        >
          <Btn small tone={state === 'monitoring' ? undefined : 'quiet'} icon={state === 'monitoring' ? undefined : 'mic'} label={state === 'monitoring' ? t('Stop') : t('Start')} onClick={toggle} disabled={state === 'opening'} />
        </Row>
      </Group>
      {state === 'monitoring' && <Note tone="warn">{t(monitorWarning(delay))}</Note>}
      {error && (
        <p role="alert" className="st-err">
          {error}
        </p>
      )}
    </div>
  )
}

// ---------------------------------------------------------------- record and compare

function Compare({ inSpace }: { inSpace: boolean }) {
  const lab = useStore(labStore, (s) => s)
  const player = useStore(playerStore, (s) => s)
  const variant = useVariant()
  const instantGate = useSetting('instantGate')
  const suppression = useSetting('suppression')
  const highpass = useSetting('highpass')
  const mode = useSetting('transmitMode')
  const [recording, setRecording] = useState(false)
  const [elapsed, setElapsed] = useState(0)
  const [level, setLevel] = useState(-120)
  const [error, setError] = useState('')
  const [progress, setProgress] = useState(0)

  const clip = lab.clips.find((c) => c.id === lab.selectedId) ?? null
  const currentKey = variantKey(variant)
  const playing = player.playingKey !== null
  const active = player.playingKey === currentKey

  // Playback position for the hairline under the chips.
  useEffect(() => {
    if (!playing) return
    let raf = 0
    const tick = () => {
      setProgress(playbackProgress())
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [playing])

  const record = async () => {
    if (recording) return cancelRecording()
    setError('')
    stopPlayback()
    window.dispatchEvent(new Event('callout:lab-record'))
    setRecording(true)
    setElapsed(0)
    const started = performance.now()
    const timer = window.setInterval(() => setElapsed(Math.min(RECORD_MS, performance.now() - started)), 100)
    try {
      await recordClip({ onLevel: setLevel })
    } catch (err) {
      if (!(err instanceof LabError && err.code === 'aborted')) {
        setError(err instanceof LabError ? err.message : t('The recording failed. Try again.'))
      }
    } finally {
      window.clearInterval(timer)
      setRecording(false)
      setLevel(-120)
    }
  }

  const choose = (next: Variant) => {
    if (!clip) return
    labStore.patch({ kind: next.kind, filter: next.filter, gate: next.gate })
    void playVariant(clip, next)
  }

  const pickKind = (kind: LabKind) => {
    if (!clip) return
    if (kind === variant.kind && active) return stopPlayback()
    choose({ ...variant, kind })
  }

  const toggleExtra = (extra: Partial<Pick<Variant, 'filter' | 'gate'>>) => {
    const next = { ...variant, ...extra }
    labStore.patch({ kind: next.kind, filter: next.filter, gate: next.gate })
    if (clip && playing) void playVariant(clip, next)
  }

  const inUse = (() => {
    const cur = currentVariant({ ...settingsStore.get(), suppression, highpass, transmitMode: mode })
    return cur.kind === variant.kind && cur.filter === variant.filter && cur.gate === variant.gate
  })()

  const latency = variantLatency(variant, instantGate)
  const look = gateLookaheadMs(instantGate)
  const browserMissing = clip !== null && clip.browser === null
  const kindName = LAB_KINDS.find((k) => k.kind === variant.kind)?.label ?? ''
  const summary = [t(kindName), variant.filter ? t('voice filter') : null, variant.gate ? t('gate') : null].filter(Boolean).join(' + ')
  const rendering = player.rendering
  const shown = playing ? progress : 0

  return (
    <div className="st-labsec">
      <Group title="Compare">
        <Row
          title={recording ? t('Recording… {n} s left', { n: Math.max(0, Math.ceil((RECORD_MS - elapsed) / 1000)) }) : t('Record {n} s', { n: RECORD_MS / 1000 })}
          description={
            inSpace
              ? 'Talk normally. Your friends can hear you while you record; the call keeps running.'
              : 'Talk as you would in a game. The raw mic is captured once, before any filter.'
          }
        >
          <Btn small tone={recording ? undefined : 'quiet'} icon={recording ? undefined : 'mic'} label={recording ? t('Cancel') : lab.clips.length > 0 ? t('Record again') : t('Record')} onClick={record} />
        </Row>
        {recording && (
          <div className="st-lv" data-tone={meterTone(level)}>
            <LevelMeter level={level} />
          </div>
        )}

        {clip && (
          <>
            <div className="st-clip">
              {lab.clips.length > 1 && (
                <Segmented
                  label={t('Recordings')}
                  labelHidden
                  value={String(clip.id)}
                  options={lab.clips.map((c) => ({ value: String(c.id), label: c.label || t('Untitled') }))}
                  onChange={(id) => selectClip(Number(id))}
                />
              )}
              <div className="st-name">
                <TextField
                  label={t('Recording name')}
                  value={clip.label}
                  maxLength={24}
                  placeholder={t('Where is this? Home, Club…')}
                  onChange={(e) => renameClip(clip.id, e.target.value)}
                />
                <Info
                  about={t('Recording name')}
                  text={`${t('{n} s of your raw mic', { n: clip.seconds })}${clip.echoCancellation ? t(', echo cancellation on') : t(', echo cancellation off')}. ${lab.clips.length >= MAX_CLIPS ? t('Recording again replaces the oldest.') : t('Record again somewhere else to compare places.')}`}
                />
                <IconButton icon="x" tone="plain" label={clip.label ? t('Delete {name}', { name: clip.label }) : t('Delete this recording')} onClick={() => removeClip(clip.id)} />
              </div>
            </div>

            <div className="st-clip">
              <div role="group" aria-label={t('Play this recording through')} className="st-kinds">
                {LAB_KINDS.map(({ kind, label }) => {
                  const selected = kind === variant.kind
                  const unavailable = kind === 'browser' && browserMissing
                  return (
                    <button
                      key={kind}
                      type="button"
                      aria-pressed={selected && active}
                      disabled={unavailable}
                      onClick={() => pickKind(kind)}
                      className="st-kind"
                      data-sel={selected || undefined}
                    >
                      <span>
                        <span>{t(label)}</span>
                        {selected && rendering ? <span className="ui-spin" aria-hidden="true" /> : selected && active ? <Glyph shape="stop" /> : <Glyph shape="play" />}
                      </span>
                      <small>{unavailable ? t('only live') : chipLatency(kind)}</small>
                    </button>
                  )
                })}
              </div>
              <div
                role="progressbar"
                aria-label={t('Playback position')}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(shown * 100)}
                className="st-bar"
              >
                <div style={{ transform: `scaleX(${shown})` }} />
              </div>
              {browserMissing && (
                <div className="st-line">
                  <p className="ui-note" data-size="sm">{t('Browser filter cannot be replayed.')}</p>
                  <Info about={t('Browser')} text={t('Your browser would not capture a second, filtered copy, and its filter cannot be replayed afterwards. Pick Browser in Noise and use Hear yourself to judge it.')} />
                </div>
              )}
            </div>
          </>
        )}
      </Group>

      {!clip && !recording && (
        <div className="st-line">
          <Note>{t('Record at home and at the club, then compare.')}</Note>
          <Info about={t('Compare')} text={t('Record once at home and once at the club, then switch between the options to hear which one holds up. The recordings stay on this device, in memory only.')} />
        </div>
      )}
      {(error || player.error) && (
        <p role="alert" className="st-err">
          {error || player.error}
        </p>
      )}

      {clip && (
        <>
          <Group title="Then add">
            <ToggleRow
              id="lab-filter"
              title="+ Voice filter"
              description="Cuts rumble below 100 Hz and a little hiss. No added delay."
              checked={variant.filter}
              onChange={(checked) => toggleExtra({ filter: checked })}
            />
            <ToggleRow
              id="lab-gate"
              title="+ Gate"
              description={`${t('Silences you between words at your threshold.')} ${look > 0 ? t('Adds {n} ms of look-ahead.', { n: look }) : t('Instant gate: no added delay.')}`}
              checked={variant.gate}
              onChange={(checked) => toggleExtra({ gate: checked })}
            />
          </Group>

          <Group title="Keep it">
            <Row
              title={summary}
              description={
                variant.kind === 'browser'
                  ? `${t('Browser filter: no delay we can measure')}${variant.gate ? `, ${t('{n} gate', { n: ms(latency.gateMs) })}` : ''}.`
                  : latency.totalMs > 0
                    ? `${t('Adds {n}', { n: ms(latency.totalMs) })}${
                        latency.suppressionMs > 0 && latency.gateMs > 0
                          ? `: ${t('{a} noise, {b} gate', { a: ms(latency.suppressionMs), b: ms(latency.gateMs) })}`
                          : ''
                      }.`
                    : t('No added delay.')
              }
            >
              <Btn small tone={inUse ? 'quiet' : undefined} disabled={inUse} label={inUse ? t('In use') : t('Use this')} onClick={() => (updateSettings(applyVariant(variant)), labStore.patch({ kind: null, filter: null, gate: null }))} />
            </Row>
          </Group>
        </>
      )}
    </div>
  )
}
