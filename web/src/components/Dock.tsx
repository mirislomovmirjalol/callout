import { useRef, type ReactNode } from 'react'
import { Icon, type IconName } from '@/components/Icon'
import { keyLabel } from '@/components/Shortcuts'
import { tray } from '@/components/tray/tray-store'
import { usePtt } from '@/hooks/use-ptt'
import { canRecord } from '@/lib/clip-actions'
import { recorderStore } from '@/lib/recorder'
import { panelStore, toggleChat, toggleSounds } from '@/lib/panel'
import { useLayout } from '@/lib/layout'
import { useUnread } from '@/lib/chat'
import { captureLeave } from '@/lib/travel'
import { pttStore } from '@/lib/ptt'
import { leaveRoom, sessionStore, toggleDeafen, toggleMute } from '@/lib/session'
import { useSetting, type TransmitMode } from '@/lib/settings'
import { useStore } from '@/lib/store'
import { navigate } from '@/lib/router'
import { useRenderProbe } from '@/lib/ui-store'
import { tap } from '@/lib/haptics'
import { cn } from '@/lib/utils'
import { planStore, togglePlan } from '@/components/tactics/PlanSheet'

let lastTip = 0

interface DockButtonProps {
  icon: IconName
  label: string
  /** Key that does the same, shown in the hover label. */
  hotkey?: string
  pressed?: boolean
  off?: boolean
  leave?: boolean
  live?: boolean
  /** A red dot while something is being recorded. */
  rec?: boolean
  count?: number
  onClick: () => void
}

/** A 48px circle in the dock. Hover shows its name and key; the label appears at once when moving between buttons. */
function DockButton({ icon, label, hotkey, pressed, off, leave, live, rec, count, onClick }: DockButtonProps) {
  const tip = useRef<HTMLSpanElement>(null)
  return (
    <button
      type="button"
      className={cn('dbtn', off && 'off', leave && 'leave')}
      aria-label={label}
      aria-pressed={pressed}
      aria-keyshortcuts={hotkey?.toLowerCase()}
      onClick={onClick}
      onPointerEnter={() => {
        tip.current?.classList.toggle('instant', Date.now() - lastTip < 500)
        lastTip = Date.now()
      }}
      onPointerLeave={() => (lastTip = Date.now())}
    >
      <Icon name={icon} size={22} />
      {live !== undefined && <span className={cn('live', live && 'on')} aria-hidden="true" />}
      {rec && <span className="recdot" aria-hidden="true" />}
      {count ? (
        <span className="cnt" aria-label={`${count} unread`}>
          {count > 99 ? '99+' : count}
        </span>
      ) : null}
      <span ref={tip} className="tip" aria-hidden="true">
        <span>{label}</span>
        {hotkey && <kbd>{hotkey}</kbd>}
      </span>
    </button>
  )
}

/** Hold-to-talk status; on touch screens it is also the button. */
function TalkChip({ mode, transmitting, muted, float }: { mode: TransmitMode; transmitting: boolean; muted: boolean; float?: boolean }) {
  const ptt = usePtt()
  if (mode !== 'ptt') return null
  const hold = (down: boolean) => {
    const helper = pttStore.get().helperHeld
    pttStore.patch(down ? { inPageHeld: true, held: true } : { inPageHeld: false, held: helper })
  }
  const key = ptt.status === 'connected' && ptt.key ? ptt.key : keyLabel(ptt.inPageKey)
  return (
    <button
      type="button"
      disabled={muted}
      aria-label={`Hold to talk (${key})`}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId)
        hold(true)
      }}
      onPointerUp={() => hold(false)}
      onPointerCancel={() => hold(false)}
      className={cn('ptt-chip', float ? 'float' : 'indock', transmitting && !muted && 'on')}
    >
      {muted ? 'Muted' : transmitting ? 'Talking' : <>Hold <kbd>{key}</kbd></>}
    </button>
  )
}

/** Leaving: the header travels back into its card on Home. */
export function leaveToHome() {
  const space = sessionStore.get().space
  captureLeave(space)
  leaveRoom()
  navigate('/')
}

export function Dock(): ReactNode {
  useRenderProbe('Dock')
  const lay = useLayout()
  const panel = useStore(panelStore, (s) => (lay === 'wide' && s.open ? s.tab : null))
  const muted = useStore(sessionStore, (s) => s.muted)
  const deafened = useStore(sessionStore, (s) => s.deafened)
  const transmitting = useStore(sessionStore, (s) => s.transmitting)
  const unread = useUnread()
  const mode = useSetting('transmitMode')
  const recording = useStore(recorderStore, (s) => s.state === 'on')
  const planOpen = useStore(planStore, (s) => s.open)
  const micOff = muted || deafened
  const chip = <TalkChip mode={mode} transmitting={transmitting} muted={micOff} float={lay === 'compact' || lay === 'side'} />
  return (
    <div className="dockwrap" data-ptt={mode === 'ptt' || undefined}>
      {(lay === 'compact' || lay === 'side') && chip}
      <div className="dock" role="toolbar" aria-label="Room controls">
        <DockButton
          icon={micOff ? 'micoff' : 'mic'}
          label={muted ? 'Unmute' : 'Mute'}
          hotkey="M"
          pressed={muted}
          off={micOff}
          live={transmitting && !micOff}
          onClick={() => {
            tap()
            toggleMute()
          }}
        />
        <DockButton
          icon={deafened ? 'headphonesoff' : 'headphones'}
          label={deafened ? 'Undeafen' : 'Deafen'}
          hotkey="D"
          pressed={deafened}
          off={deafened}
          onClick={() => {
            tap()
            toggleDeafen()
          }}
        />
        {lay !== 'compact' && lay !== 'side' && chip}
        <DockButton icon="sound" label="Sounds" hotkey="S" pressed={lay === 'wide' ? panel === 'sounds' : undefined} onClick={toggleSounds} />
        <DockButton icon="chat" label="Chat" hotkey="C" pressed={lay === 'wide' ? panel === 'chat' : undefined} count={unread} onClick={toggleChat} />
        {canRecord() && <DockButton icon="film" label={recording ? 'Moments, recording' : 'Moments'} hotkey="K" rec={recording} onClick={() => tray.toggle('clips')} />}
        <DockButton icon="plan" label="Plan" pressed={planOpen} onClick={togglePlan} />
        <DockButton icon="sliders" label="Settings" onClick={() => tray.toggle('settings')} />
        <DockButton icon="leave" label="Leave" leave onClick={leaveToHome} />
      </div>
    </div>
  )
}
