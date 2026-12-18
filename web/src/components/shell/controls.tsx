// The call's controls and where the shell puts them, shared by the bar (AppBar.tsx) and the desktop sidebar
// (Sidebar.tsx). Styles: ui/screens/shell.css.
import { useSyncExternalStore } from 'react'
import { Icon, type IconName } from '@/components/Icon'
import { keyLabel } from '@/components/Shortcuts'
import { tray } from '@/components/tray/tray-store'
import { usePtt } from '@/hooks/use-ptt'
import { useUnread } from '@/lib/chat'
import { canRecord, clipNow, toggleRecording } from '@/lib/clip-actions'
import { useRail } from '@/lib/device'
import { tap } from '@/lib/haptics'
import { t } from '@/lib/i18n'
import { layoutStore, useLayout } from '@/lib/layout'
import { panelStore, toggleChat, toggleSounds } from '@/lib/panel'
import { pttStore } from '@/lib/ptt'
import { recorderStore } from '@/lib/recorder'
import { sessionStore } from '@/lib/session-state'
import { isSoloSpace } from '@/lib/solo-core'
import { createStore, useStore } from '@/lib/store'
import { cn } from '@/lib/utils'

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
  /** A red dot while the screen is being recorded. */
  rec?: boolean
  count?: number
  /** The mic: a filled circle of its own. */
  main?: boolean
  /** A word under the circle (RoomActions). */
  word?: string
  className?: string
  onClick: () => void
}

/** A round control. Hover shows its name and key; the label appears at once when moving between buttons. */
export function DockButton({ icon, label, hotkey, pressed, off, leave, live, rec, count, main, word, className, onClick }: DockButtonProps) {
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
        <Icon name={icon} size={22} />
        {live !== undefined && <span className="ab-live" data-on={live || undefined} aria-hidden="true" />}
        {rec && <span className="ab-rec" aria-hidden="true" />}
        {count ? (
          <span className="ui-count" aria-label={t('{n} unread', { n: count })}>
            {count > 99 ? '99+' : count}
          </span>
        ) : null}
      </span>
      {word ? (
        <span className="ab-word" aria-hidden="true">
          {word}
        </span>
      ) : (
        <span className="ui-tip" aria-hidden="true">
          <span>{label}</span>
          {hotkey && <kbd className="ui-kbd">{hotkey}</kbd>}
        </span>
      )}
    </button>
  )
}

/** Hold-to-talk status; on touch screens it is also the button. */
export function TalkChip() {
  const ptt = usePtt()
  const transmitting = useStore(sessionStore, (s) => s.transmitting)
  const muted = useStore(sessionStore, (s) => s.muted || s.deafened)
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
      className={cn('ptt-chip', transmitting && !muted && 'on')}
    >
      {muted ? (
        t('Muted')
      ) : transmitting ? (
        t('Talking')
      ) : (
        <>
          {t('Hold')} <kbd className="ui-kbd">{key}</kbd>
        </>
      )}
    </button>
  )
}

const session = () => import('@/lib/session')
const onMute = () => {
  tap()
  void session().then((m) => m.toggleMute())
}
const onDeafen = () => {
  tap()
  void session().then((m) => m.toggleDeafen())
}
/** Leaving: the header travels back into its card on Home. */
const onLeave = () => void import('@/lib/leave').then((m) => m.leaveToHome())
const openPhone = () => tray.toggle('phone')
const openVoice = () => tray.toggle('settings.sound')
const openSettings = () => tray.toggle('settings')

/** Recording: one button. Off, it asks for the screen; on, it keeps the last 30 seconds. */
export function useRecord(): DockButtonProps | null {
  const on = useStore(recorderStore, (s) => s.state === 'on')
  if (!canRecord()) return null
  return on ? { icon: 'film', label: t('Clip the last 30 seconds'), hotkey: 'K', rec: true, word: t('Clip'), onClick: () => void clipNow() } : { icon: 'record', label: t('Record'), word: t('Record'), onClick: toggleRecording }
}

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
    sound: { icon: deafened ? 'headphonesoff' : 'headphones', label: deafened ? t('Undeafen') : t('Deafen'), hotkey: 'D', word: deafened ? t('Undeafen') : t('Deafen'), pressed: deafened, off: deafened, onClick: onDeafen },
    chat: { icon: 'chat', label: t('Chat'), hotkey: 'C', pressed: lay === 'wide' ? panel === 'chat' : undefined, count: unread, onClick: toggleChat },
    sounds: { icon: 'sound', label: t('Sounds'), hotkey: 'S', word: t('Sounds'), pressed: lay === 'wide' ? panel === 'sounds' : undefined, onClick: toggleSounds },
    voice: { icon: 'tune', label: t('Noise and mic'), word: t('Noise'), onClick: openVoice },
    leave: { icon: 'leave', label: t('Leave'), word: t('Leave'), leave: true, onClick: onLeave },
  } satisfies Record<string, DockButtonProps>
}
export const phone = (): DockButtonProps => ({ icon: 'phone', label: t('Phone and overlay'), word: t('Phone'), onClick: openPhone })
export const settings = (): DockButtonProps => ({ icon: 'sliders', label: t('Settings'), word: t('Settings'), onClick: openSettings })

export const useCall = () => useStore(sessionStore, (s) => s.phase === 'room' && !isSoloSpace(s.space))

// ---------------------------------------------------------------------------------------------- the desktop sidebar
const SIDE_KEY = 'callout.sidebar'
/** The person folded the sidebar to icons (remembered). Narrow windows fold it anyway. */
export const sideStore = createStore<{ folded: boolean }>({ folded: (() => {
  try {
    return localStorage.getItem(SIDE_KEY) === 'icons'
  } catch {
    return false
  }
})() })
export function toggleSide() {
  const folded = !sideStore.get().folded
  sideStore.patch({ folded })
  try {
    localStorage.setItem(SIDE_KEY, folded ? 'icons' : 'full')
  } catch {
    // private mode: not remembered
  }
}

/** Below this width the sidebar shows icons only, whatever was chosen. */
export const SIDE_FULL_MIN = 1100

export type Side = 'full' | 'icons' | null
const readSide = (): Side => {
  const { layout, input, width, height } = layoutStore.get()
  // A mouse in any window that is not phone-sized; a touch screen only when it is big (an iPad on its side).
  const desk = input === 'mouse' ? layout === 'regular' || layout === 'wide' : layout === 'wide' && width >= 1024 && height >= 600
  if (!desk) return null
  return sideStore.get().folded || width < SIDE_FULL_MIN ? 'icons' : 'full'
}
const subSide = (fn: () => void) => {
  const a = layoutStore.subscribe(fn)
  const b = sideStore.subscribe(fn)
  return () => {
    a()
    b()
  }
}
/** Where the places live on this screen: a desktop sidebar (full or icons), or null for the bar. Never with the Duo rail. */
export function useSide(): Side {
  const rail = useRail()
  const side = useSyncExternalStore(subSide, readSide)
  return rail ? null : side
}
