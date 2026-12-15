import { useCallback, useEffect, useRef, useState } from 'react'
import { Icon } from '@/components/Icon'
import { PersonCircle } from '@/components/PersonCircle'
import { LookForm, Notice, say, SignInOptions, startingLook } from '@/components/account/account-ui'
import { QrSignIn } from '@/components/account/QrSignIn'
import { QrDots } from '@/components/tray/QrDots'
import { tray } from '@/components/tray/tray-store'
import { Btn, Row, ToggleRow } from '@/components/tray/ui'
import { api, isPhoneDevice, personIndex, refreshFriends, refreshSquads, setInvisible, signOut, useAccount, type Friend } from '@/lib/account'
import { colorVar } from '@/lib/identity'
import { leaveSession } from '@/lib/join'
import { navigate } from '@/lib/router'
import { sessionStore } from '@/lib/session-state'
import { useStore } from '@/lib/store'
import { success, warn } from '@/lib/haptics'
import { timeAgo } from '@/lib/recent'

/* ------------------------------------------------------------------ sign in */

function SignInBody() {
  const user = useAccount((s) => s.user)
  const providers = useAccount((s) => s.providers)
  const phone = isPhoneDevice()
  const others = providers.telegram || providers.google || providers.test
  // Signed in while this step was open (a provider, the dev sign-in): show the account instead.
  useEffect(() => {
    if (user) tray.go('account')
  }, [user])
  return (
    <div>
      {!phone && <QrSignIn />}
      {phone && <p className="note" style={{ margin: '-4px 4px 14px' }}>Keep your squads and friends, on this phone for a year.</p>}
      {!phone && others && <div className="sep">or</div>}
      {(phone || others) && <SignInOptions next="/" kind={phone ? 'phone' : 'pc'} />}
      {!phone && <p className="note" style={{ margin: '14px 4px 0', textAlign: 'center' }}>On a shared computer you stay signed in for 12 hours.</p>}
    </div>
  )
}

/* ------------------------------------------------------------------ account */

/** A new account is sent to the look picker once; backing out of it must not bounce it there again. */
let askedLook = false

function AccountBody() {
  const user = useAccount((s) => s.user)
  const friends = useAccount((s) => s.friends.length)
  const incoming = useAccount((s) => s.incoming.length)
  const kind = useAccount((s) => s.deviceKind)
  useEffect(() => {
    if (!user) tray.go('signin')
    // A new account picks its name, colour and glyph first.
    else if ((!user.color || !user.glyph) && !askedLook) {
      askedLook = true
      tray.go('profile')
    }
  }, [user])
  if (!user) return null
  return (
    <div>
      <div className="ptop">
        <PersonCircle name={user.name} color={personIndex(user.color)} glyph={user.glyph} size={72} />
        <div className="nm">{user.name}</div>
        <div className="sub">{kind === 'pc' ? 'Signed in on this computer for 12 hours' : 'Signed in on this phone'}</div>
      </div>
      <div className="stack">
        <Row icon="user" label="Name and look" onClick={() => tray.go('profile')} />
        <Row icon="users" label="Friends" value={incoming > 0 ? `${incoming} new` : friends > 0 ? String(friends) : ''} onClick={() => tray.go('friends')} />
        <Row icon="monitor" label="Devices" onClick={() => tray.go('devices')} />
        <ToggleRow icon="moon" label="Appear offline" hint="Friends do not see when you are online" on={user.invisible} onChange={(v) => void setInvisible(v)} />
        <Row
          icon="leave"
          label="Sign out"
          chevron={false}
          onClick={async () => {
            await signOut()
            tray.close()
          }}
        />
      </div>
    </div>
  )
}

