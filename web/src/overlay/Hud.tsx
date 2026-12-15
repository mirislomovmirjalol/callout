import {
  CircleHelp,
  Ghost,
  HeadphoneOff,
  Headphones,
  LayoutDashboard,
  Mic,
  MicOff,
  PanelTop,
  Rows3,
  SunMoon,
  type LucideIcon,
} from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { toggleDeafen, toggleMute } from '@/lib/session'
import { ROUTE_LABEL, type LinkType } from '@/lib/stats'
import { useStore } from '@/lib/store'
import { cn } from '@/lib/utils'
import { OVERLAY_CSS } from './css'
import { peerLevels, selfLevel, useAppDark, useHudModel, useTicker, type HudModel, type HudPerson } from './model'
import { markTipSeen, overlayPrefs, tipSeen, updateOverlayPrefs, type OverlayDensity } from './prefs'

// The HUD never imports the app's roster components (they change under it) and never uses Motion or Radix
// portals: the PiP window is a separate document, so everything here is plain markup + CSS transitions.

type Mode = 'strip' | 'list'
type RowState = 'live' | 'recent' | 'idle'

const LEVEL_INTERVAL_MS = 50 // 20 fps cap for the level visuals

// ---- small pieces ------------------------------------------------------------------------------------------

function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean)
  if (words.length === 0) return '?'
  if (words.length === 1) return Array.from(words[0]).slice(0, 2).join('').toUpperCase()
  return (Array.from(words[0])[0] + Array.from(words[words.length - 1])[0]).toUpperCase()
}

/** Same thresholds as the roster: comfortable under 80 ms, noticeable past 150 ms. */
function delayTone(ms: number): 'ok' | 'warn' | 'bad' {
  return ms < 80 ? 'ok' : ms < 150 ? 'warn' : 'bad'
}
const toneText = { ok: 'text-ok', warn: 'text-warn', bad: 'text-bad' } as const

function Avatar({ name, size, away, you }: { name: string; size: number; away?: boolean; you?: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'hud-avatar relative grid shrink-0 place-items-center rounded-full bg-avatar font-semibold text-avatar-foreground transition-[background-color,color,opacity] duration-150',
        away && 'opacity-50',
        you && 'ring-1 ring-current/25',
      )}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.38) }}
    >
      {initials(name)}
      <span className="hud-halo absolute -inset-[3px] rounded-full border-2 border-current" />
    </span>
  )
}

function DelayChip({ ms }: { ms: number | null }) {
  if (ms === null) {
    return (
      <span className="text-[11px] leading-4 tabular-nums opacity-45" title="Delay not measured yet">
        –
      </span>
    )
  }
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-md bg-current/12 px-1.5 py-px text-[11px] leading-4 font-semibold tabular-nums',
        toneText[delayTone(ms)],
      )}
      title="Estimated delay from their mouth to your ear"
    >
      <span aria-hidden="true">≈&nbsp;</span>
      <span className="sr-only">About </span>
      {ms}&nbsp;ms
    </span>
  )
}

const routeHint: Record<LinkType, string> = {
  lan: 'Voice stays on your local network',
  direct: 'Voice goes straight to them over the internet',
  relay: 'Voice goes through a relay server, a little slower',
}

function RouteTag({ route }: { route: LinkType }) {
  return (
    <span
      title={routeHint[route]}
      className={cn(
        'inline-flex items-center rounded border border-current/30 px-1 text-[9.5px] leading-[14px] font-semibold tracking-[0.05em] uppercase',
        route === 'relay' ? 'text-warn' : route === 'direct' ? 'opacity-60' : '',
      )}
    >
      {ROUTE_LABEL[route]}
    </span>
  )
}

function IconButton({
  icon: Icon,
  label,
  pressed,
  danger,
  onClick,
  size = 28,
}: {
  icon: LucideIcon
  label: string
  pressed?: boolean
  /** Pressed means "bad state" (muted, deafened): paint it red. */
  danger?: boolean
  onClick: () => void
  size?: number
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={pressed}
      onClick={onClick}
      style={{ width: size, height: size }}
      className={cn(
        'grid shrink-0 cursor-pointer place-items-center rounded-full outline-none transition-[background-color,transform] duration-150 focus-visible:ring-2 focus-visible:ring-current/50 active:scale-95',
        pressed && danger ? 'bg-bad text-white' : pressed ? 'bg-current/25' : 'bg-current/12 hover:bg-current/20',
      )}
    >
      <Icon style={{ width: size * 0.5, height: size * 0.5 }} />
    </button>
  )
}

