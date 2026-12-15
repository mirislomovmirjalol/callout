import { Headphones, HeadphoneOff, LogOut, Mic, MicOff, Settings } from 'lucide-react'
import { dockIconClass } from '@/components/bar-styles'
import { Kbd, keyLabel } from '@/components/Shortcuts'
import { Soundboard } from '@/components/Soundboard'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { usePtt } from '@/hooks/use-ptt'
import { pttStore } from '@/lib/ptt'
import { leaveRoom, sessionStore, toggleDeafen, toggleMute } from '@/lib/session'
import { useSetting, type TransmitMode } from '@/lib/settings'
import { useStore } from '@/lib/store'
import { OverlayButton } from '@/overlay'
import { useRenderProbe } from '@/lib/ui-store'
import { cn } from '@/lib/utils'

interface BigButtonProps {
  icon: typeof Mic
  label: string
  pressedLabel: string
  hotkey: string
  pressed: boolean
  /** Small dot on the icon: the mic is open. */
  live?: boolean
  onClick: () => void
}

/** Mute and Deafen: large, labelled, and red when they are on. */
function BigButton({ icon: Icon, label, pressedLabel, hotkey, pressed, live, onClick }: BigButtonProps) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      aria-label={`${label} (${hotkey.toUpperCase()})`}
      aria-keyshortcuts={hotkey}
      onClick={onClick}
      className={cn(
        'inline-flex h-14 min-w-0 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-control border px-1.5 text-[13px] font-semibold whitespace-nowrap sm:gap-2.5 sm:px-4 sm:text-[15px] transition-[background-color,color,transform] duration-150 ease-out active:scale-[0.97] sm:w-44 sm:flex-none',
        pressed ? 'border-bad bg-bad text-background' : 'bg-raised text-foreground hover:bg-border',
      )}
    >
      <span className="relative inline-flex">
        <Icon className="size-5 shrink-0" aria-hidden="true" />
        <span
          aria-hidden="true"
          className={cn('absolute -top-1 -right-1.5 size-2 rounded-full bg-ok ring-2 ring-raised transition-[opacity,transform] duration-150', live ? 'scale-100 opacity-100' : 'scale-50 opacity-0')}
        />
      </span>
      <span className="truncate">
        <span className="sm:hidden">{label}</span>
        <span className="max-sm:hidden">{pressed ? pressedLabel : label}</span>
      </span>
      <Kbd className="max-sm:hidden">{hotkey.toUpperCase()}</Kbd>
    </button>
  )
}

/** Hold-to-talk status in the dock; on touch screens it is also the button. */
function TalkChip({ mode, transmitting, muted }: { mode: TransmitMode; transmitting: boolean; muted: boolean }) {
  const ptt = usePtt()
  if (mode === 'voice') return null

  const hold = (down: boolean) => {
    const helper = pttStore.get().helperHeld
    pttStore.patch(down ? { inPageHeld: true, held: true } : { inPageHeld: false, held: helper })
  }
  const helperKey = ptt.status === 'connected' && ptt.key ? ptt.key : null

  if (mode === 'open') {
    return <p className="hidden rounded-control border px-3 py-2 text-xs font-medium text-muted-foreground md:block">Open mic, always transmitting</p>
  }
  return (
    <button
      type="button"
      disabled={muted}
      aria-label={`Hold to talk (${helperKey ?? keyLabel(ptt.inPageKey)})`}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId)
        hold(true)
      }}
      onPointerUp={() => hold(false)}
      onPointerCancel={() => hold(false)}
      className={cn(
        'inline-flex h-10 shrink-0 cursor-pointer touch-none sm:h-12 items-center gap-2 rounded-control border px-3.5 text-[13px] font-medium transition-[background-color,color,border-color,opacity] duration-150 ease-out select-none disabled:cursor-default disabled:opacity-60',
        transmitting && !muted ? 'border-ok bg-ok text-background' : 'bg-surface text-muted-foreground',
      )}
    >
      {muted ? (
        'Muted'
      ) : transmitting ? (
        'Transmitting'
      ) : (
        <>
          Hold <Kbd>{helperKey ?? keyLabel(ptt.inPageKey)}</Kbd> to talk
        </>
      )}
    </button>
  )
}

export function ControlBar({ onSettings }: { onSettings: () => void }) {
  useRenderProbe('ControlBar')
  const muted = useStore(sessionStore, (s) => s.muted)
  const deafened = useStore(sessionStore, (s) => s.deafened)
  const transmitting = useStore(sessionStore, (s) => s.transmitting)
  const mode = useSetting('transmitMode')
  return (
    <nav aria-label="Voice controls" className="shrink-0 border-t bg-surface px-3 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-5">
      <div className="mx-auto flex max-w-[1600px] items-center gap-2 sm:gap-3">
        <BigButton icon={muted ? MicOff : Mic} label="Mute" pressedLabel="Muted" hotkey="m" pressed={muted} live={transmitting && !muted && !deafened} onClick={toggleMute} />
        <BigButton icon={deafened ? HeadphoneOff : Headphones} label="Deafen" pressedLabel="Deafened" hotkey="d" pressed={deafened} onClick={toggleDeafen} />
        <TalkChip mode={mode} transmitting={transmitting} muted={muted || deafened} />
        <div className="flex items-center gap-2 sm:ml-auto">
          <Soundboard />
          <OverlayButton />
          <Tooltip>
            <TooltipTrigger asChild>
              <button type="button" aria-label="Settings" onClick={onSettings} className={dockIconClass}>
                <Settings className="size-5" />
              </button>
            </TooltipTrigger>
            <TooltipContent>Settings</TooltipContent>
          </Tooltip>
        </div>
        <button
          type="button"
          onClick={leaveRoom}
          aria-label="Leave"
          className="inline-flex size-10 shrink-0 cursor-pointer items-center justify-center gap-2 rounded-control border border-bad text-[14px] font-semibold text-bad transition-[background-color,color,transform] duration-150 hover:bg-bad hover:text-background active:scale-[0.97] sm:h-12 sm:w-auto sm:px-4"
        >
          <LogOut className="size-4" aria-hidden="true" />
          <span className="max-sm:sr-only">Leave</span>
        </button>
      </div>
    </nav>
  )
}
