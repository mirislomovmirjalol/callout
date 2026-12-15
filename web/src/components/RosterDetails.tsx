import { Moon, RotateCcw, Star, Volume2, VolumeX } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { DelayChip } from '@/components/RosterRow'
import { Ticker } from '@/components/Ticker'
import { Slider } from '@/components/ui/slider'
import { sessionStore, setAway, setPriority, toggleLocalMute, toggleSoundMute, type PeerView } from '@/lib/session'
import { ROUTE_LABEL } from '@/lib/stats'
import { setVolume, useSetting } from '@/lib/settings'
import { useStore } from '@/lib/store'
import { sameFields, useSelect } from '@/lib/ui-store'
import { cn } from '@/lib/utils'

type PeerStats = Omit<PeerView, 'level'>

function connectionLabel(peer: PeerStats): string {
  if (peer.connectionState === 'connected' && peer.type) return ROUTE_LABEL[peer.type]
  if (peer.connectionState === 'disconnected' || peer.connectionState === 'failed') return 'Reconnecting…'
  return 'Connecting…'
}

/** Native playout latency is an assumed constant (it cannot be read from the page); the boost path is measured. */
function outputLabel(peer: PeerStats): string {
  if (peer.outputMs === null) return '–'
  return peer.playout === 'native' ? `≈ ${Math.round(peer.outputMs)} ms (assumed)` : `${Math.round(peer.outputMs)} ms`
}

const ms = (v: number | null, digits = 0) => (v === null ? '–' : `${v.toFixed(digits)} ms`)

interface ToggleChipProps {
  pressed: boolean
  onClick: () => void
  disabled?: boolean
  title: string
  children: React.ReactNode
}

function ToggleChip({ pressed, onClick, disabled, title, children }: ToggleChipProps) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      disabled={disabled}
      title={title}
      className={cn(
        'inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-control border px-3 text-[13px] font-medium transition-[background-color,color,border-color,transform] duration-150 ease-out active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-45',
        pressed
          ? 'border-foreground bg-foreground text-background'
          : 'border-input text-foreground hover:bg-background',
      )}
    >
      {children}
    </button>
  )
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-2">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="font-medium text-foreground tabular-nums">{value}</dd>
    </div>
  )
}

interface RemoteDetailsProps {
  id: string
  name: string
  localMuted: boolean
  soundMuted: boolean
  priority: boolean
}

/** The peer's stats without the audio level, so the open panel updates a couple of times a second, not ten. */
function usePeerStats(id: string): PeerStats | null {
  const peer = useSelect(
    sessionStore,
    (s): PeerStats | null => {
      const found = s.peers.find((p) => p.id === id)
      if (!found) return null
      const rest: Partial<PeerView> = { ...found }
      delete rest.level
      return rest as PeerStats
    },
    (a, b) => (a === null || b === null ? a === b : sameFields(a, b)),
  )
  return peer
}

/** Pointer drags stick to 100 % when they come within this many percent; the keyboard keeps its 5 % steps. */
const DETENT_PERCENT = 5

export function RemoteDetails({ id, name, localMuted, soundMuted, priority }: RemoteDetailsProps) {
  const peer = usePeerStats(id)
  const volume = useSetting('volumes')[name] ?? 100
  const dragging = useRef(false)
  useEffect(() => {
    const up = () => {
      dragging.current = false
    }
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
    return () => {
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
    }
  }, [])
  if (!peer) return null
  return (
    <>
      <div className="flex items-center gap-3">
        <div className="relative flex min-w-0 flex-1 items-center" onPointerDown={() => (dragging.current = true)}>
          {/* The 100 % detent: dragging snaps to it and the tick shows where it is (the track is 0..200 %). */}
          <span
            aria-hidden
            className="pointer-events-none absolute top-1/2 left-1/2 h-3 w-px -translate-x-1/2 -translate-y-1/2 bg-foreground/55"
          />
          <Slider
            aria-label={`Volume for ${name}`}
            min={0}
            max={200}
            step={5}
            value={[volume]}
            onValueChange={([next]) =>
              setVolume(name, dragging.current && Math.abs(next - 100) <= DETENT_PERCENT ? 100 : next)
            }
            onDoubleClick={() => setVolume(name, 100)}
          />
        </div>
        <button
          type="button"
          onClick={() => setVolume(name, 100)}
          title="Reset to 100%"
          className="w-11 shrink-0 cursor-pointer rounded-md text-right text-xs text-muted-foreground tabular-nums transition-colors duration-150 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:outline-none"
        >
          <Ticker value={volume} />%
        </button>
      </div>
      {volume > 100 && (
        <div className="-mt-2 flex items-start justify-between gap-3">
          <p className="text-xs leading-snug text-warn" role="status">
            Boost adds latency. Ask them to raise their mic volume instead.
          </p>
          <button
            type="button"
            onClick={() => setVolume(name, 100)}
            className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md text-xs font-medium text-foreground underline-offset-2 transition-colors duration-150 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/40"
          >
            <RotateCcw className="size-3" aria-hidden />
            Reset to 100%
          </button>
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        <ToggleChip
          pressed={localMuted}
          onClick={() => toggleLocalMute(name)}
          title="Silence this person for you only. Everyone else still hears them."
        >
          <VolumeX className="size-3.5" />
          {localMuted ? 'Muted for me' : 'Mute for me'}
        </ToggleChip>
        <ToggleChip
          pressed={soundMuted}
          onClick={() => toggleSoundMute(name)}
          title="Stop soundboard clips from this person for you only."
        >
          <Volume2 className="size-3.5" />
          {soundMuted ? 'Their sounds are muted' : 'Mute their sounds'}
        </ToggleChip>
        <ToggleChip
          pressed={priority}
          onClick={() => setPriority(name, !priority)}
          title="While this person talks, everyone else drops to 30% for you."
        >
          <Star className={cn('size-3.5', priority && 'fill-current')} />
          Priority
        </ToggleChip>
      </div>

      <dl className="grid grid-cols-2 gap-x-6 gap-y-1.5 text-xs">
        <div className="flex items-baseline justify-between gap-2">
          <dt className="text-muted-foreground">Delay</dt>
          <dd>
            <DelayChip ms={peer.delayMs} />
          </dd>
        </div>
        <Stat label="Route" value={connectionLabel(peer)} />
        <Stat label="Output" value={outputLabel(peer)} />
        <Stat label="Ping" value={ms(peer.ping)} />
        <Stat label="Jitter" value={ms(peer.jitter)} />
        <Stat label="Buffer" value={ms(peer.jitterBufferMs)} />
        <Stat label="Lost" value={String(peer.packetsLost)} />
        <Stat label="Frame" value={ms(peer.frameMs)} />
        <Stat label="Bitrate" value={peer.bitrateKbps === null ? '–' : `${Math.round(peer.bitrateKbps)} kbps`} />
      </dl>
    </>
  )
}

export function SelfDetails() {
  const serverPing = useStore(sessionStore, (s) => s.serverPing)
  const away = useStore(sessionStore, (s) => s.away)
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <ToggleChip
          pressed={away}
          onClick={() => setAway(!away)}
          title="Show friends you are away. Moving to the AFK channel does this for you."
        >
          <Moon className="size-3.5" />
          {away ? 'Away' : 'Mark me away'}
        </ToggleChip>
        <p className="text-xs text-muted-foreground tabular-nums">Server ping {serverPing === null ? '–' : `${serverPing} ms`}</p>
      </div>
    </>
  )
}
