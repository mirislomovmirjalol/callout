import { useCallback, useEffect, useRef, useState } from 'react'
import { Icon } from '@/components/Icon'
import { PersonCircle } from '@/components/PersonCircle'
import { LookForm, Notice, say } from '@/components/account/account-ui'
import { AuthField, AuthForm, authProblem, type AuthMode } from '@/components/account/AuthForm'
import { QrSignIn } from '@/components/account/QrSignIn'
import { Hit, useGlow } from '@/components/settings/settings-parts'
import { QrDots } from '@/components/tray/QrDots'
import { tray, trayState } from '@/components/tray/tray-store'
import { Btn, Row, Sq, ToggleRow } from '@/components/tray/ui'
import { Info, Note } from '@/ui/kit'
import '@/ui/screens/account.css'
import '@/ui/screens/trays.css'
import { api, ApiError, changePassword, defaultLook, isClubDevice, isPhoneDevice, personIndex, refreshFriends, refreshSquads, setInvisible, signOut, useAccount, type Friend } from '@/lib/account/account'
import { pushNotice } from '@/lib/app/notices'
import { colorVar } from '@/lib/room/identity'
import { leaveSession } from '@/lib/call/join'
import { navigate } from '@/lib/app/router'
import { sessionStore } from '@/lib/call/session-state'
import { useStore } from '@/lib/app/store'
import { success, warn } from '@/lib/app/haptics'
import { timeAgo } from '@/lib/room/recent'
import { t } from '@/lib/i18n'

/* ------------------------------------------------------------------ sign in */

/** One tray: sign in, and the same tray swaps to create an account. On a club PC a QR for a phone is one row away. */
function SignInBody({ mode = 'in' }: { mode?: AuthMode }) {
  const swap = (m: AuthMode) => {
    // Create was reached from Sign in: the back arrow already knows the way.
    if (m === 'in' && trayState.get().depth > 1) tray.back()
    else tray.go('signin', { mode: m })
  }
  return (
    <AuthForm
      mode={mode}
      onMode={swap}
      next="/"
      onPhone={() => tray.go('signin.phone')}
      onDone={() => {
        pushNotice('info', mode === 'up' ? t('Account created.') : t('Signed in.'))
        tray.close()
      }}
    />
  )
}

function PhoneSignInBody() {
  return (
    <div className="ac-page">
      <Note>{t('Scan with a phone that is signed in')}</Note>
      <QrSignIn />
    </div>
  )
}

/* ------------------------------------------------------------------ account */