/** The speaking state of a row; "recent" starts a slow fade that shows who spoke last. */
function useRowState(live: boolean): RowState {
  const spoke = useRef(false)
  if (live) spoke.current = true
  return live ? 'live' : spoke.current ? 'recent' : 'idle'
}

const isLive = (p: HudPerson) => p.speaking && !p.muted && !p.deafened && !p.localMuted

function SilencedIcons({ person }: { person: Pick<HudPerson, 'muted' | 'deafened' | 'localMuted'> }) {
  if (person.deafened) return <HeadphoneOff className="size-3 shrink-0 text-bad" aria-label="Deafened" role="img" />
  if (person.muted) return <MicOff className="size-3 shrink-0 text-bad" aria-label="Muted" role="img" />
  if (person.localMuted) return <span className="shrink-0 text-[9.5px] font-semibold uppercase opacity-60">hushed</span>
  return null
}

// ---- rows: list --------------------------------------------------------------------------------------------

function PersonRow({ person }: { person: HudPerson }) {
  const state = useRowState(isLive(person))
  return (
    <li data-state={state} data-lvl-id={person.id} className="hud-row flex h-10 shrink-0 items-center gap-2 rounded-lg px-2">
      <Avatar name={person.name} size={28} away={person.away && state !== 'live'} />
      <span className="flex min-w-0 flex-1 items-center gap-1.5">
        <span className="truncate text-[13.5px] font-medium tracking-[-0.01em]">{person.name}</span>
        <SilencedIcons person={person} />
        {state === 'live' && <span className="sr-only">speaking</span>}
      </span>
      <span className="flex w-12 shrink-0 justify-end">{person.route && <RouteTag route={person.route} />}</span>
      <span className="flex w-[3.9rem] shrink-0 justify-end">
        <DelayChip ms={person.delayMs} />
      </span>
      <i className="hud-lvl" />
    </li>
  )
}

function selfState(m: HudModel): { label: string; tone: 'bad' | 'on' | 'idle' } {
  if (m.deafened) return { label: 'Deafened', tone: 'bad' }
  if (m.muted) return { label: 'Muted', tone: 'bad' }
  if (m.transmitting) return { label: 'Transmitting', tone: 'on' }
  return { label: 'Mic ready', tone: 'idle' }
}

function SelfDot({ show }: { show: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full bg-current ring-2 ring-background transition-[opacity,transform] duration-150',
        show ? 'scale-100 opacity-100' : 'scale-50 opacity-0',
      )}
    />
  )
}

function SelfButtons({ m, size }: { m: HudModel; size: number }) {
  return (
    <>
      <IconButton icon={m.muted ? MicOff : Mic} label={m.muted ? 'Unmute (M)' : 'Mute (M)'} pressed={m.muted} danger onClick={toggleMute} size={size} />
      <IconButton
        icon={m.deafened ? HeadphoneOff : Headphones}
        label={m.deafened ? 'Undeafen (D)' : 'Deafen (D)'}
        pressed={m.deafened}
        danger
        onClick={toggleDeafen}
        size={size}
      />
    </>
  )
}

const stateTone = (tone: 'bad' | 'on' | 'idle') => (tone === 'bad' ? 'text-bad' : tone === 'idle' ? 'opacity-55' : 'opacity-80')

function SelfRow({ m }: { m: HudModel }) {
  const state = useRowState(m.localSpeaking && !m.muted && !m.deafened)
  const { label, tone } = selfState(m)
  return (
    <div data-state={state} data-lvl-id="self" className="hud-row mx-1.5 flex h-11 shrink-0 items-center gap-2 rounded-lg px-1.5">
      <span className="relative shrink-0">
        <Avatar name={m.name || 'You'} size={30} you />
        <SelfDot show={m.transmitting && !m.muted && !m.deafened && state !== 'live'} />
      </span>
      <span className="min-w-0 flex-1 leading-tight">
        <span className="flex items-center gap-1.5">
          <span className="truncate text-[13.5px] font-medium tracking-[-0.01em]">{m.name || 'You'}</span>
          <span className="shrink-0 text-[9.5px] font-semibold tracking-[0.05em] uppercase opacity-50">you</span>
        </span>
        <span className={cn('block truncate text-[11px] font-medium', stateTone(tone))}>{label}</span>
      </span>
      <SelfButtons m={m} size={28} />
      <i className="hud-lvl" />
    </div>
  )
}

