import '@/ui/screens/home.css'
import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Icon } from '@/components/Icon'
import { BigCard } from '@/components/room/RoomCard'
import { tray } from '@/components/tray/tray-store'
import { Btn, IconButton, TextField, ToggleRow } from '@/ui/kit'
import { resumeRecording } from '@/lib/clips/clip-actions'
import { t } from '@/lib/i18n'
import { loadSession } from '@/lib/call/join'
import { micFixSteps, useMicPermission } from '@/lib/audio/mic-permission'
import { peekLine, usePeek } from '@/lib/room/peek'
import { addRecent } from '@/lib/room/recent'
import { navigate } from '@/lib/app/router'
import { clearLobbyError, joinSpace, leaveRoom, sessionStore, type LobbyErrorCode } from '@/lib/call/session'
import { updateSettings, useSetting } from '@/lib/app/settings'
import { useStore } from '@/lib/app/store'
import { captureCard } from '@/lib/app/travel'

// The test hooks and the room helpers (squad map, clip angles) come with the call code.
void loadSession()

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
    action = <Btn small tone="quiet" label={t('Try again')} onClick={onRetry} />
  } else if (code === 'bad_request') {
    action = (
      <Btn
        small
        tone="quiet"
        label={t('Back to start')}
        onClick={() => {
          leaveRoom()
          navigate('/')
        }}
      />
    )
  } else if (code === 'already_joined') action = <Btn small tone="quiet" label={t('Reload')} onClick={() => location.reload()} />
  return (
    <div role="alert" className="hm-alert alert-card">
      <b>{t(problem.title)}</b>
      <p>{code in PROBLEMS ? t(problem.body) : problem.body}</p>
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

/** The page an invite link opens: who is inside, your name, Join. */
export function Lobby({ room }: { room: string }) {
  const nickname = useSetting('nickname')
  const phase = useStore(sessionStore, (s) => s.phase)
  const error = useStore(sessionStore, (s) => s.lobbyError)
  const socket = useStore(sessionStore, (s) => s.socket)
  const offline = useOffline()
  const mic = useMicPermission()
  const voiceOff = useSetting('voiceOff')
  const [password, setPassword] = useState('')
  const [changing, setChanging] = useState(false)
  const card = useRef<HTMLElement>(null)
  const passwordRef = useRef<HTMLInputElement>(null)
  const nameRef = useRef<HTMLInputElement>(null)
  const peek = usePeek(useMemo(() => [room], [room]))[room]

  const joining = phase === 'joining'
  const wrongPassword = error?.code === 'bad_password'
  const unreachable = joining && (offline || socket === 'reconnecting')
  // Blocked before the tap: say how to allow it now, not after a failed join (that error has its own note).
  const micBlocked = mic === 'denied' && !joining && error?.code !== 'mic_denied'
  const canJoin = nickname.trim().length > 0 && !joining
  const asking = nickname.trim() === '' || changing

  useEffect(() => {
    if (wrongPassword) passwordRef.current?.focus()
  }, [wrongPassword, error])
  useEffect(() => {
    if (changing) nameRef.current?.focus()
  }, [changing])

  const join = () => {
    const name = nickname.trim()
    updateSettings({ nickname: name })
    addRecent(room, name)
    if (card.current) captureCard(card.current, room, 'invite', true)
    // Runs inside the user gesture: the AudioContext is created and resumed right here.
    void joinSpace(room, name, password)
    resumeRecording()
  }

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (canJoin) join()
  }

  return (
    <main className="view hm-page hm-lobby pg-lobby" data-tray-inert aria-label={t('Join')}>
      <div className="hm-wrap hm-narrow">
        <div className="hm-top ui-topbar ui-drag">
          <a
            href="/"
            className="hm-back back"
            onClick={(e) => {
              e.preventDefault()
              leaveRoom()
              navigate('/')
            }}
          >
            <Icon name="chevr" size={20} style={{ transform: 'scaleX(-1)' }} />
            Callout
          </a>
          <span className="ui-grow" />
          <IconButton icon="sliders" iconSize={22} label={t('Settings')} className="ibtn" onClick={() => tray.open('settings')} />
        </div>

        <div className="hm-body">
          <section className="hm-ha" aria-label={t('The room')}>
            <div className="hm-bigwrap bigwrap">
              <BigCard ref={card} space={room} status={peekLine(peek, t('You are invited'))} people={peek?.people} n={peek?.n} />
            </div>
          </section>

          <form onSubmit={submit} className="hm-hb hm-form inv-b" aria-label={t('Join')}>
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
            {micBlocked && (
              <div role="status" className="hm-alert alert-card" data-tone="info">
                <b>{t('Microphone is blocked')}</b>
                <p>{micFixSteps()}</p>
              </div>
            )}
            {unreachable && (
              <div role="status" className="hm-alert alert-card" data-tone="info">
                <b>{offline ? 'You are offline' : 'Cannot reach the server'}</b>
                <p>{offline ? 'Joining continues by itself once you are back.' : 'Still trying. If this stays, check that the host is running.'}</p>
              </div>
            )}

            {asking ? (
              <TextField
                id="nickname"
                ref={nameRef}
                label={t('Your name')}
                placeholder={t('Your name')}
                value={nickname}
                maxLength={24}
                autoComplete="nickname"
                autoCapitalize="words"
                enterKeyHint="go"
                autoFocus={nickname === ''}
                disabled={joining}
                onChange={(e) => updateSettings({ nickname: e.target.value })}
                onBlur={() => nickname.trim() && setChanging(false)}
              />
            ) : (
              <div className="hm-as as-row">
                <span className="hm-as-t as-t">
                  {t('Joining as')} <b>{nickname.trim()}</b>
                </span>
                <button type="button" className="ui-link text-btn" disabled={joining} onClick={() => setChanging(true)}>
                  {t('Change')}
                </button>
              </div>
            )}

            {(wrongPassword || password) && (
              <div className="ui-field field" data-invalid={wrongPassword || undefined}>
                <input
                  id="password"
                  ref={passwordRef}
                  type="password"
                  placeholder={t('Password')}
                  aria-label={t('Password')}
                  value={password}
                  maxLength={128}
                  autoComplete="off"
                  disabled={joining}
                  onChange={(e) => {
                    setPassword(e.target.value)
                    if (error) clearLobbyError()
                  }}
                />
              </div>
            )}

            <ToggleRow
              icon="micoff"
              tint="var(--graphite)"
              label={t('Enter without voice')}
              hint={t('You join muted and hear nobody. Chat, the deck, clips and plans all work. Press Unmute any time.')}
              on={voiceOff}
              disabled={joining}
              onChange={(v) => updateSettings({ voiceOff: v })}
            />

            <div className="hm-actions">
              <Btn type="submit" label={joining ? t('Joining') : t('Join')} disabled={!canJoin} />
              {joining && <Btn type="button" tone="quiet" label={t('Cancel')} onClick={leaveRoom} />}
            </div>
          </form>
        </div>
      </div>
    </main>
  )
}