function AccountBody({ hl }: { hl?: string }) {
  const user = useAccount((s) => s.user)
  const friends = useAccount((s) => s.friends.length)
  const incoming = useAccount((s) => s.incoming.length)
  const kind = useAccount((s) => s.deviceKind)
  const invisible = useAccount((s) => s.user?.invisible ?? false)
  const [busy, setBusy] = useState(false)
  const [bad, setBad] = useState('')
  const root = useGlow(hl)
  useEffect(() => {
    if (!user) tray.go('signin')
  }, [user])
  if (!user) return null
  const club = isClubDevice()
  // Same call as it was on the Devices page: every device is signed out, this one too.
  const everywhere = async () => {
    setBusy(true)
    setBad('')
    try {
      await api('/devices/revoke-all', 'POST', {})
      await signOut()
      tray.close()
    } catch (e) {
      setBad(say(e))
      setBusy(false)
    }
  }
  return (
    <div className="ac-page" ref={root}>
      <div className="tr-person">
        <PersonCircle name={user.name} color={personIndex(user.color)} glyph={user.glyph} size={88} />
        <div className="nm">{user.name}</div>
        <div className="sub">{user.username ? `@${user.username}` : kind === 'pc' ? t('Signed in on this computer for 12 hours') : t('Signed in on this phone')}</div>
      </div>
      {bad && <Notice kind="bad" text={bad} />}
      <div className="ui-stack">
        <Hit id="look">
          <Row icon="user" tint="var(--blue)" label={t('Name and look')} onClick={() => tray.go('profile')} />
        </Hit>
        <Hit id="friends">
          <Row icon="users" tint="var(--green)" label={t('Friends')} value={incoming > 0 ? t('{n} new', { n: incoming }) : friends > 0 ? String(friends) : ''} onClick={() => tray.go('friends')} />
        </Hit>
        <Hit id="devices">
          <Row icon="monitor" tint="var(--indigo)" label={t('Devices')} onClick={() => tray.go('devices')} />
        </Hit>
        {user.username && (
          <Hit id="password">
            <Row icon="lock" tint="var(--violet)" label={t('Change password')} onClick={() => tray.go('password')} />
          </Hit>
        )}
        <Hit id="offline">
          <ToggleRow icon="moon" tint="var(--indigo)" label={t('Appear offline')} hint={t('Friends do not see when you are online')} on={invisible} onChange={(v) => void setInvisible(v)} />
        </Hit>
      </div>
      <div className="ui-stack">
        <Hit id="signout">
          <Row
            icon="leave"
            tint="var(--red)"
            tone="danger"
            label={t('Sign out')}
            chevron={false}
            onClick={async () => {
              await signOut()
              tray.close()
            }}
          />
        </Hit>
        {kind === 'phone' && (
          <Hit id="signoutall">
            <Btn tone="quiet" label={t('Sign out everywhere')} disabled={busy} onClick={() => void everywhere()} />
          </Hit>
        )}
      </div>
      {club && <Note>{t('Shared computer. Signing out clears your rooms and name.')}</Note>}
    </div>
  )
}

function ProfileBody() {
  const user = useAccount((s) => s.user)
  if (!user) return null
  const start = user.color && user.glyph ? { name: user.name, color: user.color, glyph: user.glyph } : { name: user.name, ...defaultLook(user) }
  return <LookForm initial={start} label={t('Save')} onSaved={() => (trayBackOrClose(), undefined)} />
}
const trayBackOrClose = () => tray.back()

/* ------------------------------------------------------------------ password */

function PasswordBody() {
  const user = useAccount((s) => s.user)
  const club = isClubDevice()
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<{ field: 'current' | 'next' | 'form'; text: string } | null>(null)
  if (!user?.username) return null
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busy) return
    if (club && !current) return setProblem({ field: 'current', text: t('Type your current password.') })
    if (next.length < 8) return setProblem({ field: 'next', text: 'Use at least 8 characters.' })
    setBusy(true)
    setProblem(null)
    try {
      await changePassword(next, club ? current : undefined)
      success()
      pushNotice('info', t('Password changed. Your other devices are signed out.'))
      tray.back()
    } catch (err) {
      warn()
      const code = err instanceof ApiError ? err.code : ''
      if (code === 'wrong_login' || code === 'wrong_password') setProblem({ field: 'current', text: t('That is not your current password.') })
      else if (code === 'weak_password') setProblem({ field: 'next', text: t('Use at least 8 characters.') })
      else setProblem({ field: 'form', text: authProblem(err).text })
      setBusy(false)
    }
  }
  return (
    <form className="auth" onSubmit={submit} noValidate aria-label={t('Change password')}>
      {/* Lets a password manager update the right entry. */}
      <input className="ac-vh" type="text" name="username" autoComplete="username" value={user.username} readOnly tabIndex={-1} aria-hidden="true" />
      {club && <AuthField label={t('Current password')} name="current-password" value={current} onChange={setCurrent} autoComplete="current-password" maxLength={128} enterKeyHint="next" password error={problem?.field === 'current' ? problem.text : undefined} />}
      <AuthField label={t('New password')} name="new-password" value={next} onChange={setNext} autoComplete="new-password" maxLength={128} enterKeyHint="go" password error={problem?.field === 'next' ? problem.text : undefined} />
      {problem?.field === 'form' && (
        <p className="anote bad" role="alert">
          {problem.text}
        </p>
      )}
      <Btn type="submit" className="ac-submit" label={busy ? t('Changing password') : t('Change password')} disabled={busy} aria-busy={busy || undefined} />
      
    </form>
  )
}

