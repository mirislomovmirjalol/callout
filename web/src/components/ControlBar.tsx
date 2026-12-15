import { AnimatePresence, m } from 'motion/react'
import { Headphones, HeadphoneOff, Link2, Mic, MicOff, PhoneOff, Settings, type LucideIcon } from 'lucide-react'
import { barIconClass } from '@/components/bar-styles'
import { Kbd, keyLabel } from '@/components/Shortcuts'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { usePtt } from '@/hooks/use-ptt'
import { pttStore } from '@/lib/ptt'
import { snap } from '@/lib/motion'
import { leaveRoom, sessionStore, toggleDeafen, toggleMute } from '@/lib/session'
import { useSetting, type TransmitMode } from '@/lib/settings'
import { useStore } from '@/lib/store'
import { OverlayButton } from '@/overlay'
import { useRenderProbe } from '@/lib/ui-store'
import { cn } from '@/lib/utils'

/** Icon swap: opacity, scale and a hint of blur, fast enough for a key you hit mid-round. */
function SwapIcon({ icon: Icon, id }: { icon: LucideIcon; id: string }) {
  return (
    <span className="relative inline-grid size-4 place-items-center">
      <AnimatePresence initial={false} mode="popLayout">
        <m.span
          key={id}
          initial={{ opacity: 0, scale: 0.4, filter: 'blur(3px)' }}
          animate={{ opacity: 1, scale: 1, filter: 'blur(0px)' }}
          exit={{ opacity: 0, scale: 0.4, filter: 'blur(3px)' }}
          transition={snap}
          className="inline-grid place-items-center"
        >
          <Icon className="size-4 shrink-0" />
        </m.span>
      </AnimatePresence>
    </span>
  )
}

interface PillButtonProps {
  icon: LucideIcon
  /** Changes when the icon should swap. */
  iconKey?: string
  label: string
  hotkey?: string
  pressed?: boolean
  leave?: boolean
  /** Small light dot on the icon: the mic is open. */
  live?: boolean
  onClick: () => void
}

function PillButton({ icon: Icon, iconKey, label, hotkey, pressed, leave, live, onClick }: PillButtonProps) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-pressed={leave ? undefined : pressed}
          aria-label={hotkey ? `${label} (${hotkey.toUpperCase()})` : label}
          onClick={onClick}
          className={cn(
            'inline-flex h-11 min-w-0 cursor-pointer items-center justify-center gap-1.5 rounded-full px-1.5 text-[13px] font-medium whitespace-nowrap transition-[background-color,color,transform] duration-150 ease-out outline-none focus-visible:ring-2 focus-visible:ring-[#f4f3f0]/70 active:scale-[0.96]',
            leave ? 'flex-1 bg-[#e5484d] text-white hover:bg-[#ec5b60]' : 'flex-1',
            !leave && (pressed ? 'bg-[#f4f3f0] text-[#141414]' : 'bg-[#262626] text-[#f4f3f0] hover:bg-[#2f2f2f]'),
          )}
        >
          <span className="relative inline-flex">
            <SwapIcon icon={Icon} id={iconKey ?? label} />
            <span
              aria-hidden="true"
              className={cn(
                'absolute -top-1 -right-1.5 size-[7px] rounded-full bg-[#f4f3f0] ring-2 ring-[#262626] transition-[opacity,transform] duration-150 ease-out',
                live ? 'scale-100 opacity-100' : 'scale-50 opacity-0',
              )}
            />
          </span>
          <span className="truncate max-[340px]:hidden">{label}</span>
        </button>
      </TooltipTrigger>
      <TooltipContent>{hotkey ? `${label} · ${hotkey.toUpperCase()}` : label}</TooltipContent>
    </Tooltip>
  )
}

