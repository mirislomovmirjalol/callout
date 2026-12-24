// The call's controls, shared by the room's dock (components/room/RoomDock.tsx) and the bar of Moments and Plans
// (AppBar.tsx). Styles: ui/screens/shell.css, and room.css for the room's dock.
import { Icon, type IconName } from '@/components/Icon'
import { useUnread } from '@/lib/room/chat'
import { tap } from '@/lib/app/haptics'
import { t } from '@/lib/i18n'
import { useLayout } from '@/lib/app/layout'
import { panelStore, toggleChat, toggleSounds } from '@/lib/room/panel'
import { sessionStore } from '@/lib/call/session-state'
import { isSoloSpace } from '@/lib/phone/solo-core'
import { useStore } from '@/lib/app/store'
import { cn } from '@/lib/app/utils'

let lastTip = 0

export interface DockButtonProps {
  icon: IconName
  label: string
  /** Key that does the same, shown in the hover label. */
  hotkey?: string
  pressed?: boolean
  off?: boolean
  leave?: boolean
  live?: boolean
  count?: number
  /** The mic: the one main button. */
  main?: boolean
  className?: string
  onClick: () => void
}

/** A round control. Hover shows its name and key; the label appears at once when moving between buttons. */
export function DockButton({ icon, label, hotkey, pressed, off, leave, live, count, main, className, onClick }: DockButtonProps) {
  return (
    <button
      type="button"
      className={cn('dbtn', off && 'off', leave && 'leave', className)}
      data-main={main || undefined}
      aria-label={label}
      aria-pressed={pressed}
      aria-keyshortcuts={hotkey?.toLowerCase()}
      onClick={onClick}
      onPointerEnter={(e) => {
        e.currentTarget.querySelector('.ui-tip')?.classList.toggle('instant', Date.now() - lastTip < 500)
        lastTip = Date.now()
      }}
      onPointerLeave={() => (lastTip = Date.now())}
    >
      <span className="ab-face">
        <Icon name={icon} size={main ? 26 : 22} stroke={main ? 2 : undefined} />
        {live !== undefined && <span className="ab-live" data-on={live || undefined} aria-hidden="true" />}
        {count ? (
          <span className="ui-count" aria-label={t('{n} unread', { n: count })}>
            {count > 99 ? '99+' : count}
          </span>
        ) : null}
      </span>
      <span className="ui-tip" aria-hidden="true">
        <span>{label}</span>
        {hotkey && <kbd className="ui-kbd">{hotkey}</kbd>}
      </span>
    </button>
  )
}

const session = () => import('@/lib/call/session')
const onMute = () => {
  tap()
  void session().then((m) => m.toggleMute())
}
const onDeafen = () => {
  tap()
  void session().then((m) => m.toggleDeafen())
}
/** Leaving: the header travels back into its card on Home. */
const onLeave = () => void import('@/lib/call/leave').then((m) => m.leaveToHome())

export function useCallButtons() {
  const muted = useStore(sessionStore, (s) => s.muted)
  const deafened = useStore(sessionStore, (s) => s.deafened)
  const transmitting = useStore(sessionStore, (s) => s.transmitting)
  const lay = useLayout()
  const panel = useStore(panelStore, (s) => (lay === 'wide' && s.open ? s.tab : null))
  const unread = useUnread()
  const off = muted || deafened
  return {
    mic: { icon: off ? 'micoff' : 'mic', label: muted ? t('Unmute') : t('Mute'), hotkey: 'M', main: true, pressed: muted, off, live: transmitting && !off, onClick: onMute },
    sound: { icon: deafened ? 'headphonesoff' : 'headphones', label: deafened ? t('Undeafen') : t('Deafen'), hotkey: 'D', pressed: deafened, off: deafened, onClick: onDeafen },
    chat: { icon: 'chat', label: t('Chat'), hotkey: 'C', pressed: lay === 'wide' ? panel === 'chat' : undefined, count: unread, onClick: toggleChat },
    sounds: { icon: 'sound', label: t('Sounds'), hotkey: 'S', pressed: lay === 'wide' ? panel === 'sounds' : undefined, onClick: toggleSounds },
    leave: { icon: 'leave', label: t('Leave'), leave: true, onClick: onLeave },
  } satisfies Record<string, DockButtonProps>
}

export const useCall = () => useStore(sessionStore, (s) => s.phase === 'room' && !isSoloSpace(s.space))
