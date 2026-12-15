import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Icon } from '@/components/Icon'
import { RoomHeader } from '@/components/RoomCard'
import { tray } from '@/components/tray/tray-store'
import { Btn, Row, TextField } from '@/components/tray/ui'
import '@/lib/debug'
import { appLink } from '@/lib/app-link'
import { spaceTitle } from '@/lib/identity'
import { addRecent } from '@/lib/recent'
import { navigate } from '@/lib/router'
import { clearLobbyError, joinSpace, leaveRoom, sessionStore, type LobbyErrorCode } from '@/lib/session'
import { updateSettings, useSetting } from '@/lib/settings'
import { useStore } from '@/lib/store'
import { captureCard } from '@/lib/travel'

interface Problem {
  title: string
  body: string
}

const PROBLEMS: Partial<Record<LobbyErrorCode, Problem>> = {
  bad_password: { title: 'Wrong password', body: 'Check it with whoever made this room, then try again.' },
  space_full: { title: 'This room is full', body: 'A room holds up to 40 people. Try again in a moment, or start a new one.' },
  channel_full: { title: 'That channel is full', body: 'A channel holds up to 10 people. Try again in a moment.' },
  mic_denied: { title: 'Microphone is blocked', body: 'Click the lock icon in the address bar, set Microphone to Allow, then try again.' },
  mic_missing: { title: 'No microphone found', body: 'Plug in a headset or mic, pick it under Microphone, then try again.' },
  mic_failed: { title: 'Microphone is busy', body: 'Another app may be using it. Close that app, then try again.' },
  bad_request: { title: 'Name not accepted', body: 'Check the room name and your name.' },
  already_joined: { title: 'Already connected', body: 'This tab is already in a room. Reload the page and try again.' },
}

/** A rejected join, in plain words, with the way out next to it. */
function ErrorNotice({ code, message, onRetry }: { code: LobbyErrorCode; message: string; onRetry: () => void }) {
  const problem = PROBLEMS[code] ?? { title: 'Could not join', body: message }
  let action: ReactNode = null
  if (code === 'space_full' || code === 'channel_full' || code === 'mic_denied' || code === 'mic_failed' || code === 'mic_missing') {
    action = <Btn small tone="quiet" label="Try again" onClick={onRetry} />
  } else if (code === 'bad_request') {
    action = (
      <Btn
        small
        tone="quiet"
        label="Back to start"
        onClick={() => {
          leaveRoom()
          navigate('/')
        }}
      />
    )
  } else if (code === 'already_joined') action = <Btn small tone="quiet" label="Reload" onClick={() => location.reload()} />
  return (
    <div role="alert" className="alert-card">
      <b>{problem.title}</b>
      <p>{problem.body}</p>
      {action}
    </div>
  )
}

function useOffline() {
  const [offline, setOffline] = useState(!navigator.onLine)
  useEffect(() => {
    const on = () => setOffline(false)
    const off = () => setOffline(true)
    window.addEventListener('online', on)
    window.addEventListener('offline', off)
    return () => {
      window.removeEventListener('online', on)
      window.removeEventListener('offline', off)
    }
  }, [])
  return offline
}

/** The page an invite link opens: a name, Join, done. */
export function Lobby({ room }: { room: string }) {
  const nickname = useSetting('nickname')
  const phase = useStore(sessionStore, (s) => s.phase)
  const error = useStore(sessionStore, (s) => s.lobbyError)
  const socket = useStore(sessionStore, (s) => s.socket)
  const offline = useOffline()
  const [password, setPassword] = useState('')
  const [askPassword, setAskPassword] = useState(false)
  const card = useRef<HTMLDivElement>(null)
  const passwordRef = useRef<HTMLInputElement>(null)

  const joining = phase === 'joining'
  const wrongPassword = error?.code === 'bad_password'
  const unreachable = joining && (offline || socket === 'reconnecting')
  const canJoin = nickname.trim().length > 0 && !joining

  useEffect(() => {
    if (wrongPassword) passwordRef.current?.focus()
  }, [wrongPassword, error])

  const join = () => {
    const name = nickname.trim()
    updateSettings({ nickname: name })
    addRecent(room, name)
    if (card.current) captureCard(card.current, room, 'header', true)
    // Runs inside the user gesture: the AudioContext is created and resumed right here.
    void joinSpace(room, name, password)
  }

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (canJoin) join()
  }

  return (
    <main className="view pg-lobby" data-tray-inert aria-label="Join">
      <div className="col">
        <div className="head-row">
          <a
            href="/"
            className="back"
            onClick={(e) => {
              e.preventDefault()
              leaveRoom()
              navigate('/')
            }}
          >
            <Icon name="chevr" size={20} style={{ transform: 'scaleX(-1)' }} />
            Callout
          </a>
          <button type="button" className="ibtn" aria-label="Settings" onClick={() => tray.open('settings')}>
            <Icon name="sliders" size={22} />
          </button>
        </div>

        <div className="mt24">
          <RoomHeader ref={card} space={room} sub="You are invited" />
        </div>
        <h1 className="sr">{spaceTitle(room)}</h1>

        <form onSubmit={submit} className="stack-gap mt24">
          {error && !joining && (
            <ErrorNotice
              code={error.code}
              message={error.message}
              onRetry={() => {
                clearLobbyError()
                join()
              }}
            />
          )}
          {unreachable && (
            <div role="status" className="alert-card">
              <b>{offline ? 'You are offline' : 'Cannot reach the server'}</b>
              <p>{offline ? 'Joining continues by itself once you are back.' : 'Still trying. If this stays, check that the host is running.'}</p>
            </div>
          )}

          <TextField
            id="nickname"
            label="Your name"
            placeholder="Your name"
            value={nickname}
            maxLength={24}
            autoComplete="nickname"
            autoFocus={nickname === ''}
            disabled={joining}
            onChange={(e) => updateSettings({ nickname: e.target.value })}
          />

          {askPassword || wrongPassword || password ? (
            <div>
              <div className="field" data-invalid={wrongPassword || undefined}>
                <input
                  id="password"
                  ref={passwordRef}
                  type="password"
                  placeholder="Password"
                  aria-label="Password"
                  value={password}
                  maxLength={128}
                  autoComplete="off"
                  autoFocus={askPassword && !wrongPassword}
                  disabled={joining}
                  onChange={(e) => {
                    setPassword(e.target.value)
                    if (error) clearLobbyError()
                  }}
                />
              </div>
              {!wrongPassword && <p className="note" style={{ margin: '8px 4px 0' }}>The first person in a room sets its password.</p>}
            </div>
          ) : (
            <button type="button" className="link-btn" disabled={joining} onClick={() => setAskPassword(true)}>
              Set a password
            </button>
          )}

          <div className="stack">
            <Btn type="submit" label={joining ? 'Joining' : 'Join'} disabled={!canJoin} />
            {joining && <Btn type="button" tone="quiet" label="Cancel" onClick={leaveRoom} />}
          </div>

          <Row icon="mic" label="Microphone" disabled={joining} onClick={() => tray.open('settings.mic')} />
        </form>

        <p className="foot-links">
          <a href={appLink(room)}>Open in app</a>
          <a
            href="/download"
            onClick={(e) => {
              e.preventDefault()
              navigate('/download')
            }}
          >
            Get the desktop app
          </a>
        </p>
      </div>
    </main>
  )
}
