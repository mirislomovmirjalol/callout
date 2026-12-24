// How a room is shared: its link (the system share sheet where there is one, the clipboard otherwise) and its word
// name, which is easy to say aloud ("billz", "squad of tash"). The name needs a server with the name API (the Worker and
// the Go server have it); without it the name UI stays hidden. Old six-digit codes still open rooms from the join field.
// The invite itself (the word, Copy link, Share, the QR) is the invite step in tray/steps.tsx.
import { useCallback, useEffect, useRef, useState } from 'react'
import '@/ui/screens/home.css'
import { Btn, IconButton, Note, TextField } from '@/ui/kit'
import { api } from '@/lib/account/account'
import { spaceTitle } from '@/lib/room/identity'
import { t } from '@/lib/i18n'
import { SPACE_RE } from '@/lib/app/router'
import { readJoinInput, type Typed } from '@/lib/room/names-core'
import { changeName, checkName, lookupName, type NameCheck } from '@/lib/room/names'

export { readJoinInput, type Typed }

export const roomLink = (space: string) => `${location.origin}/r/${space}`

/** What an old six-digit code points to: the room, 'none' for a code nobody has, 'error' when the server cannot be reached. */
async function lookupCode(code: string): Promise<string | 'none' | 'error'> {
  try {
    const r = await api<{ room?: string }>(`/code/${encodeURIComponent(code)}`)
    return typeof r.room === 'string' && SPACE_RE.test(r.room) ? r.room : 'none'
  } catch (e) {
    return (e as { status?: number }).status === 404 ? 'none' : 'error'
  }
}

export type CodeState = 'idle' | 'looking' | 'none' | 'error'

/**
 * Feed it what is in a join field. `check` (on every change) asks the server for what is complete by itself: an old
 * six-digit code or a pasted short link. `resolve` (Enter or the Join button) also asks for a typed name, which is
 * never looked up while it is typed ("bil" could be somebody's room). `onRoom` gets the room; `state` says what to
 * show meanwhile. A later input cancels an earlier answer.
 */
export function useNameJoin(onRoom: (space: string) => void) {
  const [state, setState] = useState<CodeState>('idle')
  const seq = useRef(0)
  const cb = useRef(onRoom)
  cb.current = onRoom
  const ask = useCallback((typed: Typed, mine: number) => {
    if (typed?.kind !== 'code' && typed?.kind !== 'name') return false
    setState('looking')
    void (typed.kind === 'code' ? lookupCode(typed.code) : lookupName(typed.name)).then((r) => {
      if (mine !== seq.current) return
      if (r === 'none' || r === 'error') return setState(r)
      setState('idle')
      cb.current(r)
    })
    return true
  }, [])
  const check = useCallback(
    (text: string) => {
      const mine = ++seq.current
      const typed = readJoinInput(text)
      if (typed?.kind === 'code' || (typed?.kind === 'name' && typed.link)) ask(typed, mine)
      else setState('idle')
    },
    [ask],
  )
  const resolve = useCallback((text: string) => ask(readJoinInput(text), ++seq.current), [ask])
  return { state, check, resolve }
}

/** Type a new word: it says as you type whether it is free (a word the room already has counts as free). */
export function NameEditor({ space, name, onDone, className }: { space: string; name: string; onDone: (name?: string) => void; className?: string }) {
  const [text, setText] = useState(name.replace(/-/g, ' '))
  const [check, setCheck] = useState<NameCheck | 'wait'>('mine')
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const seq = useRef(0)
  const type = (v: string) => {
    setText(v)
    setFailed(false)
    const mine = ++seq.current
    setCheck('wait')
    window.setTimeout(() => {
      if (mine === seq.current) void checkName(space, v).then((r) => mine === seq.current && setCheck(r))
    }, 350)
  }
  const save = async (e?: React.FormEvent) => {
    e?.preventDefault()
    if (busy || (check !== 'free' && check !== 'mine')) return
    setBusy(true)
    const r = await changeName(space, text)
    setBusy(false)
    if (typeof r === 'object') return onDone(r.name)
    setCheck(r === 'error' ? 'error' : r)
    setFailed(r === 'error')
  }
  const msg =
    check === 'free' ? t('This name is free.')
    : check === 'taken' ? t('This name is not available.')
    : check === 'bad' ? t('Use 3 or more letters, no digits.')
    : check === 'error' || failed ? t('Could not reach the server. Try again.')
    : ''
  return (
    <form className={className} onSubmit={(e) => void save(e)} style={{ display: 'grid', gap: 'var(--s-3)', width: '100%' }}>
      <TextField label={t('Room name')} placeholder={t('Room name')} maxLength={40} autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} enterKeyHint="done" autoFocus value={text} invalid={check === 'taken' || check === 'bad'} onChange={(e) => type(e.target.value)} />
      {msg && <Note small tone={check === 'free' ? 'good' : 'bad'} role="status">{msg}</Note>}
      <div style={{ display: 'flex', gap: 'var(--s-3)', justifyContent: 'center' }}>
        <Btn inline size="md" tone="quiet" label={t('Cancel')} type="button" onClick={() => onDone()} />
        <Btn inline size="md" label={t('Save')} type="submit" disabled={busy || (check !== 'free' && check !== 'mine')} />
      </div>
    </form>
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
