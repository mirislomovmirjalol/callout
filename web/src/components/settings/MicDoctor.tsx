import { useEffect, useRef, useState } from 'react'
import { IconButton, Sq } from '@/ui/kit'
import { Btn } from '@/components/tray/ui'
import type { IssueText, Tuning } from '@/lib/audio/mic-doctor-core'
import { applyIssueFix, cancelDoctor, doctorStore, playSample, skipCheck, startDoctor, undoCheck, type DoctorState } from '@/lib/audio/mic-doctor'
import { sessionStore } from '@/lib/call/session-state'
import { t } from '@/lib/i18n'
import { useStore } from '@/lib/app/store'
import '@/ui/screens/settings.css'

const PROMPT = 'Talk like in a match: “Rush B, flash long”'

const fixLabel = (i: IssueText) => (i.fixLabel ? t(i.fixLabel, { name: i.fixName || t('another mic') }) : '')

/** The live level ring: the arc fills with the seconds heard, the dot follows your voice. */
function Ring({ level, progress, size = 40 }: { level: number; progress: number; size?: number }) {
  const r = size / 2 - 2.5
  const c = 2 * Math.PI * r
  const dot = 0.3 + 0.7 * Math.min(1, Math.max(0, (level + 70) / 55))
  return (
    <svg className="mc-ring" data-tone={level > -4 ? 'danger' : undefined} width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
      <circle className="mc-track" cx={size / 2} cy={size / 2} r={r} />
      <circle className="mc-arc" cx={size / 2} cy={size / 2} r={r} strokeDasharray={c} strokeDashoffset={c * (1 - progress)} />
      <circle className="mc-dot" cx={size / 2} cy={size / 2} r={size / 4} style={{ transform: `scale(${dot})` }} />
    </svg>
  )
}

const live = (s: DoctorState) => s.phase === 'opening' || s.phase === 'listening' || s.phase === 'checking'

/** What the check left to do: the first thing it could not set, if any. */
const firstIssue = (tuning: Tuning | null) => tuning?.issues[0] ?? null

/** A muted player starts it themselves; automated browsers run it by itself only when a test asks. */
function canStartAlone(): boolean {
  const { muted, deafened } = sessionStore.get()
  const robot = navigator.webdriver && localStorage.getItem('callout.autocheck') !== '1'
  return !muted && !deafened && !robot
}

/**
 * The room's mic check: starts by itself a moment after you join (when the browser lets it play sound without a tap
 * and your mic is on), listens for at most 5 seconds and sets everything for the room. One line and Undo after.
 */
export function MicCheckCard({ quiet, onClose }: { quiet: boolean; onClose: () => void }) {
  const s = useStore(doctorStore, (x) => x)
  const muted = useStore(sessionStore, (x) => x.muted || x.deafened)
  const started = useRef(false)
  // When it cannot start by itself, the card with its Start button is there at once (no late jump of the page).
  const [ready, setReady] = useState(() => !canStartAlone())
  // No longer due (a sound place for this network turned up meanwhile): it must not start and overwrite it.
  const stillQuiet = useRef(quiet)
  useEffect(() => {
    stillQuiet.current = quiet
  }, [quiet])

  useEffect(() => {
    if (!canStartAlone()) return
    const id = window.setTimeout(() => {
      setReady(true)
      if (started.current || stillQuiet.current || doctorStore.get().phase !== 'idle' || !canStartAlone()) return
      started.current = true
      void startDoctor({ auto: true })
    }, 2500)
    return () => window.clearTimeout(id)
  }, [])
  // Leaving the room stops a take that is still running.
  useEffect(() => () => {
    if (doctorStore.get().auto && doctorStore.get().phase !== 'result') cancelDoctor()
  }, [])
  const close = () => {
    skipCheck()
    onClose()
  }
  // The result goes by itself after a while.
  useEffect(() => {
    if (s.phase !== 'result' || !s.auto) return
    const id = window.setTimeout(() => {
      skipCheck()
      onClose()
    }, 20_000)
    return () => window.clearTimeout(id)
  }, [s.phase, s.auto, onClose])
  const start = () => {
    started.current = true
    void startDoctor({ auto: true, tapped: true })
  }

  // A check started from Settings shows there, not here; before it starts, the card waits its turn.
  if (s.phase !== 'idle' && !s.auto) return null
  if (s.phase === 'idle' && (!ready || quiet)) return null

  const issue = firstIssue(s.tuning)
  let body
  if (live(s)) {
    body = (
      <>
        <Ring level={s.level} progress={s.progress} />
        <p>
          <b>{s.phase === 'checking' ? t('Checking…') : t(PROMPT)}</b>
        </p>
      </>
    )
  } else if (s.phase === 'result' && s.tuning) {
    const ok = s.tuning.ok
    body = (
      <>
        <Sq icon={ok ? 'check' : 'mic'} color={ok && !issue ? 'var(--good)' : 'var(--orange)'} size="lg" />
        <p>
          <b>{s.undone ? t('Settings put back.') : t(s.tuning.line)}</b>
          {ok && issue && !s.undone && <span>{t(issue.text)}</span>}
        </p>
        {issue?.fix && !s.undone && (
          <button type="button" className="rm-fix" data-tone="quiet" onClick={() => applyIssueFix(issue)}>
            {fixLabel(issue)}
          </button>
        )}
        {!ok && !issue?.fix && (
          <button type="button" className="rm-fix" data-tone="quiet" onClick={start}>
            {t('Try again')}
          </button>
        )}
        {s.canUndo && (
          <button type="button" className="rm-fix" data-tone="quiet" onClick={undoCheck}>
            {t('Undo')}
          </button>
        )}
      </>
    )
  } else if (s.phase === 'error') {
    body = (
      <>
        <Sq icon="mic" color="var(--orange)" size="lg" />
        <p>
          <b>{t(s.error)}</b>
        </p>
        <button type="button" className="rm-fix" data-tone="quiet" onClick={start}>
          {t('Try again')}
        </button>
      </>
    )
  } else {
    // Not started (iPhone wants a tap, your mic is off, or a test browser): one tap starts it.
    body = (
      <>
        <Sq icon="wave" color="var(--violet)" size="lg" />
        <p>
          <b>{t('Tune your mic for this room')}</b>
          <span>{muted ? t('Your mic is off. It listens for 5 seconds.') : t('It listens for 5 seconds.')}</span>
        </p>
        <button type="button" className="rm-fix" onClick={start}>
          {t('Start')}
        </button>
      </>
    )
  }

  return (
    <div className="nudge mc-card" role="status" aria-live="polite" data-doctor-phase={s.phase} data-ms={s.ms || undefined}>
      {body}
      <IconButton icon="x" tone="plain" iconSize={18} label={live(s) ? t('Skip') : t('Dismiss')} onClick={close} />
    </div>
  )
}

