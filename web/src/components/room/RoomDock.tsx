// The room's dock (SPEC-room-v2, Room): Deafen, Chat (with the unread count), the Mic in the middle under your thumb,
// Sounds, Leave. 48 px buttons, the mic 60. With push to talk the mic becomes a wide Hold button with its key; muted,
// it is the red mic again, so a tap unmutes. It is the last track of the room's grid, so it never covers anyone; on a
// phone on its side it stands upright on the trailing edge.
// .dockwrap, .dock and .dbtn are read by TrayHost (mouse cards float above the dock), the side panel and the tests.
// Styles: ui/screens/room.css (rm-dock).
import { Icon } from '@/components/Icon'
import { keyLabel } from '@/components/settings/Shortcuts'
import { DockButton, useCallButtons } from '@/components/shell/controls'
import { usePtt } from '@/hooks/use-ptt'
import { t } from '@/lib/i18n'
import { useLayout } from '@/lib/app/layout'
import { pttStore } from '@/lib/audio/ptt'
import { sessionStore } from '@/lib/call/session-state'
import { useSetting } from '@/lib/app/settings'
import { useStore } from '@/lib/app/store'

function hold(down: boolean) {
  const helper = pttStore.get().helperHeld
  pttStore.patch(down ? { inPageHeld: true, held: true } : { inPageHeld: false, held: helper })
}

/** Push to talk: hold it (or the key on it) to talk. It says "Talking" while your voice goes out. */
function Hold() {
  const ptt = usePtt()
  const talking = useStore(sessionStore, (s) => s.transmitting)
  const key = ptt.status === 'connected' && ptt.key ? ptt.key : keyLabel(ptt.inPageKey)
  return (
    <button
      type="button"
      className="dbtn rm-hold"
      data-main=""
      data-held={talking || undefined}
      aria-label={t('Hold to talk ({key})', { key })}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId)
        hold(true)
      }}
      onPointerUp={() => hold(false)}
      onPointerCancel={() => hold(false)}
      onContextMenu={(e) => e.preventDefault()}
    >
      <span className="ab-face">
        <span className="ab-live" data-on={talking || undefined} aria-hidden="true" />
        {talking ? (
          <span>{t('Talking')}</span>
        ) : (
          <>
            <Icon name="hand" size={20} />
            <span>{t('Hold')}</span>
            <kbd className="ui-kbd">{key}</kbd>
          </>
        )}
      </span>
      <span className="ui-tip" aria-hidden="true">
        <span>{t('Hold to talk')}</span>
        <kbd className="ui-kbd">{key}</kbd>
      </span>
    </button>
  )
}

export function RoomDock() {
  const b = useCallButtons()
  const upright = useLayout() === 'side'
  const ptt = useSetting('transmitMode') === 'ptt'
  const off = useStore(sessionStore, (s) => s.muted || s.deafened)
  return (
    <div className="dockwrap rm-dock">
      <div className="dock" role="toolbar" aria-label={t('Call')} aria-orientation={upright ? 'vertical' : 'horizontal'}>
        <DockButton {...b.sound} />
        <DockButton {...b.chat} />
        {ptt && !off ? <Hold /> : <DockButton {...b.mic} />}
        <DockButton {...b.sounds} />
        <DockButton {...b.leave} />
      </div>
    </div>
  )
}
