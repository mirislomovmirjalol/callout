import { ArrowLeft, ArrowUpRight, Loader2, Settings, WifiOff } from 'lucide-react'
import { lazy, Suspense, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { MicDisclosure } from '@/components/MicDisclosure'
import { ThemeToggle } from '@/components/ThemeToggle'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import '@/lib/debug'
import { appLink } from '@/lib/app-link'
import { addRecent } from '@/lib/recent'
import { navigate } from '@/lib/router'
import { clearLobbyError, joinSpace, leaveRoom, sessionStore, type LobbyErrorCode } from '@/lib/session'
import { updateSettings, useSetting } from '@/lib/settings'
import { useStore } from '@/lib/store'

const SettingsDialog = lazy(() => import('@/components/SettingsDialog').then((m) => ({ default: m.SettingsDialog })))

interface Problem {
  title: string
  body: string
}

const PROBLEMS: Partial<Record<LobbyErrorCode, Problem>> = {
  bad_password: { title: 'Wrong password', body: 'Check it with whoever made this space, then try again.' },
  space_full: { title: 'This space is full', body: 'A space holds up to 40 people. Try again in a moment, or start a new one.' },
  channel_full: { title: 'That channel is full', body: 'A channel holds up to 10 people. Try again in a moment.' },
  mic_denied: { title: 'Microphone is blocked', body: 'Click the lock icon in the address bar, set Microphone to Allow, then try again.' },
  mic_missing: { title: 'No microphone found', body: 'Plug in a headset or mic, pick it under Microphone, then try again.' },
  mic_failed: { title: 'Microphone is busy', body: 'Another app may be using it. Close that app, then try again.' },
  bad_request: { title: 'Name not accepted', body: 'Check the space name and your nickname.' },
  already_joined: { title: 'Already connected', body: 'This tab is already in a space. Reload the page and try again.' },
}

/** A rejected join, in plain words, with the way out next to it. */
function ErrorNotice({ code, message, onRetry }: { code: LobbyErrorCode; message: string; onRetry: () => void }) {
  const problem = PROBLEMS[code] ?? { title: 'Could not join', body: message }
  let actions: ReactNode = null
  if (code === 'space_full' || code === 'channel_full' || code === 'mic_denied' || code === 'mic_failed' || code === 'mic_missing') {
    actions = (
      <Button size="sm" variant="outline" onClick={onRetry}>
        Try again
      </Button>
    )
  } else if (code === 'bad_request') {
    actions = (
      <Button size="sm" variant="outline" onClick={() => { leaveRoom(); navigate('/') }}>
        Back to start
      </Button>
    )
  } else if (code === 'already_joined') {
    actions = (
      <Button size="sm" variant="outline" onClick={() => location.reload()}>
        Reload
      </Button>
    )
  }
  return (
    <div role="alert" className="grid gap-1 rounded-row border border-bad/60 px-4 py-3">
      <p className="text-sm font-medium text-bad">{problem.title}</p>
      <p className="text-[13px] leading-snug text-muted-foreground">{problem.body}</p>
      {actions && <div className="mt-2 flex flex-wrap gap-2">{actions}</div>}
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

/** The page an invite link opens: a nickname, Join, done. */
export function Lobby({ room }: { room: string }) {
  const nickname = useSetting('nickname')
  const phase = useStore(sessionStore, (s) => s.phase)
  const error = useStore(sessionStore, (s) => s.lobbyError)
  const socket = useStore(sessionStore, (s) => s.socket)
  const offline = useOffline()
  const [password, setPassword] = useState('')
  const [askPassword, setAskPassword] = useState(false)
  const [settings, setSettings] = useState(false)
  const [settingsMounted, setSettingsMounted] = useState(false)
  const passwordRef = useRef<HTMLInputElement>(null)

  const joining = phase === 'joining'
  const wrongPassword = error?.code === 'bad_password'
  const micProblem = error?.code.startsWith('mic_') ?? false
  const unreachable = joining && (offline || socket === 'reconnecting')
  const canJoin = nickname.trim().length > 0 && !joining

  useEffect(() => {
    if (wrongPassword) passwordRef.current?.focus()
  }, [wrongPassword, error])

  const join = () => {
    const name = nickname.trim()
    updateSettings({ nickname: name })
    addRecent(room, name)
    // Runs inside the user gesture: the AudioContext is created and resumed right here.
    void joinSpace(room, name, password)
  }

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (canJoin) join()
  }

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-[30rem] flex-col px-5 py-6 sm:px-8">
      <header className="flex items-center justify-between">
        <a
          href="/"
          onClick={(e) => {
            e.preventDefault()
            leaveRoom()
            navigate('/')
          }}
          className="-ml-1 inline-flex items-center gap-1.5 rounded-sm px-1 text-sm font-medium text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="size-4" aria-hidden="true" /> Callout
        </a>
        <div className="-mr-2 flex">
          <ThemeToggle />
          <button
            type="button"
            onClick={() => {
              setSettingsMounted(true)
              setSettings(true)
            }}
            aria-label="Settings"
            className="grid size-10 cursor-pointer place-items-center rounded-control text-muted-foreground hover:bg-raised hover:text-foreground"
          >
            <Settings className="size-[18px]" />
          </button>
        </div>
      </header>

      <section className="mt-12 grid gap-1.5">
        <p className="text-sm text-muted-foreground">You are invited to</p>
        <h1 className="display truncate text-[3.5rem] sm:text-[4.5rem]" title={room}>
          {room}
        </h1>
      </section>

      <form onSubmit={submit} className="mt-8 grid gap-5">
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
          <div role="status" className="flex items-start gap-3 rounded-row border px-4 py-3">
            <WifiOff className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden="true" />
            <div className="grid gap-0.5">
              <p className="text-sm font-medium">{offline ? 'You are offline' : 'Cannot reach the server'}</p>
              <p className="text-[13px] leading-snug text-muted-foreground">
                {offline ? 'Joining continues by itself once you are back.' : 'Still trying. If this stays, check that the host is running.'}
              </p>
            </div>
          </div>
        )}

        <div className="grid gap-2">
          <Label htmlFor="nickname" className="label">
            Nickname
          </Label>
          <Input
            id="nickname"
            value={nickname}
            maxLength={24}
            autoComplete="nickname"
            placeholder="Your nickname"
            onChange={(e) => updateSettings({ nickname: e.target.value })}
            disabled={joining}
            autoFocus={nickname === ''}
          />
        </div>

        {askPassword || wrongPassword || password ? (
          <div className="grid gap-2">
            <Label htmlFor="password" className="label">
              Password
            </Label>
            <Input
              id="password"
              ref={passwordRef}
              type="password"
              value={password}
              maxLength={128}
              autoComplete="off"
              autoFocus={askPassword && !wrongPassword}
              aria-invalid={wrongPassword}
              onChange={(e) => {
                setPassword(e.target.value)
                if (error) clearLobbyError()
              }}
              disabled={joining}
            />
            {!wrongPassword && <p className="text-[13px] text-muted-foreground">The first person in a space sets its password.</p>}
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setAskPassword(true)}
            disabled={joining}
            className="-mt-2 w-fit cursor-pointer rounded-sm text-[13px] text-muted-foreground underline-offset-4 hover:text-foreground hover:underline disabled:opacity-50"
          >
            Set a password
          </button>
        )}

        <div className="grid gap-2">
          <Button type="submit" size="lg" disabled={!canJoin} className="h-14 w-full text-base">
            {joining ? (
              <>
                <Loader2 className="animate-spin" /> Joining…
              </>
            ) : (
              'Join'
            )}
          </Button>
          {joining && (
            <Button type="button" variant="ghost" onClick={leaveRoom}>
              Cancel
            </Button>
          )}
        </div>

        <MicDisclosure joining={joining} problem={micProblem} />
      </form>

      <p className="mt-auto flex flex-wrap gap-x-5 gap-y-1 pt-10 text-[13px] text-muted-foreground">
        <a href={appLink(room)} className="inline-flex items-center gap-0.5 rounded-sm underline-offset-4 hover:text-foreground hover:underline">
          Open in app <ArrowUpRight className="size-3.5" aria-hidden="true" />
        </a>
        <a
          href="/download"
          onClick={(e) => {
            e.preventDefault()
            navigate('/download')
          }}
          className="rounded-sm underline-offset-4 hover:text-foreground hover:underline"
        >
          Get the desktop app
        </a>
      </p>

      {settingsMounted && (
        <Suspense fallback={null}>
          <SettingsDialog open={settings} onOpenChange={setSettings} />
        </Suspense>
      )}
    </main>
  )
}