// ---- rows: strip -------------------------------------------------------------------------------------------

function PersonPill({ person }: { person: HudPerson }) {
  const state = useRowState(isLive(person))
  return (
    <li data-state={state} data-lvl-id={person.id} className="hud-row flex h-11 max-w-[11rem] shrink-0 items-center gap-2 rounded-full py-1 pr-3.5 pl-1">
      <Avatar name={person.name} size={34} away={person.away && state !== 'live'} />
      <span className="min-w-0 leading-tight">
        <span className="flex items-center gap-1">
          <span className="truncate text-[12.5px] font-medium tracking-[-0.01em]">{person.name}</span>
          <SilencedIcons person={person} />
        </span>
        <span className="mt-0.5 flex items-center gap-1.5">
          <DelayChip ms={person.delayMs} />
          {person.route && <RouteTag route={person.route} />}
        </span>
      </span>
      <i className="hud-lvl" />
    </li>
  )
}

function SelfPill({ m }: { m: HudModel }) {
  const state = useRowState(m.localSpeaking && !m.muted && !m.deafened)
  const { label, tone } = selfState(m)
  return (
    <div data-state={state} data-lvl-id="self" className="hud-row flex h-11 shrink-0 items-center gap-2 rounded-full py-1 pr-1.5 pl-1">
      <span className="relative shrink-0">
        <Avatar name={m.name || 'You'} size={34} you />
        <SelfDot show={m.transmitting && !m.muted && !m.deafened && state !== 'live'} />
      </span>
      <span className="min-w-0 leading-tight">
        <span className="block max-w-24 truncate text-[12.5px] font-medium tracking-[-0.01em]">{m.name || 'You'}</span>
        <span className={cn('mt-0.5 block text-[10.5px] font-medium', stateTone(tone))}>{label}</span>
      </span>
      <SelfButtons m={m} size={26} />
      <i className="hud-lvl" />
    </div>
  )
}

// ---- header and controls -----------------------------------------------------------------------------------

function ConnectionDot({ m }: { m: HudModel }) {
  const status = m.phase === 'joining' ? 'connecting' : m.socket
  const tone = status === 'open' ? 'bg-ok' : status === 'closed' ? 'bg-bad' : 'bg-warn'
  const text = status === 'open' ? 'Connected' : status === 'closed' ? 'Disconnected' : 'Reconnecting'
  return <span role="img" aria-label={text} title={text} className={cn('size-2 shrink-0 rounded-full', tone, status !== 'open' && status !== 'closed' && 'hud-pulse')} />
}

const DENSITY_CYCLE: OverlayDensity[] = ['auto', 'strip', 'list']
const DENSITY_ICON: Record<OverlayDensity, LucideIcon> = { auto: LayoutDashboard, strip: PanelTop, list: Rows3 }
const DENSITY_NAME: Record<OverlayDensity, string> = { auto: 'Auto', strip: 'Strip', list: 'List' }

function Controls({ size, tipOpen, onTip }: { size: number; tipOpen: boolean; onTip: () => void }) {
  const prefs = useStore(overlayPrefs, (s) => s)
  const next = DENSITY_CYCLE[(DENSITY_CYCLE.indexOf(prefs.density) + 1) % DENSITY_CYCLE.length]
  return (
    <div className="flex shrink-0 items-center gap-1">
      <IconButton
        size={size}
        icon={DENSITY_ICON[prefs.density]}
        label={`Layout: ${DENSITY_NAME[prefs.density]}. Switch to ${DENSITY_NAME[next]}`}
        onClick={() => updateOverlayPrefs({ density: next })}
      />
      <IconButton
        size={size}
        icon={prefs.theme === 'stealth' ? Ghost : SunMoon}
        pressed={prefs.theme === 'stealth'}
        label={prefs.theme === 'stealth' ? 'Stealth look is on. Match the app instead' : 'Switch to the dark stealth look'}
        onClick={() => updateOverlayPrefs({ theme: prefs.theme === 'stealth' ? 'app' : 'stealth' })}
      />
      <IconButton size={size} icon={CircleHelp} pressed={tipOpen} label="Tips" onClick={onTip} />
    </div>
  )
}

