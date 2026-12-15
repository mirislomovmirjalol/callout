import { ArrowLeft, Loader2, Settings, WifiOff } from 'lucide-react'
import { AnimatePresence, m } from 'motion/react'
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { ClubCheck } from '@/components/ClubCheck'
import { DeviceSelect } from '@/components/DeviceSelect'
import { LevelMeter } from '@/components/LevelMeter'
import { SettingsDialog } from '@/components/SettingsDialog'
import type { SectionId } from '@/components/settings-sections'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useDevices } from '@/hooks/use-devices'
import { useMicPreview, type PreviewStatus } from '@/hooks/use-mic-preview'
import { setOnboarded, useOnboarded } from '@/hooks/use-onboarding'
import { navigate } from '@/lib/router'
import { addRecent } from '@/lib/recent'
import { enter, notice, riseIn, stepVariants, swapIcon } from '@/lib/motion'
import { clearLobbyError, joinSpace, leaveRoom, sessionStore, type LobbyErrorCode } from '@/lib/session'
import { updateSettings, useSetting } from '@/lib/settings'
import { useStore } from '@/lib/store'
import { cn } from '@/lib/utils'

const PREVIEW_PROBLEMS: Partial<Record<PreviewStatus, string>> = {
  denied: 'Microphone access is blocked. Click the lock icon in the address bar, set Microphone to Allow, then try again.',
  missing: 'No microphone found. Plug one in, then try again.',
  failed: 'The microphone could not be opened. Another app may be using it.',
}

function MicStatus({ status, onRetry }: { status: PreviewStatus; onRetry: () => void }) {
  const problem = PREVIEW_PROBLEMS[status]
  if (status === 'ready') return null
  return (
    <div className="text-[13px]" role="status">
      <AnimatePresence mode="wait" initial={false}>
        <m.p
          key={status}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1, transition: enter }}
          exit={{ opacity: 0, transition: { duration: 0.08 } }}
          className={cn('flex flex-wrap items-center gap-x-2 gap-y-1 leading-snug', problem ? 'text-destructive' : 'text-muted-foreground')}
        >
          {status === 'asking' && (
            <>
              <Loader2 className="size-3.5 animate-spin" aria-hidden="true" /> Waiting for microphone permission…
            </>
          )}
                    {problem && (
            <>
              {problem}
              <button
                type="button"
                onClick={onRetry}
                className="cursor-pointer rounded-md font-medium underline underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
              >
                Try again
              </button>
            </>
          )}
        </m.p>
      </AnimatePresence>
    </div>
  )
}

interface Problem {
  title: string
  body: string
}

const PROBLEMS: Partial<Record<LobbyErrorCode, Problem>> = {
  bad_password: { title: 'Wrong password', body: 'Check it with whoever created this space, then try again.' },
  space_full: { title: 'This space is full', body: 'A space holds up to 40 people. Try again in a moment, or start a new one.' },
  channel_full: { title: 'That channel is full', body: 'A channel holds up to 10 people. Try again in a moment.' },
  mic_denied: { title: 'Microphone is blocked', body: 'Click the lock icon in the address bar, set Microphone to Allow, then try again.' },
  mic_missing: { title: 'No microphone found', body: 'Plug in a headset or mic, check it is selected below, then try again.' },
  mic_failed: { title: 'Microphone is busy', body: 'Another app may be using it. Close that app, then try again.' },
  bad_request: { title: 'Name not accepted', body: 'Check the space name and your nickname.' },
  already_joined: { title: 'Already connected', body: 'This tab is already in a space. Reload the page and try again.' },
}

/** A rejected join, in plain words, with the way out next to it. */
function ErrorNotice({ code, message, onRetry, onRefresh }: { code: LobbyErrorCode; message: string; onRetry: () => void; onRefresh: () => void }) {
  const problem = PROBLEMS[code] ?? { title: 'Could not join', body: message }
  let actions: ReactNode = null
  if (code === 'space_full' || code === 'channel_full') {
    actions = (
      <>
        <Button size="sm" variant="outline" onClick={onRetry}>Try again</Button>
        <Button size="sm" variant="ghost" onClick={() => { leaveRoom(); navigate('/') }}>New space</Button>
      </>
    )
  } else if (code === 'mic_denied' || code === 'mic_failed') {
    actions = <Button size="sm" variant="outline" onClick={onRetry}>Try again</Button>
  } else if (code === 'mic_missing') {
    actions = <Button size="sm" variant="outline" onClick={onRefresh}>Check again</Button>
  } else if (code === 'bad_request') {
    actions = <Button size="sm" variant="outline" onClick={() => { leaveRoom(); navigate('/') }}>Back to start</Button>
  } else if (code === 'already_joined') {
    actions = <Button size="sm" variant="outline" onClick={() => location.reload()}>Reload</Button>
  }
  return (
    <m.div {...notice} role="alert" className="grid gap-1 rounded-[10px] border border-destructive/40 px-3.5 py-3">
      <p className="text-sm font-medium text-destructive">{problem.title}</p>
      <p className="text-[13px] leading-snug text-muted-foreground">{problem.body}</p>
      {actions && <div className="mt-2 flex flex-wrap gap-2">{actions}</div>}
    </m.div>
  )
}

