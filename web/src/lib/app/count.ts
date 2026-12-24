// Counting the steps of a new player, nothing else: opened the site, shared the screen, scanned the phone code,
// saw a replay, came back on another day. Each step counts once per device per day and the server keeps only a
// number per step per day (no id, no IP, no cookie). Read them with `wrangler d1 execute` (cloud/README.md).
export type Step = 'opened' | 'shared' | 'scanned' | 'replay' | 'back'

const day = () => new Date().toISOString().slice(0, 10)

function once(key: string): boolean {
  try {
    const k = `callout.count.${key}`
    if (localStorage.getItem(k) === day()) return false
    localStorage.setItem(k, day())
    return true
  } catch {
    return false
  }
}

export function count(step: Step): void {
  if (!once(step)) return
  const body = JSON.stringify({ step })
  try {
    if (navigator.sendBeacon?.('/api/count', new Blob([body], { type: 'application/json' }))) return
  } catch {
    // fall through to fetch
  }
  void fetch('/api/count', { method: 'POST', body, headers: { 'Content-Type': 'application/json' }, keepalive: true }).catch(() => undefined)
}

/** At app start: "opened", and "back" when this device first came on an earlier day. */
export function countVisit(): void {
  let first = ''
  try {
    first = localStorage.getItem('callout.count.first') ?? ''
    if (!first) localStorage.setItem('callout.count.first', day())
  } catch {
    // no storage: only "opened"
  }
  count('opened')
  if (first && first !== day()) count('back')
}