/** The channel name, swapped for the join/leave/move ticker for three seconds. */
function Headline({ m, win, className }: { m: HudModel; win: Window; className?: string }) {
  const ticker = useTicker(win)
  return (
    <span className={cn('relative min-w-0 flex-1', className)}>
      <span className={cn('hud-yield block truncate text-[12.5px] font-semibold tracking-[-0.01em]', ticker.show && 'opacity-0')} aria-hidden={ticker.show}>
        {m.phase === 'room' ? m.channelName : 'Callout'}
      </span>
      <span
        role="status"
        className={cn('hud-ticker absolute inset-0 truncate text-[12px] leading-[inherit] font-medium opacity-0', ticker.show && 'opacity-90')}
      >
        {ticker.text}
      </span>
    </span>
  )
}

function Tip({ onClose }: { onClose: () => void }) {
  return (
    <div role="dialog" aria-label="Overlay tips" className="hud-scroll absolute inset-0 z-20 overflow-y-auto bg-background p-3">
      <p className="text-[13px] font-semibold tracking-[-0.01em]">Keep it on top of CS2</p>
      <p className="mt-1 text-[11.5px] leading-snug opacity-75">
        Set CS2 → Settings → Video → Display Mode to <b>Fullscreen Windowed</b> so the overlay stays on top. Drag it to any
        corner; Chrome remembers its size.
      </p>
      <p className="mt-1.5 text-[11.5px] leading-snug opacity-75">
        Clicking the overlay briefly focuses Chrome, so use the <kbd className="rounded bg-current/15 px-1 font-semibold">M</kbd>{' '}
        and <kbd className="rounded bg-current/15 px-1 font-semibold">D</kbd> hotkeys or push-to-talk instead.
      </p>
      <button
        type="button"
        onClick={onClose}
        className="mt-2.5 cursor-pointer rounded-full bg-foreground px-3 py-1 text-[11.5px] font-semibold text-background outline-none focus-visible:ring-2 focus-visible:ring-current/50"
      >
        Got it
      </button>
    </div>
  )
}

// ---- the HUD -----------------------------------------------------------------------------------------------

function useBoxSize(ref: React.RefObject<HTMLElement | null>) {
  const [size, setSize] = useState({ w: 0, h: 0 })
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    // The observer must come from the element's own window: in a PiP window that is not the opener's.
    const view = el.ownerDocument.defaultView ?? window
    const read = () => setSize((s) => (s.w === el.clientWidth && s.h === el.clientHeight ? s : { w: el.clientWidth, h: el.clientHeight }))
    read()
    const ro = new view.ResizeObserver(read)
    ro.observe(el)
    return () => ro.disconnect()
  }, [ref])
  return size
}

/** Writes `--lvl` onto the speaking rows at <= 20 fps, on the PiP window's own rAF. No React involved. */
function useLevelLoop(root: React.RefObject<HTMLElement | null>, win: Window) {
  useEffect(() => {
    const last = new Map<string, number>()
    let raf = 0
    let prev = 0
    const tick = (t: number) => {
      raf = win.requestAnimationFrame(tick)
      if (t - prev < LEVEL_INTERVAL_MS) return
      prev = t
      const el = root.current
      if (!el) return
      const peers = peerLevels()
      el.querySelectorAll<HTMLElement>('[data-lvl-id]').forEach((row) => {
        const id = row.dataset.lvlId ?? ''
        const v = id === 'self' ? selfLevel() : (peers.get(id) ?? 0)
        if (last.get(id) === v) return
        last.set(id, v)
        row.style.setProperty('--lvl', v.toFixed(2))
      })
    }
    raf = win.requestAnimationFrame(tick)
    return () => win.cancelAnimationFrame(raf)
  }, [root, win])
}

/** M and D work inside the PiP window itself (the app's hotkeys listen on the opener's window only). */
function useOverlayHotkeys(win: Window) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return
      const key = e.key.toLowerCase()
      if (key === 'm') toggleMute()
      else if (key === 'd') toggleDeafen()
      else return
      e.preventDefault()
    }
    win.addEventListener('keydown', onKey)
    return () => win.removeEventListener('keydown', onKey)
  }, [win])
}

export interface HudProps {
  /** The window the HUD lives in. Defaults to the current window (preview harness). */
  win?: Window
}