/** Settings, "Check my mic": the same check, started by the tap on the row; what changed, Undo, and how you sound. */
export function MicDoctorBody() {
  const s = useStore(doctorStore, (x) => x)
  // Leaving the step stops the take and gives the call its mic back (a check the room started carries on there).
  useEffect(() => () => {
    if (!doctorStore.get().auto) cancelDoctor()
  }, [])
  const tuning = s.tuning
  const idle = s.phase === 'idle' || s.phase === 'tap' || s.auto

  return (
    <div className="st-dr" data-doctor-phase={s.auto ? 'idle' : s.phase} data-ms={s.auto ? undefined : s.ms || undefined}>
      {idle && (
        <div className="st-step" key="idle">
          <div className="st-say">
            <h3>{t(PROMPT)}</h3>
            <p className="ui-note">{t('It listens for up to 5 seconds and sets everything for the room you are in. The recording is never saved or sent.')}</p>
          </div>
          <Btn label={t('Start the check')} onClick={() => void startDoctor()} />
        </div>
      )}

      {!idle && live(s) && (
        <div className="st-step" key={s.phase === 'checking' ? 'busy' : 'live'} role="status" aria-live="polite">
          <div className="st-say">
            <h3>{s.phase === 'checking' ? t('Checking…') : t(PROMPT)}</h3>
          </div>
          <div className="st-live mc-live">
            <Ring level={s.level} progress={s.progress} size={72} />
          </div>
        </div>
      )}

      {!idle && s.phase === 'result' && tuning && (
        <div className="st-step" key="result">
          <div className="st-say">
            <h3>{s.undone ? t('Settings put back.') : tuning.ok ? t(tuning.line) : t('Nothing was changed.')}</h3>
          </div>
          {s.changes.length > 0 && (
            <div className="st-changes" data-changes>
              <b>{t('Changed')}</b>
              {s.changes.map((c) => (
                <span key={c.text}>{t(c.text, c.vars)}</span>
              ))}
            </div>
          )}
          {!s.undone &&
            tuning.issues.map((i) => (
              <div className="st-issue" key={i.kind} data-issue={i.kind}>
                <Sq icon="mic" color="var(--caution)" />
                <div>
                  <p>{t(i.text)}</p>
                  {i.fix && <Btn small tone="quiet" label={fixLabel(i)} onClick={() => applyIssueFix(i)} />}
                </div>
              </div>
            ))}
          <div className="st-actions">
            {tuning.ok && <Btn label={s.playing ? t('Playing') : t('Play it back')} disabled={s.playing} onClick={() => void playSample()} />}
            {s.canUndo && <Btn tone="quiet" label={t('Undo')} onClick={undoCheck} />}
            <Btn tone="quiet" label={t('Check again')} onClick={() => void startDoctor()} />
          </div>
        </div>
      )}

      {!idle && s.phase === 'error' && (
        <div className="st-step" key="error">
          <p className="st-note" data-tone="bad" role="alert">
            {t(s.error)}
          </p>
          <Btn label={t('Try again')} onClick={() => void startDoctor()} />
        </div>
      )}
    </div>
  )
}
