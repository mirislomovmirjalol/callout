import { useEffect, useState } from 'react'
import { Info, Sq } from '@/ui/kit'
import { LevelMeter } from '@/components/LevelMeter'
import { SavePlaceForm } from '@/components/Places'
import { meterTone } from '@/components/settings-parts'
import { tray, trayState } from '@/components/tray/tray-store'
import { Btn } from '@/components/tray/ui'
import { combineFixes, PROBE_SECONDS, QUIET_SECONDS, SPEECH_SECONDS } from '@/lib/mic-doctor-core'
import { cancelDoctor, doctorStore, fixAndListen, playSample, startDoctor, type DoctorPhase } from '@/lib/mic-doctor'
import { t } from '@/lib/i18n'
import { useStore } from '@/lib/store'
import '@/ui/screens/settings.css'

/** `hint` is a to-do line that stays; `info` waits behind the (i). Strings are English keys. */
const SAY: Partial<Record<DoctorPhase, { title: string; hint?: string; info?: string; step?: number }>> = {
  opening: { title: 'Opening the mic', hint: 'Allow the microphone if your browser asks.' },
  quiet: { title: 'Stay quiet', step: 1 },
  speech: { title: 'Say a callout', info: 'Like in a round: two long, one B, flash out.', step: 2 },
  probe: { title: 'Listen', hint: 'Three soft beeps.', step: 3 },
  analyzing: { title: 'Checking' },
  working: { title: 'Fixing' },
}

const TOTAL = QUIET_SECONDS + SPEECH_SECONDS + PROBE_SECONDS
const ELAPSED: Partial<Record<DoctorPhase, number>> = { opening: 0, quiet: 0, speech: QUIET_SECONDS, probe: QUIET_SECONDS + SPEECH_SECONDS, analyzing: TOTAL }
const LEFT: Partial<Record<DoctorPhase, number>> = { quiet: QUIET_SECONDS, speech: SPEECH_SECONDS, probe: PROBE_SECONDS }

/** One button, about 10 seconds: listens to the room, to you and to the speakers, says what is wrong and fixes it. */
export function MicDoctorBody() {
  const state = useStore(doctorStore, (s) => s)
  const [savedAs, setSavedAs] = useState('')
  const { phase, diagnosis } = state
  // Leaving the step stops the test and gives the call its mic back.
  useEffect(() => () => cancelDoctor(), [])

  const say = SAY[phase]
  const live = phase === 'opening' || phase === 'quiet' || phase === 'speech' || phase === 'probe'
  const fix = diagnosis ? combineFixes(diagnosis.issues) : null
  const issues = diagnosis?.issues ?? []
  const canFix = fix !== null || issues.length === 0

  return (
    <div className="st-dr" data-doctor-phase={phase}>
      {phase === 'idle' && (
        <div className="st-step" key="idle">
          <ol className="st-steps">
            <li>{t('Stay quiet for 3 seconds.')}</li>
            <li>{t('Say a callout.')}</li>
            <li>{t('Listen for three soft beeps.')}</li>
          </ol>
          <div className="st-lab">
            <span className="ui-label">{t('About 10 seconds')}</span>
            <Info about={t('About 10 seconds')} text={t('It takes 10 seconds. Nothing is saved or sent, and nobody on your call hears it. Then you can fix what it finds and keep the result as a sound place.')} />
          </div>
          <Btn label={t('Start the check')} onClick={() => void startDoctor()} />
        </div>
      )}

      {say && (
        <div className="st-step" key={phase === 'analyzing' || phase === 'working' ? 'busy' : phase} role="status" aria-live="polite">
          <div className="st-say">
            {say.step && <span className="st-n">{t('Step {n} of 3', { n: say.step })}</span>}
            <h3>
              {t(say.title)}
              {say.info && <Info text={t(say.info)} about={t(say.title)} />}
              {live && phase !== 'opening' && <span className="n">{state.remaining}{t('s')}</span>}
            </h3>
            {say.hint && <p className="ui-note">{t(say.hint)}</p>}
          </div>
          {live && (
            <div className="st-live" data-tone={meterTone(state.level)}>
              <LevelMeter level={state.level} />
              <div className="st-prog" aria-hidden="true">
                <i style={{ transform: `scaleX(${Math.min(1, ((ELAPSED[phase] ?? 0) + ((LEFT[phase] ?? 0) - state.remaining)) / TOTAL)})` }} />
              </div>
            </div>
          )}
        </div>
      )}

      {phase === 'result' && diagnosis && (
        <div className="st-step" key="result">
          <div className="st-say">
            <h3>{state.done ? t('Here is how you sound') : issues.length === 0 ? t('Your mic sounds good') : issues.length === 1 ? t('One problem') : t('{n} problems', { n: issues.length })}</h3>
          </div>
          {issues.length === 0 && !state.done && (
            <div className="st-ok">
              <Sq icon="check" color="var(--good)" />
              <span>{t('Nothing wrong.')}</span>
            </div>
          )}
          {issues.map((i) => (
            <div className="st-issue" key={i.kind} data-issue={i.kind}>
              <Sq icon="mic" color="var(--caution)" />
              <div>
              <p>{t(i.text)}</p>
              {i.fixLabel && <small>{t(i.fixLabel)}</small>}
              </div>
            </div>
          ))}
          {state.done && state.changes.length > 0 && (
            <div className="st-changes" data-changes>
              <b>{t('Changed')}</b>
              {state.changes.map((c) => (
                <span key={c}>{t(c)}</span>
              ))}
            </div>
          )}
          {state.done && (
            <div className="st-save">
              {savedAs ? (
                <div className="st-saved" role="status">
                  <Sq icon="check" color="var(--good)" />
                  <span>{t('Saved as {name}', { name: savedAs })}</span>
                </div>
              ) : (
                <SavePlaceForm onSaved={setSavedAs} />
              )}
            </div>
          )}
          <div className="st-actions">
            {state.done ? (
              <Btn label={state.playing ? t('Playing') : t('Play again')} disabled={state.playing} tone={savedAs ? 'quiet' : undefined} onClick={() => void playSample()} />
            ) : canFix ? (
              <Btn label={fix ? t('Fix and listen') : t('Set up and listen')} onClick={() => void fixAndListen()} />
            ) : null}
            {savedAs && <Btn label={t('Done')} onClick={() => (trayState.get().depth > 1 ? tray.back() : tray.close())} />}
            <Btn tone={canFix || state.done ? 'quiet' : undefined} label={t('Check again')} onClick={() => (setSavedAs(''), void startDoctor())} />
          </div>
        </div>
      )}

      {phase === 'error' && (
        <div className="st-step" key="error">
          <p className="st-note" data-tone="bad" role="alert">
            {state.error}
          </p>
          <Btn label={t('Try again')} onClick={() => void startDoctor()} />
        </div>
      )}
    </div>
  )
}
