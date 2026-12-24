/**
 * Mic watch, the live part of the mic doctor: while you are in a call it reads a few numbers about your mic every
 * 50 ms (levels only, never audio), and the pure analyzer decides if one thing is wrong. At most one issue is
 * shown, after a delay, and never while you are speaking. The numbers live in memory and are never sent.
 */
import type { GateReport } from './audio'
import { MicWatcher, WatchArbiter, type Finding, type Frame, type WatchContext, type WatchKind, type WatchText, FRAME_MS, describe, SNOOZE_AFTER_FIX_MS } from './mic-watch-core'
import { getEngine, getRemoteLevels, restartMic, sessionStore } from '@/lib/call/session'
import { settingsStore, updateSettings, type Settings } from '@/lib/app/settings'
import { createStore } from '@/lib/app/store'

export interface WatchState {
  issue: WatchText | null
}

export const watchStore = createStore<WatchState>({ issue: null })

/** "Not now": the same issue stays away this long. */
const DISMISS_MS = 10 * 60_000
/** Judging is cheaper than sampling: once every 250 ms. */
const JUDGE_EVERY = 5
const FFT = 2048
const CLIP = 0.985

let watcher = new MicWatcher()
let arbiter = new WatchArbiter()
let timer: number | undefined
let users = 0
let tick = 0
let lastTickAt = 0
let tapped: MediaStream | null = null
let rawNode: MediaStreamAudioSourceNode | null = null
let rawAn: AnalyserNode | null = null
let procAn: AnalyserNode | null = null
let procFrom: AudioNode | null = null
let buf = new Float32Array(FFT)
let speaking = false
let spokeThisWindow = false
let unGate: (() => void) | null = null
let devices: WatchContext['devices'] = []
let unDevices: (() => void) | null = null
let found = new Map<WatchKind, Finding>()

const dbOf = (x: number) => (x > 1e-9 ? 20 * Math.log10(x) : -180)

function detach() {
  rawNode?.disconnect()
  rawAn?.disconnect()
  if (procFrom && procAn) {
    try {
      procFrom.disconnect(procAn)
    } catch {
      /* already gone with its context */
    }
  }
  rawNode = rawAn = procAn = procFrom = null
  tapped = null
  unGate?.()
  unGate = null
}

/** Connects the two analysers to the engine; false while there is no live mic. */
function attach(): boolean {
  const engine = getEngine()
  const tap = engine?.micTap()
  if (!engine || !tap) return false
  if (tap.stream === tapped && rawAn && procAn) return true
  detach()
  try {
    tapped = tap.stream
    rawNode = engine.ctx.createMediaStreamSource(tap.stream)
    rawAn = engine.ctx.createAnalyser()
    rawAn.fftSize = FFT
    rawAn.smoothingTimeConstant = 0
    rawNode.connect(rawAn)
    procAn = engine.ctx.createAnalyser()
    procAn.fftSize = FFT
    procAn.smoothingTimeConstant = 0
    procFrom = engine.preGateNode
    procFrom.connect(procAn)
    unGate = engine.addGateListener((r: GateReport) => {
      speaking = r.speaking
      if (r.speaking) spokeThisWindow = true
    })
    // Old frames describe another mic.
    watcher.reset()
    return true
  } catch {
    detach()
    return false
  }
}

function measure(an: AnalyserNode): { peak: number; rms: number; clipped: number } {
  if (buf.length !== an.fftSize) buf = new Float32Array(an.fftSize)
  an.getFloatTimeDomainData(buf as Float32Array<ArrayBuffer>)
  let peak = 0
  let sq = 0
  let clipped = 0
  for (let i = 0; i < buf.length; i++) {
    const v = Math.abs(buf[i])
    if (v > peak) peak = v
    if (v >= CLIP) clipped++
    sq += v * v
  }
  return { peak, rms: Math.sqrt(sq / buf.length), clipped }
}

