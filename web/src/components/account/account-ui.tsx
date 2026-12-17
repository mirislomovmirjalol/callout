import '@/design/account.css'
import { useState, type CSSProperties } from 'react'
import { Glyph } from '@/components/Icon'
import { PersonCircle } from '@/components/PersonCircle'
import { Btn, Row, TextField } from '@/components/tray/ui'
import { api, ApiError, devSignIn, markKept, personIndex, providerUrl, saveLook, useAccount } from '@/lib/account'
import { colorVar, GLYPHS, OBJECT_COLORS, type GlyphName, type ObjectColor } from '@/lib/identity'
import { settingsStore } from '@/lib/settings'
import { select, success, warn } from '@/lib/haptics'

export { api, ApiError }

/** What an error code from the server says to a person. */
export const SAY: Record<string, string> = {
  not_signed_in: 'You are signed out. Sign in again.',
  personal_device_only: 'Use your own phone for this. A shared computer cannot.',
  wrong_number: 'That was not the number on the computer. The code is cancelled, so ask the computer for a new one.',
  not_found: 'That link has run out or is wrong.',
  squad_locked: 'The host has locked this squad.',
  squad_full: 'This squad is full.',
  too_many_squads: 'You are in as many squads as an account can hold.',
  slow_down: 'Too fast. Wait a moment and try again.',
  no_shared_squad: 'You can add people you share a squad with, or who sent you an invite link.',
  forbidden: 'Only the host can do that.',
  not_member: 'You are not in that squad.',
  bad_name: 'That name was not accepted.',
}
export const say = (e: unknown) => (e instanceof ApiError ? (SAY[e.code] ?? 'That did not work. Try again.') : 'The server could not be reached.')

/** Telegram and Google (whichever the server has set up), and the dev sign-in on a dev server. Nothing at all when none is on. */
export function SignInOptions({ next, kind, onDone, quiet }: { next: string; kind?: 'phone' | 'pc'; onDone?: () => void; quiet?: boolean }) {
  const providers = useAccount((s) => s.providers)
  const [busy, setBusy] = useState(false)
  const [bad, setBad] = useState('')
  const any = providers.telegram || providers.google || providers.test
  const go = (url: string) => {
    select()
    location.assign(url)
  }
  const dev = async () => {
    setBusy(true)
    setBad('')
    try {
      await devSignIn(settingsStore.get().nickname.trim() || 'Tester', kind)
      markKept(kind !== 'pc')
      onDone?.()
    } catch (e) {
      setBad(say(e))
    }
    setBusy(false)
  }
  if (!any) return quiet ? null : <p className="note" style={{ margin: '0 4px' }}>Signing in is not set up on this server.</p>
  return (
    <div className="stack">
      {providers.telegram && <Row icon="send" label="Continue with Telegram" onClick={() => go(providerUrl('telegram', next, kind))} />}
      {providers.google && <Row icon="user" label="Continue with Google" onClick={() => go(providerUrl('google', next, kind))} />}
      {providers.test && <Row icon="flask" label="Dev sign-in" disabled={busy} onClick={dev} />}
      {bad && (
        <p className="note bad" role="status" style={{ margin: '4px 4px 0' }}>
          {bad}
        </p>
      )}
    </div>
  )
}

/** Name, glyph and colour on a live circle: how a new account starts, and how it changes later. */
export function LookForm({ initial, label, onSaved }: { initial: { name: string; color: ObjectColor; glyph: GlyphName }; label: string; onSaved: () => void }) {
  const [name, setName] = useState(initial.name)
  const [color, setColor] = useState(initial.color)
  const [glyph, setGlyph] = useState(initial.glyph)
  const [busy, setBusy] = useState(false)
  const [bad, setBad] = useState('')
  const save = async (e?: React.FormEvent) => {
    e?.preventDefault()
    const n = name.trim()
    if (!n) return
    setBusy(true)
    setBad('')
    try {
      await saveLook({ name: n, color, glyph })
      success()
      onSaved()
    } catch (err) {
      setBad(say(err))
      warn()
    }
    setBusy(false)
  }
  return (
    <form className="look" onSubmit={save}>
      <div className="ptop">
        <PersonCircle name={name} color={personIndex(color)} glyph={glyph} size={72} />
      </div>
      <TextField label="Your name" placeholder="Your name" maxLength={24} autoComplete="nickname" value={name} onChange={(e) => setName(e.target.value)} />
      <div className="gpick mt" role="radiogroup" aria-label="Glyph">
        {GLYPHS.map((g) => (
          <button key={g} type="button" className="gp" role="radio" aria-label={g} aria-checked={glyph === g} onClick={() => (select(), setGlyph(g))}>
            <Glyph name={g} size={20} />
          </button>
        ))}
      </div>
      <div className="cpick" role="radiogroup" aria-label="Colour">
        {OBJECT_COLORS.map((c) => (
          <button key={c} type="button" className="cp" data-c={c} role="radio" aria-label={c} aria-checked={color === c} style={{ '--c': colorVar(c) } as CSSProperties} onClick={() => (select(), setColor(c))} />
        ))}
      </div>
      {bad && (
        <p className="note bad" role="status" style={{ margin: '0 4px 12px' }}>
          {bad}
        </p>
      )}
      <Btn label={label} type="submit" disabled={busy || !name.trim()} />
    </form>
  )
}

/** A pastable look for an account that has none yet: the colour and glyph its name would get. */
export function startingLook(name: string): { name: string; color: ObjectColor; glyph: GlyphName } {
  let h = 0
  for (const ch of name) h = (h * 31 + (ch.codePointAt(0) ?? 0)) >>> 0
  return { name, color: OBJECT_COLORS[h % OBJECT_COLORS.length], glyph: GLYPHS[(h >>> 4) % GLYPHS.length] }
}

export function Notice({ text, kind = 'note' }: { text: string; kind?: 'note' | 'bad' }) {
  return (
    <p className={`note ${kind === 'bad' ? 'bad' : ''}`} role="status" style={{ margin: '0 4px 12px' }}>
      {text}
    </p>
  )
}