function ProfileBody() {
  const user = useAccount((s) => s.user)
  if (!user) return null
  const start = user.color && user.glyph ? { name: user.name, color: user.color, glyph: user.glyph } : startingLook(user.name)
  return <LookForm initial={start} label="Save" onSaved={() => (trayBackOrClose(), undefined)} />
}
const trayBackOrClose = () => tray.back()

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
  const me = useAccount((s) => s.deviceKind)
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
  const everywhere = async () => {
    setBusy('*')
    try {
      await api('/devices/revoke-all', 'POST', {})
      await signOut()
      tray.close()
    } catch (e) {
      setBad(say(e))
      setBusy('')
    }
  }
  return (
    <div>
      <p className="note" style={{ margin: '-4px 4px 14px' }}>Your phone stays signed in for a year. A shared computer lasts 12 hours. Sign out any of them here.</p>
      {bad && <Notice kind="bad" text={bad} />}
      <div className="stack">
        {(list ?? []).map((d) => (
          <div className="devrow" key={d.id} data-device={d.kind}>
            <Icon name={d.kind === 'pc' ? 'monitor' : 'phone'} />
            <div className="tx">
              <b>{d.label}</b>
              <small>
                {d.current ? 'This device' : d.kind === 'pc' ? 'Shared computer' : 'Phone'}
                {d.city ? `, ${d.city}` : ''}
                {d.current ? '' : `, ${timeAgo(d.lastSeen)}`}
              </small>
            </div>
            <button type="button" className="out" disabled={busy !== ''} aria-label={`Sign out ${d.label}`} onClick={() => void out(d)}>
              Sign out
            </button>
          </div>
        ))}
        {list === null && !bad && <p className="note" style={{ margin: '0 4px' }}>Loading</p>}
      </div>
      {me === 'phone' && list && list.length > 1 && <Btn className="mt" tone="quiet" label="Sign out everywhere" disabled={busy !== ''} onClick={() => void everywhere()} />}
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
      if (navigator.share && isPhoneDevice()) await navigator.share({ title: 'Callout', text: 'Be my friend on Callout', url: full }).catch(() => undefined)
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
    <div>
      {bad && <Notice kind="bad" text={bad} />}
      {incoming.length > 0 && (
        <div className="stack" style={{ marginBottom: 14 }}>
          {incoming.map((f) => (
            <div className="memrow" key={f.uid}>
              <PersonCircle name={f.name} color={personIndex(f.color)} glyph={f.glyph} size={36} />
              <div className="tx">
                <b>{f.name}</b>
                <small>Wants to be your friend</small>
              </div>
              <div className="acts">
                <button type="button" className="act" onClick={() => void act('/friends/accept', f)}>
                  Accept
                </button>
                <button type="button" className="act bad" aria-label={`Decline ${f.name}`} onClick={() => void act('/friends/remove', f)}>
                  No
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
      <div className="stack">
        {friends.map((f) => (
          <div className="memrow" key={f.uid}>
            <PersonCircle name={f.name} color={personIndex(f.color)} glyph={f.glyph} size={36} />
            <div className="tx">
              <b>{f.name}</b>
            </div>
            <div className="acts">
              <button type="button" className="act bad" aria-label={`Remove ${f.name} from friends`} onClick={() => void act('/friends/remove', f)}>
                Remove
              </button>
            </div>
          </div>
        ))}
        {friends.length === 0 && incoming.length === 0 && <p className="note" style={{ margin: '0 4px 8px' }}>No friends yet. People in your squads can be added from the squad, or send your link.</p>}
      </div>
      <Btn className="mt" label={copied ? 'Copied' : 'Copy my friend link'} onClick={() => void copy()} aria-live="polite" />
      {link && <p className="note num" style={{ margin: '10px 4px 0', textAlign: 'center', wordBreak: 'break-all' }}>{link.replace(/^https?:\/\//, '')}</p>}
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
    <div>
      {bad && <Notice kind="bad" text={bad} />}
      <div className="stack">
        {sq.members.map((m) => {
          const self = m.uid === me
          const isFriend = friends.some((f) => f.uid === m.uid)
          return (
            <div className={`memrow${self ? '' : ' wide'}`} key={m.uid} data-uid={m.uid}>
              <PersonCircle name={m.name} color={personIndex(m.color as never)} glyph={m.glyph as never} size={36} />
              <div className="tx">
                <b>{self ? `${m.name} (you)` : m.name}</b>
                <small>{m.role === 'host' ? 'Host' : 'Member'}</small>
              </div>
              {!self && (
                <div className="acts">
                  {!isFriend && (
                    <button
                      type="button"
                      className="act"
                      disabled={asked.has(m.uid)}
                      aria-label={`Add ${m.name} as a friend`}
                      onClick={() => void run(() => api('/friends/request', 'POST', { uid: m.uid }), () => setAsked(new Set(asked).add(m.uid)))}
                    >
                      {asked.has(m.uid) ? 'Asked' : 'Add'}
                    </button>
                  )}
                  {host && (
                    <button type="button" className="act" aria-label={`Make ${m.name} host`} onClick={() => (armed === `h${m.uid}` ? void run(() => api(`/squads/${id}/transfer`, 'POST', { uid: m.uid })) : setArmed(`h${m.uid}`))}>
                      {armed === `h${m.uid}` ? 'Sure?' : 'Make host'}
                    </button>
                  )}
                  {host && (
                    <button type="button" className="act bad" aria-label={`Remove ${m.name}`} onClick={() => (armed === `k${m.uid}` ? void run(() => api(`/squads/${id}/kick`, 'POST', { uid: m.uid })) : setArmed(`k${m.uid}`))}>
                      {armed === `k${m.uid}` ? 'Sure?' : 'Remove'}
                    </button>
                  )}
                </div>
              )}
            </div>
          )
        })}
      </div>
      <div className="stack mt">
        {host && <ToggleRow icon="lock" label="Lock the squad" hint="Nobody new can join, even with the link" on={sq.locked} onChange={(v) => void run(() => api(`/squads/${id}`, 'PATCH', { locked: v }))} />}
        {host && <Row icon="link" label="Invite link" onClick={() => tray.go('squadinvite', { space })} />}
      </div>
      <div className="stack mt">
        {sq.members.length > 1 || !host ? (
          <Btn tone="danger" label="Leave squad" onClick={() => void run(() => api(`/squads/${id}/leave`, 'POST', {}), () => void left())} />
        ) : null}
        {host && (
          <Btn tone="quiet" label={armed === 'del' ? 'Tap again to delete the squad' : 'Delete squad'} onClick={() => (armed === 'del' ? void run(() => api(`/squads/${id}`, 'DELETE', {}), () => void left()) : setArmed('del'))} />
        )}
      </div>
      {host && sq.members.length > 1 && <p className="note" style={{ margin: '12px 4px 0' }}>To leave as host, make someone else host first.</p>}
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
    <div>
      {bad && <Notice kind="bad" text={bad} />}
      {link ? <QrDots text={link} color={colorVar(sq?.color === 'graphite' || !sq ? 'violet' : sq.color)} label={`QR code for the invite to ${sq?.name ?? 'the squad'}`} intro /> : <div className="qr" style={{ aspectRatio: '1', padding: 0 }} aria-hidden="true" />}
      <div className="linkrow num">
        <Icon name="link" size={18} />
        <span>{link.replace(/^https?:\/\//, '') || ' '}</span>
      </div>
      <Btn label={copied ? 'Copied' : 'Copy link'} disabled={!link} onClick={() => void copy()} aria-live="polite" />
      <p className="note" style={{ margin: '12px 4px 0', textAlign: 'center' }}>The link works for 7 days, and a new one replaces it.</p>
    </div>
  )
}

/** Loaded on first use by account-defs.tsx, so none of this is in the first download. */
export const BODIES = { signin: SignInBody, account: AccountBody, profile: ProfileBody, devices: DevicesBody, friends: FriendsBody, squad: SquadBody, squadinvite: SquadInviteBody }
