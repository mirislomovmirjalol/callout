import { useEffect, useMemo } from 'react'
import { OBJECT_COLORS, type ObjectColor } from './identity'
import { personIndex } from '@/lib/account/account'
import { parsePeek, peekGone, peekLine as corePeekLine, type Peek } from './peek-core'
import { createStore, useStore } from '@/lib/app/store'
import { t } from '@/lib/i18n'

export { type Peek } from './peek-core'

/** The room's line in the user's language (see peek-core.ts). */
export const peekLine = (p: Peek | undefined, fallback: string) => corePeekLine(p, fallback, t)

const EVERY = 12_000
const MAX_ROOMS = 8

interface State {
  rooms: Record<string, Peek>
  /** The server has no peek (the Go server answers with its page): stop asking for the rest of the session. */
  gone: boolean
}
const store = createStore<State>({ rooms: {}, gone: false })

/** One request for up to 8 rooms. Resolves true when the server answered in a way we understand. */
async function fetchPeek(rooms: string[], signal?: AbortSignal): Promise<'ok' | 'gone' | 'error'> {
  let res: Response
  try {
    res = await fetch(`/api/peek?rooms=${encodeURIComponent(rooms.join(','))}`, { signal, credentials: 'same-origin', headers: { accept: 'application/json' } })
  } catch {
    return 'error'
  }
  if (peekGone(res.status, res.headers.get('content-type') ?? '')) return 'gone'
  if (!res.ok) return 'error'
  let body: unknown
  try {
    body = await res.json()
  } catch {
    return 'gone'
  }
  const next = parsePeek(body, rooms, (c) => (OBJECT_COLORS.includes(c as ObjectColor) ? personIndex(c as ObjectColor) : 0))
  if (!next) return 'gone'
  store.patch({ rooms: { ...store.get().rooms, ...next } })
  return 'ok'
}

/**
 * Live status of rooms for Home and the invite page. Polls every 12 s while the page is visible, and at once on focus.
 * Returns undefined for a room without an answer (no API, no network yet, or unknown to the server).
 */
export function usePeek(rooms: string[]): Record<string, Peek> {
  const key = rooms.slice(0, MAX_ROOMS).join(',')
  useEffect(() => {
    if (!key || store.get().gone) return
    const list = key.split(',')
    let timer = 0
    let ctl: AbortController | null = null
    let dead = false
    const run = async () => {
      window.clearTimeout(timer)
      if (dead || document.visibilityState === 'hidden') return
      ctl?.abort()
      ctl = new AbortController()
      const r = await fetchPeek(list, ctl.signal)
      if (dead || ctl.signal.aborted) return
      if (r === 'gone') return store.patch({ gone: true })
      timer = window.setTimeout(() => void run(), EVERY)
    }
    const wake = () => {
      if (document.visibilityState === 'visible') void run()
    }
    void run()
    window.addEventListener('focus', wake)
    document.addEventListener('visibilitychange', wake)
    return () => {
      dead = true
      window.clearTimeout(timer)
      ctl?.abort()
      window.removeEventListener('focus', wake)
      document.removeEventListener('visibilitychange', wake)
    }
  }, [key])
  const all = useStore(store, (s) => s.rooms)
  const gone = useStore(store, (s) => s.gone)
  return useMemo(() => (gone ? {} : all), [all, gone])
}