/** Hold-to-talk status above the bar; on touch screens it is also the button. */
function TalkChip({ mode, transmitting, muted }: { mode: TransmitMode; transmitting: boolean; muted: boolean }) {
  const ptt = usePtt()
  if (mode === 'voice') return null

  const hold = (down: boolean) => {
    const helper = pttStore.get().helperHeld
    pttStore.patch(down ? { inPageHeld: true, held: true } : { inPageHeld: false, held: helper })
  }
  const helperKey = ptt.status === 'connected' && ptt.key ? ptt.key : null

  return (
    <div className="pointer-events-auto mb-2 flex justify-center">
      {mode === 'open' ? (
        <p className="rounded-full border bg-card px-3 py-1.5 text-xs font-medium text-muted-foreground shadow-sm">Open mic · always transmitting</p>
      ) : (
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
            'inline-flex h-8 cursor-pointer touch-none items-center gap-2 rounded-full border px-3 text-xs font-medium shadow-sm transition-[background-color,color,border-color,opacity] duration-150 ease-out outline-none select-none focus-visible:ring-2 focus-visible:ring-ring/40 disabled:cursor-default disabled:opacity-60',
            transmitting && !muted ? 'border-foreground bg-foreground text-background' : 'bg-card text-muted-foreground',
          )}
        >
          {muted ? (
            'Muted'
          ) : transmitting ? (
            <>
              <span aria-hidden="true" className="size-1.5 rounded-full bg-background" />
              Transmitting
            </>
          ) : (
            <>
              Hold <Kbd>{helperKey ?? keyLabel(ptt.inPageKey)}</Kbd> to talk
            </>
          )}
        </button>
      )}
    </div>
  )
}

interface ControlBarProps {
  onInvite: () => void
  onSettings: () => void
}

export function ControlBar({ onInvite, onSettings }: ControlBarProps) {
  useRenderProbe('ControlBar')
  const muted = useStore(sessionStore, (s) => s.muted)
  const deafened = useStore(sessionStore, (s) => s.deafened)
  const transmitting = useStore(sessionStore, (s) => s.transmitting)
  const mode = useSetting('transmitMode')
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-30 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
      <div className="mx-auto w-full max-w-[960px] px-3 sm:grid sm:grid-cols-[15rem_minmax(0,1fr)] sm:gap-8">
        <div className="mx-auto w-full max-w-[440px] sm:col-start-2">
          <TalkChip mode={mode} transmitting={transmitting} muted={muted || deafened} />
          <nav
            aria-label="Voice controls"
            className="pointer-events-auto flex w-full items-center gap-1 rounded-full bg-[#141414] p-1.5 shadow-[0_12px_32px_-12px_rgb(0_0_0/0.5)] ring-1 ring-white/10"
          >
            <Tooltip>
              <TooltipTrigger asChild>
                <button type="button" aria-label="Invite" onClick={onInvite} className={barIconClass}>
                  <Link2 className="size-4" />
                </button>
              </TooltipTrigger>
              <TooltipContent>Invite</TooltipContent>
            </Tooltip>
            <OverlayButton />
            <Tooltip>
              <TooltipTrigger asChild>
                <button type="button" aria-label="Settings" onClick={onSettings} className={barIconClass}>
                  <Settings className="size-4" />
                </button>
              </TooltipTrigger>
              <TooltipContent>Settings</TooltipContent>
            </Tooltip>
            <PillButton
              icon={muted ? MicOff : Mic}
              iconKey={muted ? 'off' : 'on'}
              label="Mute"
              hotkey="m"
              pressed={muted}
              live={transmitting && !muted && !deafened}
              onClick={toggleMute}
            />
            <PillButton
              icon={deafened ? HeadphoneOff : Headphones}
              iconKey={deafened ? 'off' : 'on'}
              label="Deafen"
              hotkey="d"
              pressed={deafened}
              onClick={toggleDeafen}
            />
            <PillButton icon={PhoneOff} label="Leave" leave onClick={leaveRoom} />
          </nav>
        </div>
      </div>
    </div>
  )
}
