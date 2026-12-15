import { useCallback, useEffect, useState, type CSSProperties } from 'react'
import { Glyph, Icon } from '@/components/Icon'
import { LookForm, Notice, say, SignInOptions, startingLook } from '@/components/account/account-ui'
import { Btn } from '@/components/tray/ui'
import { api, loadAccount, refreshFriends, refreshSquads, useAccount } from '@/lib/account'
import { colorVar, GLYPHS, OBJECT_COLORS, type GlyphName, type ObjectColor } from '@/lib/identity'
import { enterSpace } from '@/lib/enter'
import { success, tap, warn } from '@/lib/haptics'
import { navigate } from '@/lib/router'

/**
 * The pages a link opens: `/q/<code>` (a PC asks to be signed in, the phone approves), `/s/<code>` (a squad
 * invite) and `/f/<code>` (a friend invite). Each needs an account, so a signed-out visitor first signs in, and a
 * brand new account picks a name, colour and glyph in the same flow.
 */
export default function LinkPage({ kind, code }: { kind: 'q' | 's' | 'f'; code: string }) {
  const loaded = useAccount((s) => s.loaded)
  const available = useAccount((s) => s.available)
  const user = useAccount((s) => s.user)
  const here = `/${kind}/${code}`
  useEffect(() => void loadAccount(), [])

  let body
  if (!loaded) body = null
  else if (!available) body = <Done title="Accounts are off" text="This server has no accounts." />
  else if (!user) body = <SignedOut kind={kind} here={here} />
  else if (!user.color || !user.glyph) body = <NewAccount />
  else if (kind === 'q') body = <Approve code={code} />
  else if (kind === 's') body = <SquadInvite code={code} />
  else body = <FriendInvite code={code} />

  return (
    <main className="view pg-link" aria-label="Callout">
      <div className="col">
        <div className="lcard">{body}</div>
        <p className="foot-links" style={{ display: 'flex', justifyContent: 'center', marginTop: 20 }}>
          <a
            href="/"
            onClick={(e) => {
              e.preventDefault()
              navigate('/')
            }}
          >
            Home
          </a>
        </p>
      </div>
    </main>
  )
}

function Done({ title, text, icon = 'check', action }: { title: string; text: string; icon?: 'check' | 'x'; action?: { label: string; go: () => void } }) {
  return (
    <div className="sc">
      <div className="done" style={icon === 'x' ? ({ background: 'var(--tile-p)', color: 'var(--text)' } as CSSProperties) : undefined}>
        <Icon name={icon} size={32} stroke={2.25} />
      </div>
      <h1>{title}</h1>
      <p className="lead">{text}</p>
      <Btn label={action?.label ?? 'Home'} onClick={action?.go ?? (() => navigate('/'))} />
    </div>
  )
}

const WHY = {
  q: { h: 'Sign in on your phone', t: 'Then you can approve the computer that showed you this code.' },
  s: { h: 'You are invited to a squad', t: 'Sign in to join it. Your name stays yours.' },
  f: { h: 'A friend invite', t: 'Sign in to accept it.' },
} as const

function SignedOut({ kind, here }: { kind: 'q' | 's' | 'f'; here: string }) {
  const [info, setInfo] = useState<{ label: string; city: string } | null>(null)
  useEffect(() => {
    if (kind !== 'q') return
    api<{ label: string; city: string }>(`/qr/info?code=${encodeURIComponent(here.slice(3))}`)
      .then(setInfo)
      .catch(() => setInfo(null))
  }, [kind, here])
  return (
    <div>
      <h1>{WHY[kind].h}</h1>
      <p className="lead">{WHY[kind].t}</p>
      {info && (
        <div className="who">
          <Icon name="monitor" />
          <div className="tx">
            <b>{info.label}</b>
            <small>{info.city || 'Wants to sign in'}</small>
          </div>
        </div>
      )}
      <SignInOptions next={here} kind="phone" />
    </div>
  )
}

function NewAccount() {
  const user = useAccount((s) => s.user)!
  const [done, setDone] = useState(false)
  if (done) return null
  return (
    <div>
      <h1>Welcome</h1>
      <p className="lead">Pick how you look. Friends see this circle.</p>
      <LookForm initial={startingLook(user.name)} label="Continue" onSaved={() => setDone(true)} />
    </div>
  )
}

/* ------------------------------------------------------------------ the phone approves a PC */

interface Info {
  signedIn: boolean
  personal: boolean
  label: string
  city: string
  requestedAt: number
  expiresAt: number
  choices?: number[]
}