/* ------------------------------------------------------------------ devices */

interface Device {
  id: string
  current: boolean
  kind: 'phone' | 'pc'
  label: string
  city: string
  via: string
  lastSeen: number
  expiresAt: number
}

function DevicesBody() {
  const [list, setList] = useState<Device[] | null>(null)
  const [bad, setBad] = useState('')
  const [busy, setBusy] = useState('')
  const load = useCallback(async () => {
    try {
      setList((await api<{ devices: Device[] }>('/devices')).devices)
    } catch (e) {
      setBad(say(e))
    }
  }, [])
  useEffect(() => void load(), [load])
  const out = async (d: Device) => {
    setBusy(d.id)
    setBad('')
    try {
      await api('/devices/revoke', 'POST', { id: d.id })
      success()
      if (d.current) {
        await signOut()
        tray.close()
        return
      }
      await load()
    } catch (e) {
      warn()
      setBad(say(e))
    }
    setBusy('')
  }
  return (
    <div className="ac-page">
      <div className="st-lab">
        <span className="ui-label">{t('Where you are signed in')}</span>
        <Info about={t('Devices')} text={t('A phone stays signed in for a year, a shared computer for 12 hours. Sign out any of them here.')} />
      </div>
      {bad && <Notice kind="bad" text={bad} />}
      <div className="ui-stack">
        {(list ?? []).map((d) => (
          <div className="ac-item" key={d.id} data-device={d.kind}>
            <Sq icon={d.kind === 'pc' ? 'monitor' : 'phone'} color={d.current ? 'var(--green)' : d.kind === 'pc' ? 'var(--indigo)' : 'var(--blue)'} size="lg" />
            <div className="ac-tx">
              <b>{d.label}</b>
              <small>
                {d.current ? t('This device') : d.kind === 'pc' ? t('Shared computer') : t('Phone')}
                {d.city ? `, ${d.city}` : ''}
                {d.current ? '' : `, ${timeAgo(d.lastSeen)}`}
              </small>
            </div>
            <button type="button" className="ac-act bad" disabled={busy !== ''} aria-label={t('Sign out {name}', { name: d.label })} onClick={() => void out(d)}>
              {t('Sign out')}
            </button>
          </div>
        ))}
        {list === null && !bad && <p className="ac-load">{t('Loading')}</p>}
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ friends */

function FriendsBody() {
  const friends = useAccount((s) => s.friends)
  const incoming = useAccount((s) => s.incoming)
  const [link, setLink] = useState('')
  const [copied, setCopied] = useState(false)
  const [bad, setBad] = useState('')
  const copy = async () => {
    setBad('')
    try {
      const r = await api<{ link: string }>('/friends/code', 'POST', {})
      const full = `${location.origin}${r.link}`
      setLink(full)
      if (navigator.share && isPhoneDevice()) await navigator.share({ title: 'Callout', text: t('Be my friend on Callout'), url: full }).catch(() => undefined)
      else await navigator.clipboard.writeText(full)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    } catch (e) {
      setBad(say(e))
    }
  }
  const act = async (path: string, f: Friend) => {
    try {
      await api(path, 'POST', { uid: f.uid })
      await refreshFriends()
    } catch (e) {
      setBad(say(e))
    }
  }
  return (
    <div className="ac-page">
      {bad && <Notice kind="bad" text={bad} />}
      {incoming.length > 0 && (
        <div className="ui-stack">
          {incoming.map((f) => (
            <div className="ac-item" key={f.uid}>
              <PersonCircle name={f.name} color={personIndex(f.color)} glyph={f.glyph} size={40} />
              <div className="ac-tx">
                <b>{f.name}</b>
                <small>{t('Wants to be your friend')}</small>
              </div>
              <div className="ac-acts">
                <button type="button" className="ac-act" onClick={() => void act('/friends/accept', f)}>
                  {t('Accept')}
                </button>
                <button type="button" className="ac-act bad" aria-label={t('Decline {name}', { name: f.name })} onClick={() => void act('/friends/remove', f)}>
                  {t('No')}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
      <div className="ui-stack">
        {friends.map((f) => (
          <div className="ac-item" key={f.uid}>
            <PersonCircle name={f.name} color={personIndex(f.color)} glyph={f.glyph} size={40} />
            <div className="ac-tx">
              <b>{f.name}</b>
            </div>
            <div className="ac-acts">
              <button type="button" className="ac-act bad" aria-label={t('Remove {name} from friends', { name: f.name })} onClick={() => void act('/friends/remove', f)}>
                {t('Remove')}
              </button>
            </div>
          </div>
        ))}
        {friends.length === 0 && incoming.length === 0 && <Note style={{ padding: '0 4px' }}>{t('No friends yet.')}</Note>}
      </div>
      <Btn label={copied ? t('Copied') : t('Copy my friend link')} onClick={() => void copy()} aria-live="polite" />
      {link && <p className="ui-note ui-num ac-copy">{link.replace(/^https?:\/\//, '')}</p>}
    </div>
  )
}

/* ------------------------------------------------------------------ squad settings */

interface Member {
  uid: string
  name: string
  color: string | null
  glyph: string | null
  role: 'host' | 'guest'
}
interface SquadFull {
  id: string
  name: string
  role: 'host' | 'guest'
  locked: boolean
  members: Member[]
}

function SquadBody({ space }: { space: string }) {
  const id = space.replace(/^sq-/, '')
  const me = useAccount((s) => s.user?.id)
  const friends = useAccount((s) => s.friends)
  const live = useStore(sessionStore, (s) => s.squad)
  const [sq, setSq] = useState<SquadFull | null>(null)
  const [bad, setBad] = useState('')
  const [armed, setArmed] = useState('')
  const [asked, setAsked] = useState<Set<string>>(new Set())
  const load = useCallback(async () => {
    try {
      setSq(await api<SquadFull>(`/squads/${id}`))
    } catch (e) {
      setBad(say(e))
    }
  }, [id])
  // Again whenever the room says the squad changed (a kick, a lock, host passed on).
  useEffect(() => void load(), [load, live?.role, live?.locked, live?.name])
  const host = sq?.role === 'host'
  const run = async (fn: () => Promise<unknown>, then?: () => void) => {
    setBad('')
    try {
      await fn()
      success()
      await Promise.all([load(), refreshSquads()])
      then?.()
    } catch (e) {
      warn()
      setBad(say(e))
    }
    setArmed('')
  }
  const left = async () => {
    leaveSession()
    navigate('/')
    tray.close({ noFocus: true })
    await refreshSquads()
  }
  if (!sq) return bad ? <Notice kind="bad" text={bad} /> : null
  return (
    <div className="ac-page">
      {bad && <Notice kind="bad" text={bad} />}
      <div className="ui-stack">
        {sq.members.map((m) => {
          const self = m.uid === me
          const isFriend = friends.some((f) => f.uid === m.uid)
          return (
            <div className="ac-item" data-wrap={self ? undefined : ''} key={m.uid} data-uid={m.uid}>
              <PersonCircle name={m.name} color={personIndex(m.color as never)} glyph={m.glyph as never} size={40} />
              <div className="ac-tx">
                <b>{self ? t('{name} (you)', { name: m.name }) : m.name}</b>
                <small>{m.role === 'host' ? t('Host') : t('Member')}</small>
              </div>
              {!self && (
                <div className="ac-acts">
                  {!isFriend && (
                    <button
                      type="button"
                      className="ac-act"
                      disabled={asked.has(m.uid)}
                      aria-label={t('Add {name} as a friend', { name: m.name })}
                      onClick={() => void run(() => api('/friends/request', 'POST', { uid: m.uid }), () => setAsked(new Set(asked).add(m.uid)))}
                    >
                      {asked.has(m.uid) ? t('Asked') : t('Add')}
                    </button>
                  )}
                  {host && (
                    <button type="button" className="ac-act" aria-label={t('Make {name} host', { name: m.name })} onClick={() => (armed === `h${m.uid}` ? void run(() => api(`/squads/${id}/transfer`, 'POST', { uid: m.uid })) : setArmed(`h${m.uid}`))}>
                      {armed === `h${m.uid}` ? t('Sure?') : t('Make host')}
                    </button>
                  )}
                  {host && (
                    <button type="button" className="ac-act bad" aria-label={t('Remove {name}', { name: m.name })} onClick={() => (armed === `k${m.uid}` ? void run(() => api(`/squads/${id}/kick`, 'POST', { uid: m.uid })) : setArmed(`k${m.uid}`))}>
                      {armed === `k${m.uid}` ? t('Sure?') : t('Remove')}
                    </button>
                  )}
                </div>
              )}
            </div>
          )
        })}
      </div>
      <div className="ui-stack">
        {host && <ToggleRow icon="lock" tint="var(--violet)" label={t('Lock the squad')} hint={t('Nobody new can join, even with the link')} on={sq.locked} onChange={(v) => void run(() => api(`/squads/${id}`, 'PATCH', { locked: v }))} />}
        {host && <Row icon="link" tint="var(--blue)" label={t('Invite link')} onClick={() => tray.go('squadinvite', { space })} />}
      </div>
      <div className="ui-stack">
        {sq.members.length > 1 || !host ? (
          <Btn tone="danger" label={t('Leave squad')} onClick={() => void run(() => api(`/squads/${id}/leave`, 'POST', {}), () => void left())} />
        ) : null}
        {host && (
          <Btn tone="quiet" label={armed === 'del' ? t('Tap again to delete the squad') : t('Delete squad')} onClick={() => (armed === 'del' ? void run(() => api(`/squads/${id}`, 'DELETE', {}), () => void left()) : setArmed('del'))} />
        )}
      </div>
      {host && sq.members.length > 1 && <Note>{t('To leave as host, make someone else host first.')}</Note>}
    </div>
  )
}

function SquadInviteBody({ space }: { space: string }) {
  const id = space.replace(/^sq-/, '')
  const [link, setLink] = useState('')
  const [copied, setCopied] = useState(false)
  const [bad, setBad] = useState('')
  const sq = useAccount((s) => s.squads.find((q) => q.id === id))
  const started = useRef(false)
  useEffect(() => {
    if (started.current) return
    started.current = true
    api<{ invite: string }>(`/squads/${id}/invite`, 'POST', {})
      .then((r) => setLink(`${location.origin}/s/${r.invite}`))
      .catch((e) => setBad(say(e)))
  }, [id])
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    } catch {
      setCopied(false)
    }
  }
  return (
    <div className="tr-body">
      {bad && <Notice kind="bad" text={bad} />}
      {link ? <QrDots text={link} color={colorVar(sq?.color === 'graphite' || !sq ? 'violet' : sq.color)} label={t('QR code for the invite to {name}', { name: sq?.name ?? t('the squad') })} intro /> : <div className="tr-qr" data-wait aria-hidden="true" />}
      <div className="tr-link">
        <Icon name="link" size={18} />
        <span>{link.replace(/^https?:\/\//, '') || ' '}</span>
      </div>
      <Btn label={copied ? t('Copied') : t('Copy link')} disabled={!link} onClick={() => void copy()} aria-live="polite" />
      <p className="ui-note tr-center" style={{ marginTop: 'var(--s-3)' }}>{t('The link works for 7 days.')}</p>
    </div>
  )
}

/** Loaded on first use by account-defs.tsx, so none of this is in the first download. */
export const BODIES = { signin: SignInBody, 'signin.phone': PhoneSignInBody, account: AccountBody, profile: ProfileBody, password: PasswordBody, devices: DevicesBody, friends: FriendsBody, squad: SquadBody, squadinvite: SquadInviteBody }
