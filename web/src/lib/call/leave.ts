import { navigate } from '@/lib/app/router'
import { leaveRoom, sessionStore } from './session'
import { captureLeave } from '@/lib/app/travel'

/** Leaving: the header travels back into its card on Home. From another page there is no header to fly: it just ends. */
export function leaveToHome() {
  captureLeave(sessionStore.get().space)
  leaveRoom()
  navigate('/')
}
