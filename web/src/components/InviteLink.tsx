// How a room is shared: its link (the system share sheet where there is one, the clipboard otherwise) and its
// six-digit code, which is easy to say aloud. The code needs the cloud server; without it the code UI stays hidden.
import { useCallback, useEffect, useRef, useState } from 'react'
import '@/ui/screens/home.css'
import { Btn, IconButton } from '@/ui/kit'
import { api } from '@/lib/account'
import { spaceTitle } from '@/lib/identity'
import { t } from '@/lib/i18n'
import { tap } from '@/lib/haptics'
import { finalizeSpace, SPACE_RE } from '@/lib/router'

export const roomLink = (space: string) => `${location.origin}/r/${space}`

/** `482913` as `482 913`. */
export const spacedCode = (code: string) => `${code.slice(0, 3)} ${code.slice(3)}`

const codes = new Map<string, string>()

/**
 * The room's six-digit code, asked from the server when the invite opens (asking renews it for 24 hours).
 * null while it loads and when there is no code server (the local Go server): the code UI is hidden then.
 */
export function useRoomCode(space: string): string | null {
  const [code, setCode] = useState<string | null>(codes.get(space) ?? null)
  useEffect(() => {
    let live = true
    api<{ code?: string }>('/code', 'POST', { room: space })
      .then((r) => {
        if (typeof r.code !== 'string' || !/^\d{6}$/.test(r.code)) return
        codes.set(space, r.code)
        if (live) setCode(r.code)
      })
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [space])
  return code
}

/** What a code points to: the room, 'none' for a code nobody has, 'error' when the server cannot be reached. */
export async function lookupCode(code: string): Promise<string | 'none' | 'error'> {
  try {
    const r = await api<{ room?: string }>(`/code/${encodeURIComponent(code)}`)
    return typeof r.room === 'string' && SPACE_RE.test(r.room) ? r.room : 'none'
  } catch (e) {
    return (e as { status?: number }).status === 404 ? 'none' : 'error'
  }
}

export type Typed = { kind: 'code'; code: string } | { kind: 'room'; space: string } | null

/** What was typed or pasted in a "join" field: a six-digit code ("482 913"), a room link, or a room name. */
export function readJoinInput(text: string): Typed {
  const s = text.trim()
  if (!s) return null
  const digits = s.replace(/[\s-]/g, '')
  if (/^\d{6}$/.test(digits)) return { kind: 'code', code: digits }
  const m = /\/r\/([^/?#\s]+)/.exec(s)
  let raw = s
  if (m) {
    try {
      raw = decodeURIComponent(m[1])
    } catch {
      raw = m[1]
    }
  }
  const space = finalizeSpace(raw)
  return SPACE_RE.test(space) ? { kind: 'room', space } : null
}

export type CodeState = 'idle' | 'looking' | 'none' | 'error'

/**
 * Feed it what is in a join field. When it is a six-digit code it asks the server and calls `onRoom` with the room
 * (no tap needed); `state` says what to show meanwhile. A later input cancels an earlier answer.
 */
export function useCodeJoin(onRoom: (space: string) => void) {
  const [state, setState] = useState<CodeState>('idle')
  const seq = useRef(0)
  const cb = useRef(onRoom)
  cb.current = onRoom
  const check = useCallback((text: string) => {
    const mine = ++seq.current
    const typed = readJoinInput(text)
    if (typed?.kind !== 'code') return setState('idle')
    setState('looking')
    void lookupCode(typed.code).then((r) => {
      if (mine !== seq.current) return
      if (r === 'none' || r === 'error') return setState(r)
      setState('idle')
      cb.current(r)
    })
  }, [])
  return { state, check }
}

/** The code, big, for reading out loud. A tap copies it. */
export function RoomCode({ space }: { space: string }) {
  const code = useRoomCode(space)
  const [copied, setCopied] = useState(false)
  const timer = useRef(0)
  useEffect(() => () => window.clearTimeout(timer.current), [])
  if (!code) return null
  const copy = async () => {
    tap()
    try {
      await navigator.clipboard.writeText(code)
      setCopied(true)
      window.clearTimeout(timer.current)
      timer.current = window.setTimeout(() => setCopied(false), 1800)
    } catch {
      setCopied(false)
    }
  }
  return (
    <button type="button" className="hm-code" aria-label={t('Room code {code}. Tap to copy', { code: code.split('').join(' ') })} onClick={() => void copy()}>
      <span className="hm-code-n" aria-hidden="true">{spacedCode(code)}</span>
      <span className="hm-code-h" aria-live="polite">{copied ? t('Copied') : t('Room code')}</span>
    </button>
  )
}

export function InviteLink({ space, inline }: { space: string; inline?: boolean }) {
  const [copied, setCopied] = useState(false)
  const timer = useRef(0)
  useEffect(() => () => window.clearTimeout(timer.current), [])
  const canShare = typeof navigator.share === 'function'
  const url = roomLink(space)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url)
      setCopied(true)
      window.clearTimeout(timer.current)
      timer.current = window.setTimeout(() => setCopied(false), 1800)
    } catch {
      setCopied(false)
    }
  }
  const share = () => void navigator.share({ title: 'Callout', text: t('Join {room} on Callout', { room: spaceTitle(space) }), url }).catch(() => undefined)
  if (!canShare) return <Btn inline={inline} size={inline ? 'md' : undefined} icon="link" label={copied ? t('Copied') : t('Copy link')} aria-live="polite" onClick={() => void copy()} />
  return (
    <div className="hm-share">
      <Btn inline={inline} size={inline ? 'md' : undefined} icon="link" label={t('Share')} onClick={share} />
      <IconButton icon={copied ? 'check' : 'copy'} size="lg" tip label={copied ? t('Copied') : t('Copy link')} onClick={() => void copy()} />
    </div>
  )
}
