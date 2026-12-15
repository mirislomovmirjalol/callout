// Keeps the phone's screen on while the page is open, where the browser allows it (Safari 16.4 and later).
// The lock is released by the browser whenever the page is hidden, so it is asked for again when it comes back.
import { createStore } from '@/lib/store'

export const wake = createStore<{ held: boolean; supported: boolean }>({
  held: false,
  supported: typeof navigator !== 'undefined' && 'wakeLock' in navigator,
})

let sentinel: WakeLockSentinel | null = null
let wanted = false

async function acquire() {
  if (!wanted || sentinel || document.visibilityState !== 'visible' || !wake.get().supported) return
  try {
    const s = await navigator.wakeLock.request('screen')
    if (!wanted) {
      void s.release()
      return
    }
    sentinel = s
    wake.patch({ held: true })
    s.addEventListener('release', () => {
      if (sentinel === s) sentinel = null
      wake.patch({ held: false })
    })
  } catch {
    // Low power mode or no permission: the screen may dim. Try again at the next touch.
  }
}

export function keepAwake(on: boolean) {
  wanted = on
  if (on) void acquire()
  else {
    void sentinel?.release()
    sentinel = null
    wake.patch({ held: false })
  }
}

document.addEventListener('visibilitychange', () => void acquire())
// Some browsers only grant the lock after a touch.
document.addEventListener('pointerdown', () => void acquire(), { passive: true })
