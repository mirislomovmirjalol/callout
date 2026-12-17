import { useEffect } from 'react'
import { inputKind } from './layout'

interface Sentinel {
  release(): Promise<void>
  addEventListener(type: 'release', listener: () => void): void
}
type WakeNav = Navigator & { wakeLock?: { request(type: 'screen'): Promise<Sentinel> } }

/**
 * Keeps the screen on while `active` and the device is touch (a phone in a call). The browser drops the lock whenever the page
 * is hidden, so it is asked for again when the page comes back. No-op where Screen Wake Lock does not exist.
 */
export function keepAwake(): () => void {
  const api = (navigator as WakeNav).wakeLock
  if (!api || inputKind() !== 'touch') return () => undefined
  let lock: Sentinel | null = null
  let stopped = false
  const ask = async () => {
    if (stopped || lock || document.visibilityState !== 'visible') return
    try {
      const next = await api.request('screen')
      if (stopped) return void next.release().catch(() => undefined)
      lock = next
      next.addEventListener('release', () => {
        if (lock === next) lock = null
      })
    } catch {
      // low battery or no permission: the screen may sleep, the call goes on
    }
  }
  const back = () => void ask()
  document.addEventListener('visibilitychange', back)
  void ask()
  return () => {
    stopped = true
    document.removeEventListener('visibilitychange', back)
    const l = lock
    lock = null
    void l?.release().catch(() => undefined)
  }
}

export function useAwake(active = true) {
  useEffect(() => (active ? keepAwake() : undefined), [active])
}
