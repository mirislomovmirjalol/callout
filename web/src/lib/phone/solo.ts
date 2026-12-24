// Solo mode: one player, no account, mic or room. Share the PC screen, scan the code, die, tap Replay on the phone.
// Under the hood the phone deck still pairs through a room, so solo joins a private room of its own with no audio
// (session.ts joinSolo). Connecting CS2 later makes the replay automatic; nothing else changes.
import { count } from '@/lib/app/count'
import { startJoin, leaveSession } from '@/lib/call/join'
import { record } from '@/lib/clips/clip-actions'
import { recorderStore } from '@/lib/clips/recorder'
import { sessionStore } from '@/lib/call/session-state'
import { settingsStore } from '@/lib/app/settings'
import { isSoloSpace, soloRoom } from './solo-core'
import { useStore } from '@/lib/app/store'

export { isSoloSpace }

/** True while the session is a solo one. */
export const useSolo = () => useStore(sessionStore, (s) => s.phase !== 'lobby' && isSoloSpace(s.space))

/** A link the phone can pair with: the call's room when there is one, else the private solo room. */
export function ensurePhoneLink(): void {
  if (sessionStore.get().phase !== 'lobby') return
  const { space, password } = soloRoom()
  startJoin(space, settingsStore.get().nickname.trim() || 'Player', password, true)
}

/** Call from a click: the screen share needs it. Starts recording and the phone link, then shows the code. */
export function startSolo(openPhone: () => void): void {
  if (recorderStore.get().state !== 'on') void record()
  ensurePhoneLink()
  openPhone()
}

/** Ends the solo room (phones are told the PC went away). Recording keeps going: it has its own switch. */
export function stopSolo(): void {
  const s = sessionStore.get()
  if (s.phase !== 'lobby' && isSoloSpace(s.space)) leaveSession()
}

let wasOn = false
recorderStore.subscribe(() => {
  const on = recorderStore.get().state === 'on'
  if (on && !wasOn) count('shared')
  wasOn = on
})
