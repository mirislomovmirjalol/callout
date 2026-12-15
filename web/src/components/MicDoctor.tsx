import { useEffect } from 'react'
import { Icon } from '@/components/Icon'
import { LevelMeter } from '@/components/LevelMeter'
import { Btn } from '@/components/tray/ui'
import { combineFixes, PROBE_SECONDS, QUIET_SECONDS, SPEECH_SECONDS } from '@/lib/mic-doctor-core'
import { cancelDoctor, doctorStore, fixAndListen, playSample, startDoctor, type DoctorPhase } from '@/lib/mic-doctor'
import { useStore } from '@/lib/store'
import './features.css'

const SAY: Partial<Record<DoctorPhase, { title: string; hint: string }>> = {
  opening: { title: 'Opening the mic', hint: 'Allow the microphone if your browser asks.' },
  quiet: { title: 'Stay quiet', hint: 'Let the room be as loud as it is.' },
  speech: { title: 'Say a callout', hint: 'Like in a round: two long, one B, flash out.' },
  probe: { title: 'Listen', hint: 'Three soft beeps from your speakers.' },
  analyzing: { title: 'Checking', hint: 'Just a moment.' },
  working: { title: 'Fixing', hint: 'Just a moment.' },
}

const TOTAL = QUIET_SECONDS + SPEECH_SECONDS + PROBE_SECONDS
const ELAPSED: Partial<Record<DoctorPhase, number>> = { opening: 0, quiet: 0, speech: QUIET_SECONDS, probe: QUIET_SECONDS + SPEECH_SECONDS, analyzing: TOTAL }
const LEFT: Partial<Record<DoctorPhase, number>> = { quiet: QUIET_SECONDS, speech: SPEECH_SECONDS, probe: PROBE_SECONDS }

/** One button, about 10 seconds: listens to the room, to you and to the speakers, says what is wrong and fixes it. */
export function MicDoctorBody() {
  const state = useStore(doctorStore, (s) => s)
  const { phase, diagnosis } = state
  // Leaving the step stops the test and gives the call its mic back.
  useEffect(() => () => cancelDoctor(), [])

  const say = SAY[phase]
  const live = phase === 'opening' || phase === 'quiet' || phase === 'speech' || phase === 'probe'
  const fix = diagnosis ? combineFixes(diagnosis.issues) : null
  const issues = diagnosis?.issues ?? []
  const canFix = fix !== null || issues.length === 0

  return (
    <div className="dr" data-doctor-phase={phase}>
      {phase === 'idle' && (
        <div className="dr-step" key="idle">
          <p className="note" style={{ margin: '-4px 4px 0' }}>
            About 10 seconds. Stay quiet, say a callout, then listen for three soft beeps. Nothing is saved or sent, and nobody on your call hears it. While you talk in a room, Callout also watches your mic quietly and tells you there if something is off.
          </p>
          <Btn label="Check my microphone" onClick={() => void startDoctor()} />
        </div>
      )}

      {say && (
        <div className="dr-step" key={phase === 'analyzing' || phase === 'working' ? 'busy' : phase} role="status" aria-live="polite">
          <div className="dr-say">
            <h3>
              {say.title}
              {live && phase !== 'opening' && <span className="n">{state.remaining}s</span>}
            </h3>
            <p className="note">{say.hint}</p>
          </div>
          {live && (
            <div className="dr-live">
              <LevelMeter level={state.level} />
              <div className="dr-prog" aria-hidden="true">
                <i style={{ transform: `scaleX(${Math.min(1, ((ELAPSED[phase] ?? 0) + ((LEFT[phase] ?? 0) - state.remaining)) / TOTAL)})` }} />
              </div>
            </div>
          )}
        </div>
      )}

      {phase === 'result' && diagnosis && (
        <div className="dr-step" key="result">
          <div className="dr-say">
            <h3>{state.done ? 'Here is how you sound' : issues.length === 0 ? 'Your mic sounds good' : issues.length === 1 ? 'One problem' : `${issues.length} problems`}</h3>
          </div>
          {issues.length === 0 && !state.done && (
            <div className="dr-ok">
              <Icon name="check" stroke={2} />
              <span>Nothing wrong. We can still set the gate for this room.</span>
            </div>
          )}
          {issues.map((i) => (
            <div className="dr-issue" key={i.kind} data-issue={i.kind}>
              <p>{i.text}</p>
              {i.fixLabel && <small>{i.fixLabel}</small>}
            </div>
          ))}
          {state.done && state.changes.length > 0 && (
            <div className="dr-changes" data-changes>
              <b>Changed</b>
              {state.changes.map((c) => (
                <span key={c}>{c}</span>
              ))}
            </div>
          )}
          <div className="dr-actions">
            {state.done ? (
              <Btn label={state.playing ? 'Playing' : 'Play again'} disabled={state.playing} onClick={() => void playSample()} />
            ) : canFix ? (
              <Btn label={fix ? 'Fix and listen' : 'Set up and listen'} onClick={() => void fixAndListen()} />
            ) : null}
            <Btn tone={canFix || state.done ? 'quiet' : undefined} label="Check again" onClick={() => void startDoctor()} />
          </div>
        </div>
      )}

      {phase === 'error' && (
        <div className="dr-step" key="error">
          <p className="note bad" role="alert" style={{ margin: '-4px 4px 0' }}>
            {state.error}
          </p>
          <Btn label="Try again" onClick={() => void startDoctor()} />
        </div>
      )}
    </div>
  )
}
