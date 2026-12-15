import { Loader2 } from 'lucide-react'
import { AnimatePresence, m } from 'motion/react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { LevelMeter, METER_MAX, METER_MIN } from '@/components/LevelMeter'
import { acquireEngine, InSpaceError, measureLevels, type EngineLease } from '@/components/test-engine'
import { Button } from '@/components/ui/button'
import { suggestMicGainDb, suggestThreshold, type LevelStats, type ThresholdSuggestion } from '@/lib/calibrate'
import { enter, EASE_OUT, exit } from '@/lib/motion'
import { updateSettings } from '@/lib/settings'
import { cn } from '@/lib/utils'

const QUIET_MS = 3000
const VOICE_MS = 4000

export interface ClubResult {
  silence: LevelStats
  voice: LevelStats
  suggestion: ThresholdSuggestion
  /** False when the voice pass never rose above the room. */
  heard: boolean
}

export type ClubChoice = 'voice' | 'ptt'

type Phase = 'idle' | 'starting' | 'quiet' | 'voice' | 'result' | 'error'

const fmt = (db: number) => `${Math.round(db)} dB`.replace('-', '−')
const frac = (db: number) => Math.min(1, Math.max(0, (db - METER_MIN) / (METER_MAX - METER_MIN)))
const pct = (db: number) => `${Math.min(100, Math.max(0, ((db - METER_MIN) / (METER_MAX - METER_MIN)) * 100))}%`

function micErrorText(err: unknown): string {
  const name = err instanceof DOMException ? err.name : ''
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'Microphone access is blocked. Allow it in your browser’s site settings, then try again.'
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'No microphone found. Plug one in and try again.'
  return 'The microphone could not be opened. Another app may be using it.'
}

function Track({ level, peak, label, value, tone }: { level: number; peak: number; label: string; value: string; tone: 'quiet' | 'voice' }) {
  return (
    <div className="grid gap-1.5">
      <div className="flex items-baseline justify-between text-[13px]">
        <span className="font-medium">{label}</span>
        <span className="text-muted-foreground tabular-nums">{value}</span>
      </div>
      <div className="relative h-2 overflow-hidden rounded-full bg-foreground/10">
        <m.div
          className="absolute inset-0 origin-left rounded-full bg-foreground/15"
          initial={{ scaleX: 0 }}
          animate={{ scaleX: frac(Math.max(peak, level)), transition: { duration: 0.5, ease: EASE_OUT } }}
        />
        <m.div
          className={cn('absolute inset-0 origin-left rounded-full', tone === 'voice' ? 'bg-foreground' : 'bg-foreground/40')}
          initial={{ scaleX: 0 }}
          animate={{ scaleX: frac(level), transition: { duration: 0.5, ease: EASE_OUT, delay: 0.05 } }}
        />
      </div>
    </div>
  )
}

/** Both measurements on one dB scale with the chosen gate drawn across them. */
function Chart({ result }: { result: ClubResult }) {
  const { silence, voice, suggestion } = result
  return (
    <figure
      className="relative grid gap-5 pt-6"
      aria-label={`Background ${fmt(silence.p95)}, your voice ${fmt(voice.p50)}, gate ${fmt(suggestion.threshold)}`}
    >
      <Track label="Background" level={silence.p95} peak={silence.max} value={fmt(silence.p95)} tone="quiet" />
      <Track label="Your voice" level={voice.p50} peak={voice.max} value={fmt(voice.p50)} tone="voice" />
      <m.div
        className="pointer-events-none absolute inset-y-0 w-0"
        style={{ left: pct(suggestion.threshold) }}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1, transition: { ...enter, delay: 0.35 } }}
      >
        <span className="absolute -top-0.5 left-1/2 -translate-x-1/2 rounded-full bg-foreground px-2 py-0.5 text-[11px] font-medium whitespace-nowrap text-background tabular-nums">
          Gate {fmt(suggestion.threshold)}
        </span>
        <span className="absolute top-5 bottom-0 left-0 w-px -translate-x-1/2 bg-foreground/60" />
      </m.div>
      <div className="-mt-3 flex justify-between text-[11px] text-muted-foreground tabular-nums" aria-hidden="true">
        <span>{fmt(METER_MIN)}</span>
        <span>{fmt(METER_MAX)}</span>
      </div>
    </figure>
  )
}

