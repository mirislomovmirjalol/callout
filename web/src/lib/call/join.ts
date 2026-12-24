// The call code (audio engine, peers, noise suppression) is a separate chunk. It loads when the page is idle,
// so that a click on "Start a squad" can call joinSpace in the same tick: the audio context needs that click.
import gtcrnWasm from '@sapphi-red/web-noise-suppressor/gtcrn.wasm?url'
import rnnoiseWasm from '@sapphi-red/web-noise-suppressor/rnnoise.wasm?url'
import rnnoiseSimdWasm from '@sapphi-red/web-noise-suppressor/rnnoise_simd.wasm?url'
import { settingsStore } from '@/lib/app/settings'
import { isSoloSpace } from '@/lib/phone/solo-core'

type Session = typeof import('./session')

let session: Session | null = null
let loading: Promise<Session> | null = null

export function loadSession(): Promise<Session> {
  // The room's helpers that answer teammates (squad map, other angles of a clip) start with the call code.
  loading ??= Promise.all([import('./session'), import('@/lib/app/debug'), import('./squad-game'), import('@/lib/clips/clip-angles')]).then(([m, , squad, angles]) => {
    squad.startSquadGame()
    angles.startClipAngles()
    return (session = m)
  })
  return loading
}

// The noise filter package's own SIMD test (wasm-feature-detect), so the file picked is the one lib/audio/audio.ts asks for.
const SIMD = [0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]

/**
 * The noise filter's wasm (115 kB), fetched the way lib/audio/audio.ts fetches it at Join (same URL, plain fetch), so a
 * first-time player's Join finds it in the browser's cache instead of downloading it while the call starts.
 */
function warmNoiseFilter() {
  if ((navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData) return
  const { suppression } = settingsStore.get()
  let url: string | null = null
  if (suppression === 'gtcrn') url = gtcrnWasm
  else if (suppression === 'rnnoise') {
    const simd = typeof WebAssembly === 'object' && WebAssembly.validate(new Uint8Array(SIMD))
    url = simd ? rnnoiseSimdWasm : rnnoiseWasm
  }
  if (url) void fetch(url).then((r) => r.arrayBuffer()).catch(() => undefined)
}

/** Loads the session and the room page once the browser has nothing better to do. */
export function preloadRoom() {
  const run = () => {
    void loadSession()
    void import('@/pages/Lobby')
    void import('@/pages/Room')
    // Quick words and pops: the first hold on a circle must not wait for a download.
    void import('@/components/fun/FunLayer').catch(() => undefined)
    try {
      warmNoiseFilter()
    } catch {
      // only a head start
    }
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
