import '@/ui/screens/account.css'
import '@/ui/screens/trays.css'
import { useState, type CSSProperties } from 'react'
import { Glyph, Icon } from '@/components/Icon'
import { PersonCircle } from '@/components/PersonCircle'
import { Btn, Row, TextField } from '@/components/tray/ui'
import { Note } from '@/ui/kit'
import { api, ApiError, devSignIn, markKept, personIndex, providerUrl, saveLook, useAccount } from '@/lib/account'
import { colorVar, GLYPHS, OBJECT_COLORS, type GlyphName, type ObjectColor } from '@/lib/identity'
import { settingsStore } from '@/lib/settings'
import { select, success, warn } from '@/lib/haptics'
import { t } from '@/lib/i18n'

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
export const say = (e: unknown) => t(e instanceof ApiError ? (SAY[e.code] ?? 'That did not work. Try again.') : 'The server could not be reached.')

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
  if (!any) return quiet ? null : <Note>{t('Signing in is not set up on this server.')}</Note>
  return (
    <div className="ui-stack">
      {providers.telegram && <Row icon="send" tint="var(--blue)" label={t('Continue with Telegram')} onClick={() => go(providerUrl('telegram', next, kind))} />}
      {providers.google && <Row icon="user" tint="var(--red)" label={t('Continue with Google')} onClick={() => go(providerUrl('google', next, kind))} />}
      {providers.test && <Row icon="flask" tint="var(--graphite)" label={t('Dev sign-in')} disabled={busy} onClick={dev} />}
      {bad && (
        <Note tone="bad" role="status" className="ac-gap">
          {bad}
        </Note>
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
    <form className="tr-form" onSubmit={save}>
      <div className="tr-person">
        <PersonCircle name={name} color={personIndex(color)} glyph={glyph} size={88} />
      </div>
      <TextField label={t('Your name')} placeholder={t('Your name')} maxLength={24} autoComplete="nickname" value={name} onChange={(e) => setName(e.target.value)} />
      <div className="tr-pick" data-kind="glyph" role="radiogroup" aria-label={t('Glyph')} style={{ '--c': colorVar(color) } as CSSProperties}>
        {GLYPHS.map((g) => (
          <button key={g} type="button" className="tr-gp" role="radio" aria-label={g} aria-checked={glyph === g} onClick={() => (select(), setGlyph(g))}>
            <Glyph name={g} size={22} />
          </button>
        ))}
      </div>
      <div className="tr-pick" data-kind="color" role="radiogroup" aria-label={t('Colour')}>
        {OBJECT_COLORS.map((c) => (
          <button key={c} type="button" className="tr-cp" data-c={c} role="radio" aria-label={c} aria-checked={color === c} style={{ '--c': colorVar(c) } as CSSProperties} onClick={() => (select(), setColor(c))}>
            <span className="tk" aria-hidden="true">
              <Icon name="check" size={22} stroke={2.5} />
            </span>
          </button>
        ))}
      </div>
      {bad && (
        <Note tone="bad" role="status">
          {bad}
        </Note>
      )}
      <Btn label={label} type="submit" disabled={busy || !name.trim()} />
    </form>
  )
}

export function Notice({ text, kind = 'note' }: { text: string; kind?: 'note' | 'bad' }) {
  return (
    <Note tone={kind === 'bad' ? 'bad' : undefined} role="status">
      {t(text)}
    </Note>
  )
}