interface ClubCheckProps {
  /** Called after the user picks what to do with the result; the settings are already saved. */
  onFinish: (choice: ClubChoice, result: ClubResult) => void
  onSkip?: () => void
  className?: string
}

/**
 * The Club check: measure the room with you silent, then your voice, and place the gate between them.
 * Neighbours shouting at a PC club read as "background"; if they are nearly as loud as you,
 * a level gate cannot tell you apart and push-to-talk is the honest recommendation.
 */
export function ClubCheck({ onFinish, onSkip, className }: ClubCheckProps) {
  const [phase, setPhase] = useState<Phase>('idle')
  const [level, setLevel] = useState(-120)
  const [remaining, setRemaining] = useState(0)
  const [result, setResult] = useState<ClubResult | null>(null)
  const [error, setError] = useState('')
  const lease = useRef<EngineLease | null>(null)
  const run = useRef(0)

  const stop = useCallback(() => {
    run.current += 1
    lease.current?.release()
    lease.current = null
  }, [])

  useEffect(() => stop, [stop])

  const countdown = (ms: number, token: number) => {
    const end = performance.now() + ms
    setRemaining(Math.ceil(ms / 1000))
    const timer = window.setInterval(() => {
      if (token !== run.current) return window.clearInterval(timer)
      setRemaining(Math.max(0, Math.ceil((end - performance.now()) / 1000)))
      if (performance.now() >= end) window.clearInterval(timer)
    }, 150)
  }

  // Runs inside the click, so the AudioContext may start.
  const start = async () => {
    stop()
    const token = run.current
    setResult(null)
    setLevel(-120)
    setPhase('starting')
    let opened: EngineLease | null = null
    try {
      opened = await acquireEngine(setLevel)
    } catch (err) {
      // Inside a space the live meter stands in for an engine of our own.
      if (!(err instanceof InSpaceError)) {
        if (token !== run.current) return
        setError(micErrorText(err))
        setPhase('error')
        return
      }
    }
    if (token !== run.current) return opened?.release()
    lease.current = opened

    setPhase('quiet')
    countdown(QUIET_MS, token)
    const silence = await measureLevels(opened, QUIET_MS, { onLevel: setLevel })
    if (token !== run.current) return

    setPhase('voice')
    countdown(VOICE_MS, token)
    // Only the speech counts: pauses between words would drag the median down to the noise floor.
    const voice = await measureLevels(opened, VOICE_MS, { onLevel: setLevel, above: silence.p95 + 3 })
    if (token !== run.current) return

    stop()
    setResult({
      silence,
      voice,
      suggestion: suggestThreshold(silence, voice),
      heard: voice.max > silence.p95 + 3,
    })
    setPhase('result')
  }

  const finish = (choice: ClubChoice) => {
    if (!result) return
    // The measured voice also seeds the mic volume (Auto keeps refining it from there).
    const gain = result.heard ? { micGainDb: suggestMicGainDb(result.voice) } : {}
    if (choice === 'voice') updateSettings({ threshold: result.suggestion.threshold, transmitMode: 'voice', ...gain })
    else updateSettings({ transmitMode: 'ptt', ...gain })
    onFinish(choice, result)
  }

  const measuring = phase === 'quiet' || phase === 'voice'

  // quiet and voice share one panel, so the meter keeps running across them; only the words swap.
  const panel = measuring ? 'measuring' : phase === 'result' && result && !result.heard ? 'unheard' : phase

  return (
    <div className={cn('grid', className)}>
      <AnimatePresence mode="wait" initial={false}>
        <m.div
          key={panel}
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0, transition: enter }}
          exit={{ opacity: 0, transition: exit }}
          className="grid gap-6"
        >
      {phase === 'idle' && (
        <>
          <p className="text-[15px] leading-relaxed text-muted-foreground">
            About 10 seconds. Stay quiet, then talk. Callout sets your gate above the people around you.
          </p>
          <div className="grid gap-1">
            <Button size="lg" onClick={start} className="w-full">
              Start club check
            </Button>
            {onSkip && (
              <Button variant="ghost" onClick={onSkip}>
                Skip for now
              </Button>
            )}
          </div>
        </>
      )}

      {phase === 'starting' && (
        <p className="flex items-center gap-2 text-[15px] text-muted-foreground" role="status">
          <Loader2 className="size-4 animate-spin" /> Opening your microphone…
        </p>
      )}

      {phase === 'error' && (
        <>
          <p role="alert" className="rounded-[10px] border border-destructive/40 px-3.5 py-3 text-sm text-destructive">
            {error}
          </p>
          <Button size="lg" onClick={start} className="w-full">
            Try again
          </Button>
        </>
      )}

      {measuring && (
        <div className="grid gap-5" aria-live="polite">
          <div className="grid gap-2">
            <AnimatePresence mode="wait" initial={false}>
              <m.div
                key={phase}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1, transition: enter }}
                exit={{ opacity: 0, transition: { duration: 0.08 } }}
                className="grid gap-2"
              >
                <p className="text-[1.375rem] leading-tight font-semibold tracking-[-0.025em]">
                  {phase === 'quiet' ? 'Stay quiet' : 'Now say a callout'}
                  <span className="ml-2 text-muted-foreground tabular-nums">{remaining}s</span>
                </p>
                <p className="text-[15px] text-muted-foreground">
                  {phase === 'quiet'
                    ? 'Let the room be as loud as it is. Do not ask the neighbours to calm down.'
                    : 'Say it like you would in a round, over and over: “two long, one B, flash out.”'}
                </p>
              </m.div>
            </AnimatePresence>
          </div>
          <div className="grid gap-2">
            <LevelMeter level={level} />
            <div className="h-px overflow-hidden rounded-full bg-border">
              <div
                key={phase}
                className="h-full origin-left bg-foreground"
                style={{ animation: `fill ${phase === 'quiet' ? QUIET_MS : VOICE_MS}ms linear forwards` }}
              />
            </div>
          </div>
        </div>
      )}

      {phase === 'result' && result && (
        <div className="grid gap-6">
          {!result.heard ? (
            <>
              <div className="grid gap-1.5">
                <p className="text-[1.375rem] leading-tight font-semibold tracking-[-0.025em]">We did not hear you</p>
                <p className="text-[15px] text-muted-foreground">
                  Your voice never rose above the room. Check the microphone in Devices, speak up a little, and run it again.
                </p>
              </div>
              <Button size="lg" onClick={start} className="w-full">
                Try again
              </Button>
            </>
          ) : (
            <>
              <Chart result={result} />
              <div className="grid gap-1.5">
                <p className="flex items-baseline gap-2 text-[1.375rem] leading-tight font-semibold tracking-[-0.025em]">
                  <span className="tabular-nums">+{Math.round(result.suggestion.marginDb)} dB</span>
                  <span className="text-[15px] font-medium tracking-normal text-muted-foreground">margin</span>
                </p>
                <p className="text-[15px] text-muted-foreground">
                  {result.suggestion.ok
                    ? 'Your voice sits clearly above the room, so the gate can open for you and stay shut for the rest.'
                    : 'Voices around you are nearly as loud as yours. Move the mic to the corner of your mouth and run it again. Push-to-talk also works, but inside CS2 it needs the Callout PTT helper, a portable .exe that some club PCs won’t run.'}
                </p>
              </div>
              <div className="grid gap-1">
                {result.suggestion.ok ? (
                  <>
                    <Button size="lg" onClick={() => finish('voice')} className="w-full">
                      Use this gate
                    </Button>
                    <Button variant="ghost" onClick={() => finish('ptt')}>
                      Use push-to-talk instead
                    </Button>
                  </>
                ) : (
                  <>
                    <Button size="lg" onClick={() => finish('voice')} className="w-full">
                      Use a strict gate
                    </Button>
                    <Button variant="ghost" onClick={() => finish('ptt')}>
                      Use push-to-talk (needs the helper in-game)
                    </Button>
                  </>
                )}
                <Button variant="ghost" onClick={start}>
                  Run it again
                </Button>
              </div>
            </>
          )}
        </div>
      )}
        </m.div>
      </AnimatePresence>
    </div>
  )
}
