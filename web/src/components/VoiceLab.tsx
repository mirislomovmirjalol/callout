import { Loader2, Mic, Play, Square, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { LevelMeter } from '@/components/LevelMeter'
import { Segmented } from '@/components/Segmented'
import { Group, Note, Panel, Row, ToggleRow } from '@/components/settings-parts'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { usePttBridge } from '@/hooks/use-ptt-bridge'
import { gateLookaheadMs } from '@/lib/audio'
import { monitorDelayMs, monitorWarning, startMonitor } from '@/lib/mictest'
import { sessionStore } from '@/lib/session'
import { settingsStore, updateSettings, useSetting } from '@/lib/settings'
import { useStore } from '@/lib/store'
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
} from '@/lib/voicelab'
import { cn } from '@/lib/utils'

const ms = (value: number) => `${Math.round(value)} ms`

/** Latency line under a chip: what the option itself adds. The browser's own filter works inside capture, where we cannot measure it. */
function chipLatency(kind: LabKind): string {
  if (kind === 'browser') return 'in capture'
  const { suppressionMs } = variantLatency({ kind, filter: false, gate: false }, false)
  return `+${Math.round(suppressionMs)} ms`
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
    <Panel title="Voice lab" description="Hear what your friends hear, and compare noise filters by ear.">
      <HearYourself inSpace={phase !== 'lobby'} />
      <Compare inSpace={phase !== 'lobby'} />
    </Panel>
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
          ? 'The call is still connecting. Try again in a moment.'
          : 'The microphone could not be opened. Check the permission and the device.',
      )
    }
  }

  return (
    <div className="grid gap-2.5">
      <Group title="Live">
        <div className="grid gap-3 px-4 py-3.5">
          <div className="flex items-center justify-between gap-3">
            <span className="text-[13px] text-muted-foreground" role="status">
              {state === 'monitoring'
                ? mode === 'ptt'
                  ? 'Listening to yourself. Hold your push-to-talk key to open the gate.'
                  : 'Listening to yourself: this is what friends hear'
                : 'Mic level'}
            </span>
            {state === 'opening' && <Loader2 className="size-4 animate-spin text-muted-foreground" />}
          </div>
          <LevelMeter level={level} />
        </div>
        <Row
          title="Hear yourself"
          description={
            inSpace
              ? 'Through the call’s own chain, so you hear what is being sent right now.'
              : 'Through noise suppression, voice focus and the gate you would use in a space.'
          }
        >
          <Button variant={state === 'monitoring' ? 'default' : 'outline'} onClick={toggle} disabled={state === 'opening'}>
            {state === 'monitoring' ? <Square /> : <Mic />}
            {state === 'monitoring' ? 'Stop' : 'Start'}
          </Button>
        </Row>
      </Group>
      <Note tone={state === 'monitoring' ? 'warn' : 'muted'}>{monitorWarning(state === 'monitoring' ? delay : undefined)}</Note>
      {error && (
        <p role="alert" className="px-1 text-[13px] text-destructive">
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
        setError(err instanceof LabError ? err.message : 'The recording failed. Try again.')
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
  const summary = [kindName, variant.filter ? 'voice filter' : null, variant.gate ? 'gate' : null].filter(Boolean).join(' + ')
  const rendering = player.rendering
  const shown = playing ? progress : 0

  return (
    <div className="grid gap-2.5">
      <Group title="Compare">
        <Row
          title={recording ? `Recording… ${Math.max(0, Math.ceil((RECORD_MS - elapsed) / 1000))} s left` : `Record ${RECORD_MS / 1000} s`}
          description={
            inSpace
              ? 'Talk normally. Your friends can hear you while you record; the call keeps running.'
              : 'Talk as you would in a game. The raw mic is captured once, before any filter.'
          }
        >
          <Button variant={recording ? 'default' : 'outline'} onClick={record}>
            {recording ? <Square /> : <Mic />}
            {recording ? 'Cancel' : lab.clips.length > 0 ? 'Record again' : 'Record'}
          </Button>
        </Row>
        {recording && (
          <div className="grid gap-3 px-4 py-3.5">
            <LevelMeter level={level} />
          </div>
        )}

        {clip && (
          <>
            <div className="grid gap-2.5 px-4 py-3.5">
              {lab.clips.length > 1 && (
                <Segmented
                  label="Recordings"
                  labelHidden
                  value={String(clip.id)}
                  options={lab.clips.map((c) => ({ value: String(c.id), label: c.label || 'Untitled' }))}
                  onChange={(id) => selectClip(Number(id))}
                />
              )}
              <div className="flex items-center gap-2">
                <Input
                  aria-label="Recording name"
                  value={clip.label}
                  maxLength={24}
                  placeholder="Where is this? Home, Club…"
                  onChange={(e) => renameClip(clip.id, e.target.value)}
                  className="h-9 text-sm"
                />
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Delete ${clip.label || 'this recording'}`}
                  onClick={() => removeClip(clip.id)}
                >
                  <Trash2 />
                </Button>
              </div>
              <p className="text-[13px] leading-snug text-muted-foreground">
                {`${clip.seconds} s of your raw mic${clip.echoCancellation ? ', echo cancellation on' : ', echo cancellation off'}. `}
                {lab.clips.length >= MAX_CLIPS ? 'Recording again replaces the oldest.' : 'Record again somewhere else to compare places.'}
              </p>
            </div>

            <div className="grid gap-2 px-4 py-3.5">
              <div
                role="group"
                aria-label="Play this recording through"
                className="grid grid-cols-2 gap-0.5 rounded-[10px] bg-muted p-0.5 sm:grid-cols-4"
              >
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
                      className={cn(
                        'relative grid min-w-0 cursor-pointer gap-0.5 rounded-[8px] px-2.5 py-2 text-left outline-none transition-[background-color,color,box-shadow] duration-150 ease-out focus-visible:ring-2 focus-visible:ring-ring/40 disabled:cursor-not-allowed disabled:opacity-50',
                        selected ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground',
                      )}
                    >
                      <span className="flex items-center justify-between gap-1">
                        <span className="truncate text-[13px] font-medium">{label}</span>
                        {selected && rendering ? (
                          <Loader2 className="size-3.5 shrink-0 animate-spin" />
                        ) : selected && active ? (
                          <Square className="size-3 shrink-0 fill-current" />
                        ) : (
                          <Play className="size-3 shrink-0 fill-current opacity-60" />
                        )}
                      </span>
                      <span className="text-xs tabular-nums text-muted-foreground">
                        {unavailable ? 'only live' : chipLatency(kind)}
                      </span>
                    </button>
                  )
                })}
              </div>
              <div
                role="progressbar"
                aria-label="Playback position"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(shown * 100)}
                className="relative h-1 w-full overflow-hidden rounded-full bg-foreground/10"
              >
                <div className="h-full origin-left rounded-full bg-foreground" style={{ transform: `scaleX(${shown})` }} />
              </div>
              {browserMissing && (
                <p className="text-[13px] leading-snug text-muted-foreground">
                  Your browser would not capture a second, filtered copy, and its filter cannot be replayed afterwards. Pick Browser in Noise and use Hear yourself to judge it.
                </p>
              )}
            </div>
          </>
        )}
      </Group>

      {!clip && !recording && (
        <Note>
          Record once at home and once at the club, then switch between the options to hear which one holds up. The
          recordings stay on this device, in memory only.
        </Note>
      )}
      {(error || player.error) && (
        <p role="alert" className="px-1 text-[13px] text-destructive">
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
              description={`Silences you between words at your threshold. ${
                look > 0 ? `Adds ${look} ms of look-ahead.` : 'Instant gate: no added delay.'
              }`}
              checked={variant.gate}
              onChange={(checked) => toggleExtra({ gate: checked })}
            />
          </Group>

          <Group title="Keep it">
            <Row
              title={summary}
              description={
                variant.kind === 'browser'
                  ? `Browser filter: no delay we can measure${variant.gate ? `, ${ms(latency.gateMs)} gate` : ''}.`
                  : latency.totalMs > 0
                    ? `Adds ${ms(latency.totalMs)}${
                        latency.suppressionMs > 0 && latency.gateMs > 0
                          ? `: ${ms(latency.suppressionMs)} noise, ${ms(latency.gateMs)} gate`
                          : ''
                      }.`
                    : 'No added delay.'
              }
            >
              <Button disabled={inUse} onClick={() => (updateSettings(applyVariant(variant)), labStore.patch({ kind: null, filter: null, gate: null }))}>
                {inUse ? 'In use' : 'Use this'}
              </Button>
            </Row>
          </Group>
        </>
      )}
    </div>
  )
}