/** Shown while a join is waiting on a server that does not answer, or on a connection that is gone. */
function Unreachable({ offline }: { offline: boolean }) {
  return (
    <m.div {...notice} role="status" className="flex items-start gap-3 rounded-[10px] border px-3.5 py-3">
      <WifiOff className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden="true" />
      <div className="grid gap-0.5">
        <p className="text-sm font-medium">{offline ? 'You are offline' : 'Cannot reach the server'}</p>
        <p className="text-[13px] leading-snug text-muted-foreground">
          {offline
            ? 'Check your connection. Joining continues by itself once it is back.'
            : 'Still trying. If this stays, check that the host is running, or cancel and try again later.'}
        </p>
      </div>
    </m.div>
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

/** Label that crossfades with the join state (Join voice, Joining, Continue). */
function Swap({ id, children }: { id: string; children: ReactNode }) {
  return (
    <AnimatePresence mode="popLayout" initial={false}>
      <m.span key={id} {...swapIcon} className="inline-flex items-center gap-2">
        {children}
      </m.span>
    </AnimatePresence>
  )
}

type Step = 0 | 1

const STEPS = ['Mic', 'Club check']

function Stepper({ step }: { step: Step }) {
  return (
    <div className="grid gap-2" role="group" aria-label={`Setup, step ${step + 1} of 2: ${STEPS[step]}`}>
      <div className="flex gap-1.5" aria-hidden="true">
        {STEPS.map((label, i) => (
          <span
            key={label}
            className={cn('h-0.5 flex-1 rounded-full transition-colors duration-300', i <= step ? 'bg-foreground' : 'bg-foreground/15')}
          />
        ))}
      </div>
      <p className="text-xs text-muted-foreground tabular-nums">
        {step + 1} / 2 · {STEPS[step]}
      </p>
    </div>
  )
}

export function Lobby({ room }: { room: string }) {
  const nickname = useSetting('nickname')
  const micId = useSetting('micId')
  const onboarded = useOnboarded()
  const phase = useStore(sessionStore, (s) => s.phase)
  const error = useStore(sessionStore, (s) => s.lobbyError)
  const socket = useStore(sessionStore, (s) => s.socket)
  const offline = useOffline()
  const [password, setPassword] = useState('')
  const [askPassword, setAskPassword] = useState(false)
  const [[step, dir], setStepState] = useState<[Step, number]>([0, 1])
  const [settings, setSettings] = useState<SectionId | null>(null)
  const passwordRef = useRef<HTMLInputElement>(null)
  const { inputs, refresh } = useDevices()

  const setStep = (next: Step) => setStepState(([cur]) => [next, next >= cur ? 1 : -1])

  const joining = phase === 'joining'
  const wizard = !onboarded
  // The preview mic is closed during the Club check: the check opens its own, with your noise settings.
  const { level, status, retry } = useMicPreview(micId, !joining && !(wizard && step === 1), refresh)
  const wrongPassword = error?.code === 'bad_password'
  const unreachable = joining && (offline || socket === 'reconnecting')

  useEffect(() => {
    if (wrongPassword) passwordRef.current?.focus()
  }, [wrongPassword, error])

  // A rejected join sends first-timers back to the first step, where the form is.
  useEffect(() => {
    if (error) setStep(0)
  }, [error])

  const canJoin = nickname.trim().length > 0 && !joining

  const join = () => {
    const name = nickname.trim()
    updateSettings({ nickname: name })
    setOnboarded(true)
    addRecent(room, name)
    // Runs inside the user gesture: the AudioContext is created and resumed right here.
    void joinSpace(room, name, password)
  }

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!canJoin) return
    // The Club check has its own buttons; Enter must not join from inside it.
    if (wizard && step === 1) return
    if (wizard && step < 1) {
      setStep(1)
      return
    }
    join()
  }

  const headline = wizard ? ['your mic', 'club check'][step] : room

  const fields = (
    <div className="grid gap-6">
      <div className="grid gap-2">
        <Label htmlFor="nickname" className="label">
          Nickname
        </Label>
        <Input
          id="nickname"
          value={nickname}
          maxLength={24}
          autoComplete="nickname"
          placeholder="What should the squad call you?"
          onChange={(e) => updateSettings({ nickname: e.target.value })}
          disabled={joining}
          autoFocus={nickname === ''}
        />
      </div>

      {askPassword || wrongPassword || password ? (
        <m.div {...notice} className="grid gap-2">
          <Label htmlFor="password" className="label">
            Space password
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
        </m.div>
      ) : (
        <button
          type="button"
          onClick={() => setAskPassword(true)}
          disabled={joining}
          className="-mt-2 cursor-pointer justify-self-start rounded-md text-[13px] font-medium text-muted-foreground underline-offset-4 outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring/40 disabled:opacity-50"
        >
          Add a password
        </button>
      )}

      <div className="grid gap-3">
        <DeviceSelect
          id="mic"
          label="Microphone"
          noun="Microphone"
          value={micId}
          devices={inputs}
          onChange={(deviceId) => updateSettings({ micId: deviceId })}
        />
        <LevelMeter level={level} className="my-1" />
        {!joining && <MicStatus status={status} onRetry={retry} />}
      </div>
    </div>
  )

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-[440px] flex-col px-6 py-8">
      <m.header {...riseIn(0)} className="flex items-center justify-between">
        <a
          href="/"
          onClick={(e) => {
            e.preventDefault()
            leaveRoom()
            navigate('/')
          }}
          className="-mx-1 inline-flex items-center gap-1.5 rounded-md px-1 text-sm font-semibold tracking-[-0.01em] text-muted-foreground transition-colors duration-150 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:outline-none"
        >
          <ArrowLeft className="size-4" /> callout
        </a>
        <button
          type="button"
          onClick={() => setSettings('voice')}
          aria-label="Settings"
          className="-mr-2 inline-flex size-10 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors duration-150 outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40"
        >
          <Settings className="size-[18px]" />
        </button>
      </m.header>

      <m.section {...riseIn(1)} className="mt-10">
        {wizard ? <Stepper step={step} /> : <p className="text-xs text-muted-foreground">Joining</p>}
        <AnimatePresence mode="wait" initial={false}>
          <m.h1
            key={headline}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1, transition: enter }}
            exit={{ opacity: 0, transition: { duration: 0.08 } }}
            className={cn('headline truncate', wizard ? 'mt-4' : 'mt-1.5')}
            title={headline}
          >
            {headline}
          </m.h1>
        </AnimatePresence>
        {wizard && step === 0 && (
          <p className="mt-2 text-[15px] text-muted-foreground">
            Joining <span className="font-medium text-foreground">{room}</span>.
          </p>
        )}
      </m.section>

      <m.form {...riseIn(2)} onSubmit={submit} className="mt-8 grid gap-6">
        <AnimatePresence initial={false}>
          {error && !joining && (
            <ErrorNotice
              key="error"
              code={error.code}
              message={error.message}
              onRetry={() => {
                clearLobbyError()
                join()
              }}
              onRefresh={() => {
                clearLobbyError()
                refresh()
                retry()
              }}
            />
          )}
          {unreachable && <Unreachable key="unreachable" offline={offline} />}
        </AnimatePresence>

        <AnimatePresence mode="wait" initial={false} custom={dir}>
          <m.div key={wizard ? step : 'form'} custom={dir} variants={stepVariants} initial="enter" animate="center" exit="exit">
            {(!wizard || step === 0) && fields}

            {wizard && step === 1 && (
              <ClubCheck
                key="club"
                onFinish={join}
                onSkip={join}
              />
            )}
          </m.div>
        </AnimatePresence>

        {(!wizard || step !== 1) && (
          <div className="grid gap-1 pt-1">
            <Button type="submit" size="lg" disabled={!canJoin} className="relative w-full">
              {joining ? (
                <Swap id="joining">
                  <Loader2 className="animate-spin" /> Joining…
                </Swap>
              ) : wizard && step < 1 ? (
                <Swap id="continue">Continue</Swap>
              ) : (
                <Swap id="join">Join voice</Swap>
              )}
            </Button>
            {joining && (
              <Button type="button" variant="ghost" onClick={leaveRoom}>
                Cancel
              </Button>
            )}
            {wizard && step === 0 && !joining && (
              <Button type="button" variant="ghost" disabled={!canJoin} onClick={join}>
                Skip setup and join
              </Button>
            )}
          </div>
        )}
        {wizard && step === 1 && (
          <Button type="button" variant="ghost" onClick={() => setStep(0)} className="-mt-3">
            Back
          </Button>
        )}
      </m.form>

      <SettingsDialog open={settings !== null} onOpenChange={(open) => !open && setSettings(null)} initialSection={settings ?? 'voice'} />
    </main>
  )
}
