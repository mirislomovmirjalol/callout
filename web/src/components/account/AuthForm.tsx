import { useId, useState, type FormEvent } from 'react'
import { SignInOptions } from '@/components/account/account-ui'
import { QrSignIn } from '@/components/account/QrSignIn'
import { Btn, ToggleRow } from '@/components/tray/ui'
import { useMediaQuery } from '@/hooks/use-media-query'
import { ApiError, passwordLogin, passwordSignUp, useAccount } from '@/lib/account'
import { success, warn } from '@/lib/haptics'
import { cn } from '@/lib/utils'

export type AuthMode = 'in' | 'up'

export const USERNAME_RE = /^[a-z0-9_]{3,20}$/

interface Problem {
  field: 'username' | 'password' | 'form'
  text: string
}

/** What a server answer means to a person, and which field it belongs next to. */
export function authProblem(e: unknown): Problem {
  const code = e instanceof ApiError ? e.code : ''
  switch (code) {
    case 'bad_username':
      return { field: 'username', text: 'Use 3 to 20 letters, numbers or underscores.' }
    case 'weak_password':
      return { field: 'password', text: 'Use at least 8 characters.' }
    case 'username_taken':
      return { field: 'username', text: 'That name is taken. Try another one.' }
    case 'wrong_login':
      return { field: 'password', text: 'The username or password is wrong.' }
    case 'slow_down':
      return { field: 'form', text: 'Too many tries. Wait a minute and try again.' }
  }
  if (e instanceof ApiError) return { field: 'form', text: 'That did not work. Try again.' }
  return { field: 'form', text: 'Could not reach the server. Check your connection and try again.' }
}

/** What can be said before the request is sent. Null: fine. */
export function checkFields(mode: AuthMode, username: string, password: string): Problem | null {
  if (!username) return { field: 'username', text: 'Type your username.' }
  if (mode === 'up' && !USERNAME_RE.test(username)) return { field: 'username', text: 'Use 3 to 20 letters, numbers or underscores.' }
  if (!password) return { field: 'password', text: 'Type your password.' }
  if (mode === 'up' && password.length < 8) return { field: 'password', text: 'Use at least 8 characters.' }
  if (password.length > 128) return { field: 'password', text: 'Use at most 128 characters.' }
  return null
}

interface FieldProps {
  label: string
  name: string
  value: string
  onChange: (v: string) => void
  autoComplete: string
  error?: string
  hint?: string
  password?: boolean
  maxLength?: number
  enterKeyHint?: 'next' | 'go'
  autoFocus?: boolean
}

/** A labelled field. The error sits right under it, in plain words, and is announced. */
export function AuthField({ label, name, value, onChange, autoComplete, error, hint, password, maxLength, enterKeyHint, autoFocus }: FieldProps) {
  const id = useId()
  const note = `${id}-note`
  const [shown, setShown] = useState(false)
  const text = error ?? hint
  return (
    <div className="afield">
      <label htmlFor={id}>{label}</label>
      <div className="field" data-invalid={error ? true : undefined}>
        <input
          id={id}
          name={name}
          type={password && !shown ? 'password' : 'text'}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          autoComplete={autoComplete}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint={enterKeyHint}
          maxLength={maxLength}
          autoFocus={autoFocus}
          aria-invalid={error ? true : undefined}
          aria-describedby={text ? note : undefined}
        />
        {password && (
          <button type="button" className="eye" aria-pressed={shown} aria-label={shown ? 'Hide password' : 'Show password'} onClick={() => setShown((v) => !v)}>
            {shown ? 'Hide' : 'Show'}
          </button>
        )}
      </div>
      <p id={note} className={cn('anote', error && 'bad')} role={error ? 'alert' : undefined}>
        {text ?? ''}
      </p>
    </div>
  )
}

interface Props {
  mode: AuthMode
  /** The person wants the other form. */
  onMode: (mode: AuthMode) => void
  /** Where a provider sign-in comes back to. */
  next: string
  /** Signed in or created. The form is removed right after, so the browser offers to save the password. */
  onDone: () => void
  /** Club PCs can show a QR for a phone instead. */
  onPhone?: () => void
  /** The phone approval page always keeps you signed in: it needs a personal phone. */
  alwaysKeep?: boolean
}

/**
 * Username and password, one form for both. A real <form> with the right autocomplete values: Enter submits, iCloud
 * Keychain and Chrome fill it and offer to save it once the form is gone. On touch you stay signed in; with a mouse
 * "Keep me signed in" starts off, because the PC may be a club's.
 */
export function AuthForm({ mode, onMode, next, onDone, onPhone, alwaysKeep }: Props) {
  const mouse = useMediaQuery('(hover: hover) and (pointer: fine)')
  const providers = useAccount((s) => s.providers)
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [keepChoice, setKeep] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<Problem | null>(null)
  const up = mode === 'up'
  const keep = alwaysKeep || !mouse || keepChoice
  const others = providers.telegram || providers.google || providers.test

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (busy) return
    const name = username.trim().toLowerCase()
    const bad = checkFields(mode, name, password)
    if (bad) {
      setProblem(bad)
      warn()
      const form = e.currentTarget as HTMLFormElement
      ;(form.elements.namedItem(bad.field === 'password' ? 'password' : 'username') as HTMLInputElement | null)?.focus()
      return
    }
    setBusy(true)
    setProblem(null)
    try {
      await (up ? passwordSignUp : passwordLogin)({ username: name, password, keep })
      success()
      onDone()
    } catch (err) {
      setProblem(authProblem(err))
      warn()
      setBusy(false)
    }
  }

  return (
    <div className="auth">
      {!up && mouse && onPhone && (
        <>
          <QrSignIn />
          <div className="sep">or use a username</div>
        </>
      )}
      {others && (
        <>
          <SignInOptions next={next} kind={mouse ? 'pc' : 'phone'} quiet onDone={onDone} />
          <div className="sep">or use a username</div>
        </>
      )}
      <form onSubmit={submit} noValidate aria-label={up ? 'Create account' : 'Sign in'}>
        <AuthField
          label="Username"
          name="username"
          value={username}
          onChange={(v) => setUsername(v.toLowerCase())}
          autoComplete="username"
          maxLength={up ? 20 : 40}
          enterKeyHint="next"
          error={problem?.field === 'username' ? problem.text : undefined}
          hint={up ? '3 to 20 letters, numbers or underscores' : undefined}
        />
        <AuthField
          label="Password"
          name="password"
          value={password}
          onChange={setPassword}
          autoComplete={up ? 'new-password' : 'current-password'}
          maxLength={128}
          enterKeyHint="go"
          password
          error={problem?.field === 'password' ? problem.text : undefined}
          hint={up ? 'At least 8 characters' : undefined}
        />
        {mouse && !alwaysKeep && <ToggleRow label="Keep me signed in" hint="Leave off at a club" on={keepChoice} onChange={setKeep} />}
        {problem?.field === 'form' && (
          <p className="anote bad" role="alert" style={{ margin: '8px 4px 0' }}>
            {problem.text}
          </p>
        )}
        <Btn type="submit" className="go" label={busy ? (up ? 'Creating account' : 'Signing in') : up ? 'Create account' : 'Sign in'} disabled={busy} aria-busy={busy || undefined} />
      </form>
      <div className="stack mt">
        <Btn tone="quiet" label={up ? 'I have an account' : 'Create an account'} disabled={busy} onClick={() => onMode(up ? 'in' : 'up')} />
      </div>
      {up && <p className="note" style={{ margin: '14px 4px 0' }}>No email needed. If you forget it, a phone that is signed in can set a new one.</p>}
    </div>
  )
}
