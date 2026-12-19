// The call code (audio engine, peers, noise suppression) is a separate chunk. It loads when the page is idle,
// so that a click on "Start a squad" can call joinSpace in the same tick: the audio context needs that click.
import { isSoloSpace } from './solo-core'

type Session = typeof import('./session')

let session: Session | null = null
let loading: Promise<Session> | null = null

export function loadSession(): Promise<Session> {
  // The room's helpers that answer teammates (squad map, other angles of a clip) start with the call code.
  loading ??= Promise.all([import('./session'), import('./debug'), import('./squad-game'), import('./clip-angles')]).then(([m, , squad, angles]) => {
    squad.startSquadGame()
    angles.startClipAngles()
    return (session = m)
  })
  return loading
}

/** Loads the session and the room page once the browser has nothing better to do. */
export function preloadRoom() {
  const run = () => {
    void loadSession()
    void import('@/pages/Lobby')
    void import('@/pages/Room')
  }
  // Safari has no requestIdleCallback.
  const idle = window.requestIdleCallback as typeof window.requestIdleCallback | undefined
  if (idle) idle(run, { timeout: 3000 })
  else setTimeout(run, 800)
}

/** Call this directly from a click or key press. A solo session gives way to a real room. */
export function startJoin(space: string, name: string, password = '', solo = false) {
  const go = (m: Session) => {
    const s = m.sessionStore.get()
    if (!solo && s.phase !== 'lobby' && isSoloSpace(s.space) && s.space !== space) m.leaveRoom()
    void m.joinSpace(space, name, password, undefined, solo)
  }
  if (session) go(session)
  else void loadSession().then(go)
}

export function leaveSession() {
  session?.leaveRoom()
}