export function Hud({ win: winProp }: HudProps) {
  const win = winProp ?? window
  const rootRef = useRef<HTMLDivElement>(null)
  const { w, h } = useBoxSize(rootRef)
  const prefs = useStore(overlayPrefs, (s) => s)
  const appDark = useAppDark()
  const m = useHudModel()

  const mode: Mode = prefs.density === 'auto' ? (h > 0 && (w / h >= 3 || h < 92) ? 'strip' : 'list') : prefs.density
  const themeClass = prefs.theme === 'stealth' ? 'dark stealth' : appDark ? 'dark' : ''

  // Mirror the theme class on the PiP document's <html> too, for its scrollbars and any native chrome.
  useEffect(() => {
    const doc = win.document
    if (doc === document) return
    doc.documentElement.className = themeClass.replace('stealth', '').trim()
    doc.documentElement.style.colorScheme = themeClass.includes('dark') ? 'dark' : 'light'
  }, [win, themeClass])

  useLevelLoop(rootRef, win)
  useOverlayHotkeys(win)

  // First-run tip: shown once, inside the overlay (the user is in the game, not on the page).
  const [tipOpen, setTipOpen] = useState(false)
  const autoTip = useRef(false)
  useEffect(() => {
    if (autoTip.current || h === 0 || mode !== 'list' || h < 150 || tipSeen()) return
    autoTip.current = true
    markTipSeen()
    setTipOpen(true)
  }, [h, mode])

  // Keep whoever is speaking in view when the roster is longer than the window.
  const speakingKey = m.people.filter(isLive).map((p) => p.id).join(',')
  useEffect(() => {
    const id = speakingKey.split(',')[0]
    if (!id) return
    rootRef.current?.querySelector<HTMLElement>(`[data-lvl-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [speakingKey])

  const inRoom = m.phase === 'room'
  const tipToggle = () => setTipOpen((v) => !v)
  const emptyText = 'Join a channel in Callout and everyone shows up here.'

  return (
    <div
      ref={rootRef}
      data-mode={mode}
      className={cn('hud-root relative flex h-full w-full flex-col overflow-hidden bg-background text-foreground', themeClass)}
    >
      <style>{OVERLAY_CSS}</style>

      {mode === 'list' ? (
        <>
          <header className="flex h-9 shrink-0 items-center gap-2 px-3">
            <ConnectionDot m={m} />
            <Headline m={m} win={win} className="leading-9" />
            {inRoom && <span className="shrink-0 text-[11px] font-medium tabular-nums opacity-50">{m.people.length + 1}</span>}
            <Controls size={22} tipOpen={tipOpen} onTip={tipToggle} />
          </header>
          {inRoom ? (
            <>
              <SelfRow m={m} />
              <ul className="hud-scroll mt-0.5 flex min-h-0 flex-1 flex-col overflow-y-auto px-1.5 pb-1.5">
                {m.people.map((p) => (
                  <PersonRow key={p.id} person={p} />
                ))}
                {m.people.length === 0 && <li className="px-2 py-2 text-[12px] opacity-50">Quiet in here.</li>}
              </ul>
            </>
          ) : (
            <p className="px-3 pt-2 text-[12px] opacity-55">{emptyText}</p>
          )}
        </>
      ) : (
        <div className="flex h-full min-h-0 items-center gap-2 px-2">
          <div className="flex w-[7.5rem] shrink-0 items-center gap-1.5 pl-1">
            <ConnectionDot m={m} />
            <Headline m={m} win={win} className="leading-5" />
          </div>
          {inRoom ? (
            <>
              <SelfPill m={m} />
              <span aria-hidden="true" className="h-6 w-px shrink-0 bg-current/15" />
              <ul className="hud-scroll flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
                {m.people.map((p) => (
                  <PersonPill key={p.id} person={p} />
                ))}
                {m.people.length === 0 && <li className="px-2 text-[12px] opacity-50">Quiet in here.</li>}
              </ul>
            </>
          ) : (
            <p className="min-w-0 flex-1 truncate text-[12px] opacity-55">{emptyText}</p>
          )}
          <Controls size={22} tipOpen={tipOpen} onTip={tipToggle} />
        </div>
      )}

      {tipOpen && (
        <Tip
          onClose={() => {
            markTipSeen()
            setTipOpen(false)
          }}
        />
      )}
    </div>
  )
}