function Approve({ code }: { code: string }) {
  const [info, setInfo] = useState<Info | null | 'gone'>(null)
  const [state, setState] = useState<'ask' | 'busy' | 'ok' | 'no' | 'wrong' | 'err'>('ask')
  const [bad, setBad] = useState('')
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    api<Info>(`/qr/info?code=${encodeURIComponent(code)}`)
      .then(setInfo)
      .catch(() => setInfo('gone'))
  }, [code])
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(id)
  }, [])
  if (info === null) return null
  if (info === 'gone' || (state === 'ask' && info.expiresAt < now - 1000))
    return <Done icon="x" title="This code ran out" text="A code lasts 60 seconds. Look at the computer for a new one." />
  if (!info.personal) return <Done icon="x" title="Use your own phone" text="This device is a shared computer session, so it cannot approve another one." />
  if (state === 'ok') return <Done title="Signed in" text="The computer is signed in. You can put your phone away." />
  if (state === 'no') return <Done icon="x" title="Cancelled" text="Nothing was signed in." />
  if (state === 'wrong') return <Done icon="x" title="That was another number" text="The code is cancelled for safety. Ask the computer for a new one." />

  const pick = async (n: number) => {
    tap()
    setState('busy')
    setBad('')
    try {
      await api('/qr/approve', 'POST', { code, number: n })
      success()
      setState('ok')
    } catch (e) {
      warn()
      if ((e as { code?: string }).code === 'wrong_number') setState('wrong')
      else {
        setBad(say(e))
        setState('err')
      }
    }
  }
  const deny = async () => {
    setState('busy')
    try {
      await api('/qr/deny', 'POST', { code })
    } catch {
      // the code dies by itself
    }
    setState('no')
  }
  const secs = Math.max(0, Math.round((info.expiresAt - now) / 1000))
  return (
    <div>
      <h1>Sign in on this computer?</h1>
      <p className="lead">Pick the number you see on its screen.</p>
      <div className="who">
        <Icon name="monitor" />
        <div className="tx">
          <b>{info.label}</b>
          <small>
            {info.city ? `${info.city}, ` : ''}asked {Math.max(0, Math.round((now - info.requestedAt) / 1000))} s ago, {secs} s left
          </small>
        </div>
      </div>
      <div className="numpick" role="group" aria-label="Number on the computer">
        {(info.choices ?? []).map((n) => (
          <button key={n} type="button" disabled={state === 'busy'} onClick={() => void pick(n)}>
            {n}
          </button>
        ))}
      </div>
      {bad && <Notice kind="bad" text={bad} />}
      <Btn tone="quiet" label="It is not me" disabled={state === 'busy'} onClick={() => void deny()} />
    </div>
  )
}

/* ------------------------------------------------------------------ squad invite */

interface Preview {
  name: string
  color: string
  glyph: string
  members: number
  locked: boolean
}

function SquadInvite({ code }: { code: string }) {
  const [p, setP] = useState<Preview | null | 'gone'>(null)
  const [bad, setBad] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    api<Preview>(`/squads/invite?code=${encodeURIComponent(code)}`)
      .then(setP)
      .catch(() => setP('gone'))
  }, [code])
  if (p === null) return null
  if (p === 'gone') return <Done icon="x" title="This invite ran out" text="Ask the host for a new link." />
  const color = (OBJECT_COLORS.includes(p.color as ObjectColor) ? p.color : 'violet') as ObjectColor
  const glyph = (GLYPHS.includes(p.glyph as GlyphName) ? p.glyph : 'bolt') as GlyphName
  const join = async () => {
    setBusy(true)
    setBad('')
    try {
      const r = await api<{ id: string; room: string }>('/squads/join', 'POST', { code })
      await refreshSquads()
      success()
      enterSpace(r.room, undefined, { color, glyph })
    } catch (e) {
      warn()
      setBad(say(e))
      setBusy(false)
    }
  }
  return (
    <div>
      <h1>Join {p.name}</h1>
      <p className="lead">
        {p.members} {p.members === 1 ? 'member' : 'members'}. A squad is a room that stays, with its channels and chat.
      </p>
      <div className="rcard" data-col={color} style={{ '--c': colorVar(color) } as CSSProperties}>
        <span className="l-home">
          <span className="g">
            <Glyph name={glyph} size={24} />
          </span>
          <span className="nm">{p.name}</span>
          <span className="st">{p.locked ? 'Locked by the host' : `${p.members} inside`}</span>
        </span>
      </div>
      {bad && <Notice kind="bad" text={bad} />}
      <Btn label={p.locked ? 'Locked' : 'Join squad'} disabled={p.locked || busy} onClick={() => void join()} />
    </div>
  )
}

/* ------------------------------------------------------------------ friend invite */

function FriendInvite({ code }: { code: string }) {
  const [who, setWho] = useState<{ uid: string; name: string; self: boolean } | null | 'gone'>(null)
  const [state, setState] = useState<'ask' | 'sent' | 'friends'>('ask')
  const [bad, setBad] = useState('')
  useEffect(() => {
    api<{ uid: string; name: string; self: boolean }>(`/friends/lookup?code=${encodeURIComponent(code)}`)
      .then(setWho)
      .catch(() => setWho('gone'))
  }, [code])
  const add = useCallback(async () => {
    setBad('')
    try {
      const r = await api<{ status: string }>('/friends/request', 'POST', { code })
      await refreshFriends()
      success()
      setState(r.status === 'friend' ? 'friends' : 'sent')
    } catch (e) {
      warn()
      setBad(say(e))
    }
  }, [code])
  if (who === null) return null
  if (who === 'gone') return <Done icon="x" title="This link ran out" text="Ask your friend for a new one." />
  if (who.self) return <Done title="That is your own link" text="Send it to a friend. They open it and tap Add." />
  if (state !== 'ask') return <Done title={state === 'friends' ? `You and ${who.name} are friends` : 'Request sent'} text={state === 'friends' ? 'You see each other when you are online.' : `${who.name} sees it the next time they open Callout.`} />
  return (
    <div>
      <h1>Add {who.name}?</h1>
      <p className="lead">Friends see when you are online and in which squad, so they can join you in one tap.</p>
      {bad && <Notice kind="bad" text={bad} />}
      <Btn label="Add friend" onClick={() => void add()} />
    </div>
  )
}
