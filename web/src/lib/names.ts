// A room's word name, from the server (`/api/name`, see cloud/src/api/names.rs and server/roomnames.go).
// Without that API (an older server) every call fails quietly and the name UI stays hidden.
import { useEffect, useState } from 'react'
import { api } from '@/lib/account'
import { isValidName, nameFromTyped } from '@/lib/names-core'
import { SPACE_RE } from '@/lib/router'
import { isSoloSpace } from '@/lib/solo-core'

/** `https://<host>/billz`: the short link of a name. The permanent link of a room stays `/r/<id>` (QR code, share sheet). */
export const nameLink = (name: string) => `${location.origin}/${name}`
/** `<host>/billz`, to say or type. */
export const nameHost = (name: string) => `${location.host}/${name}`

const status = (e: unknown) => (e as { status?: number }).status

/** What a name points to: the room, 'none' for a name nobody has, 'error' when the server cannot be reached. */
export async function lookupName(name: string): Promise<string | 'none' | 'error'> {
  try {
    const r = await api<{ room?: string }>(`/name/${encodeURIComponent(name)}`)
    return typeof r.room === 'string' && SPACE_RE.test(r.room) ? r.room : 'none'
  } catch (e) {
    return status(e) === 404 ? 'none' : 'error'
  }
}

const known = new Map<string, string>()
const pending = new Map<string, Promise<string | null>>()
const stamp = new Map<string, number>()

/**
 * The room's name: asking keeps it for 24 hours more, and gives the room a name if it has none (the server takes the
 * first free one of the easy names offered). null where there is no name server.
 */
export function roomName(room: string): Promise<string | null> {
  if (isSoloSpace(room) || room.startsWith('sq-')) return Promise.resolve(null)
  let p = pending.get(room)
  if (!p) {
    p = (async () => {
      const { suggestNames } = await import('@/lib/names-suggest')
      for (let i = 0; i < 3; i++) {
        try {
          const r = await api<{ name?: string }>('/name', 'POST', { room, want: suggestNames(room) })
          if (typeof r.name !== 'string' || !isValidName(r.name)) return null
          known.set(room, r.name)
          stamp.set(room, Date.now())
          return r.name
        } catch (e) {
          if (status(e) !== 409) return null // 409: all taken, offer other easy words
        }
      }
      return null
    })().finally(() => pending.delete(room))
    pending.set(room, p)
  }
  return p
}

const RENEW_MS = 3 * 60 * 60 * 1000

/** While someone is in a room its name stays theirs: asked when they arrive and again every few hours. */
export function keepRoomName(room: string): () => void {
  const renew = () => {
    if (Date.now() - (stamp.get(room) ?? 0) > RENEW_MS - 60_000) void roomName(room)
  }
  renew()
  const id = window.setInterval(renew, RENEW_MS / 3)
  return () => window.clearInterval(id)
}

/** The room's name, null while it loads and where there is no name server. */
export function useRoomName(room: string): [string | null, (name: string) => void] {
  const [name, setName] = useState<string | null>(known.get(room) ?? null)
  useEffect(() => {
    let live = true
    void roomName(room).then((n) => live && n && setName(n))
    return () => {
      live = false
    }
  }, [room])
  return [name, (n) => { known.set(room, n); setName(n) }]
}

export type NameCheck = 'free' | 'mine' | 'taken' | 'bad' | 'error'

/** Is what was typed a name this room can have? 'mine' is the room's own name. */
export async function checkName(room: string, text: string): Promise<NameCheck> {
  const name = nameFromTyped(text)
  if (!name) return 'bad'
  const r = await lookupName(name)
  if (r === 'error') return 'error'
  if (r === 'none') return 'free'
  return r === room ? 'mine' : 'taken'
}

/** Gives the room the name. `taken` when somebody else has it by now. */
export async function changeName(room: string, text: string): Promise<{ name: string } | 'taken' | 'bad' | 'error'> {
  const name = nameFromTyped(text)
  if (!name) return 'bad'
  try {
    const r = await api<{ name?: string }>('/name', 'PUT', { room, name })
    if (typeof r.name !== 'string') return 'error'
    known.set(room, r.name)
    stamp.set(room, Date.now())
    return { name: r.name }
  } catch (e) {
    return status(e) === 409 ? 'taken' : status(e) === 400 ? 'bad' : 'error'
  }
}