function context(live: boolean): WatchContext {
  const s = settingsStore.get()
  const track = tapped?.getAudioTracks()[0]
  const names: Record<string, string> = {}
  for (const p of sessionStore.get().peers) names[p.id] = p.name
  return {
    micGainDb: s.micGainDb,
    micAuto: s.micAuto,
    echoCancellation: s.echoCancellation,
    suppression: s.suppression,
    micId: s.micId,
    trackLive: live && track?.readyState === 'live',
    trackMuted: track?.muted ?? false,
    trackLabel: track?.label ?? '',
    devices,
    names,
  }
}

async function listDevices() {
  try {
    const all = await navigator.mediaDevices.enumerateDevices()
    devices = all.filter((d) => d.kind === 'audioinput' && d.deviceId).map((d) => ({ id: d.deviceId, label: d.label }))
  } catch {
    devices = []
  }
}

function sample() {
  const now = performance.now()
  // A hidden tab runs this timer about once a second: the frames would lie about time, so wait.
  const late = lastTickAt && now - lastTickAt > 4 * FRAME_MS
  lastTickAt = now
  const { phase, muted, deafened } = sessionStore.get()
  if (phase !== 'room' || document.hidden) {
    if (watchStore.get().issue) watchStore.set({ issue: null })
    return
  }
  const live = attach()
  if (late) watcher.reset()
  // Muted people are not talking: nothing to judge, nothing to show.
  if (muted || deafened || !rawAn || !procAn) {
    if (watchStore.get().issue) {
      arbiter = new WatchArbiter()
      watchStore.set({ issue: null })
    }
    return
  }
  const raw = measure(rawAn)
  const proc = measure(procAn)
  const levels = getRemoteLevels()
  const remote: Record<string, number> = {}
  for (const [id, level] of Object.entries(levels)) remote[id] = dbOf(level)
  const frame: Frame = { t: now, peak: raw.peak, rmsDb: dbOf(raw.rms), clipped: raw.clipped, procDb: dbOf(proc.rms), speaking, remote }
  watcher.push(frame)

  if (++tick % JUDGE_EVERY) return
  const ctx = context(live)
  const speakingNow = spokeThisWindow || speaking
  spokeThisWindow = false
  found = watcher.assess(ctx)
  const kind = arbiter.update(now, found, speakingNow)
  const shown = watchStore.get().issue
  if (!kind) {
    if (shown) watchStore.set({ issue: null })
  } else if (shown?.kind !== kind) {
    watchStore.set({ issue: describe(kind, ctx, who(kind)) })
  }
}

function who(kind: WatchKind): string[] {
  const names = sessionStore.get().peers
  const ids = found.get(kind)?.who
  return (ids ?? []).map((id) => names.find((p) => p.id === id)?.name ?? 'Someone')
}

/** Starts watching while at least one view wants it. Returns the stop function. */
export function startMicWatch(): () => void {
  users++
  if (users === 1) {
    watcher = new MicWatcher()
    arbiter = new WatchArbiter()
    tick = 0
    lastTickAt = 0
    void listDevices()
    const onChange = () => void listDevices()
    navigator.mediaDevices?.addEventListener?.('devicechange', onChange)
    unDevices = () => navigator.mediaDevices?.removeEventListener?.('devicechange', onChange)
    timer = window.setInterval(sample, FRAME_MS)
  }
  let stopped = false
  return () => {
    if (stopped) return
    stopped = true
    if (--users > 0) return
    window.clearInterval(timer)
    timer = undefined
    unDevices?.()
    unDevices = null
    detach()
    watchStore.set({ issue: null })
  }
}

/** The one-click fix of the shown issue. It counts as the user acting, so the row may change at once. */
export function applyWatchFix() {
  const issue = watchStore.get().issue
  if (!issue?.fix) return
  const fix = issue.fix
  if (fix.type === 'settings') updateSettings(fix.patch as Partial<Settings>)
  else if (fix.type === 'restart-mic') void restartMic()
  arbiter.snooze(issue.kind, performance.now(), fix.type === 'snooze' ? DISMISS_MS : SNOOZE_AFTER_FIX_MS)
  watcher.reset()
  watchStore.set({ issue: null })
}

/** "Not now". */
export function dismissWatch() {
  const issue = watchStore.get().issue
  if (!issue) return
  arbiter.snooze(issue.kind, performance.now(), DISMISS_MS)
  watchStore.set({ issue: null })
}
