// A phone signed in to the same account as a PC in a room opens straight into that PC's phone deck, no QR.
// The phone asks over the account socket; the PC answers with a deck URL (a fresh pairing code), or null.
import { accountStore, isPhoneDevice, onDevMessage, sendDev } from '@/lib/account/account'
import { normalAppChosen } from './deck-optout'
import { sessionStore } from '@/lib/call/session-state'

const ANSWER_MS = 2500
const GIVE_UP_MS = 10_000

/** Both halves: a PC answers; a phone asks once at start. Call once from the app entry. */
export function startDeckAuto(): void {
  // The phone page itself (/d/...) is its own entry and never runs this, so it cannot redirect to itself.
  if (location.pathname.startsWith('/d/')) return
  // Deck tabs of this browser (/deck-tab) can say hello at any time: start listening for them.
  void import('./deck-local')
  onDevMessage(onDev)
  void askOnStart()
}

/** PC side. */
function onDev(m: { fromDevice: string; fromKind: string; [k: string]: unknown }) {
  if (m.ask !== 'deck' || m.fromKind !== 'phone' || !m.fromDevice) return
  if (accountStore.get().deviceKind === 'phone') return
  const to = m.fromDevice
  if (sessionStore.get().phase !== 'room') {
    sendDev({ to, deck: null })
    return
  }
  void import('./deck-host')
    .then((h) => h.deckUrlForPhone())
    .then((deck) => sendDev({ to, deck }))
    .catch(() => sendDev({ to, deck: null }))
}

/** Phone side. */
async function askOnStart() {
  if (!isPhoneDevice() || normalAppChosen()) return
  const ok = () => {
    const a = accountStore.get()
    return !!a.user && a.deviceKind !== 'pc' && a.live
  }
  // Wait for the sign-in check and the account socket; stop if there is no account or it takes too long.
  const ready = await new Promise<boolean>((resolve) => {
    const done = (v: boolean) => {
      off()
      window.clearTimeout(timer)
      resolve(v)
    }
    const check = () => {
      const a = accountStore.get()
      if (ok()) done(true)
      else if (a.loaded && !a.user) done(false)
    }
    const off = accountStore.subscribe(check)
    const timer = window.setTimeout(() => done(false), GIVE_UP_MS)
    check()
  })
  if (!ready || sessionStore.get().phase !== 'lobby' || normalAppChosen()) return
  let off = () => {}
  const url = await new Promise<string | null>((resolve) => {
    const timer = window.setTimeout(() => resolve(null), ANSWER_MS)
    off = onDevMessage((m) => {
      if (m.fromKind !== 'pc' || !('deck' in m)) return
      if (typeof m.deck === 'string') {
        window.clearTimeout(timer)
        resolve(m.deck)
      }
      // `deck: null` from one PC: another may still answer, until the time is up.
    })
    if (!sendDev({ to: 'pc', ask: 'deck' })) resolve(null)
  })
  off()
  if (!url || sessionStore.get().phase !== 'lobby' || normalAppChosen()) return
  try {
    // Only our own deck pages.
    if (new URL(url, location.origin).origin === location.origin) location.replace(url)
  } catch {
    /* ignore a bad URL */
  }
}
