// What the PC does for you while you play, as three tiles with their state: Record, Phone, CS2. One tap each, the same
// on Home and in Moments. Solo needs nothing else: Record alone keeps your last 30 seconds (lib/phone/solo.ts makes the
// private link when the phone is asked for). The pairing code loads lazily (SetupPhone), the first page stays light.
import '@/ui/screens/setup.css'
import { lazy, Suspense, type ReactNode } from 'react'
import type { IconName } from '@/components/Icon'
import { tray } from '@/components/tray/tray-store'
import { Info, Sq } from '@/ui/kit'
import { canRecord, toggleRecording } from '@/lib/clips/clip-actions'
import { gameStore } from '@/lib/game/game'
import { tap } from '@/lib/app/haptics'
import { t } from '@/lib/i18n'
import { recorderStore } from '@/lib/clips/recorder'
import { useStore } from '@/lib/app/store'
import { cn } from '@/lib/app/utils'

function Tile({ icon, color, label, state, on, busy, name, onClick }: { icon: IconName; color: string; label: string; state: string; on: boolean; busy?: boolean; name: string; onClick: () => void }) {
  return (
    <button type="button" className={cn('su-tile', on && 'on')} aria-label={name} aria-pressed={on} data-busy={busy || undefined} onClick={onClick}>
      <Sq icon={icon} color={color} size="lg" />
      <b>{label}</b>
      <small>
        {on && <i aria-hidden="true" />}
        {state}
      </small>
    </button>
  )
}

const PhoneTile = lazy(() => import('./SetupPhone'))
const phoneTile = (state: string, on = false): ReactNode => <Tile icon="phone" color="var(--violet)" label={t('Phone')} state={state} on={on} name={t('Phone')} onClick={() => tray.open('phone')} />
export { phoneTile }

export function Setup({ className, title }: { className?: string; title?: boolean }) {
  const rec = useStore(recorderStore, (s) => s)
  const cs2 = useStore(gameStore, (s) => !!s.seenAt && Date.now() - s.seenAt < 90_000)
  if (!canRecord()) return null
  const on = rec.state === 'on'
  return (
    <section className={cn('su', className)} aria-label={t('While you play')}>
      {title && (
        <h2 className="ui-label su-h">
          {t('While you play')}
          <Info about={t('While you play')}>
            <p>{t('Record keeps the last 30 seconds of your screen on this PC. Press K to save them as a clip.')}</p>
            <p>{t('With your phone paired, you watch your death on it before the next round.')}</p>
            <p>{t('With CS2 connected, deaths and best rounds are saved by themselves.')}</p>
          </Info>
        </h2>
      )}
      <div className="su-row">
        <Tile
          icon="record"
          color="var(--red)"
          label={t('Record')}
          state={on ? t('On') : rec.state === 'asking' ? t('Pick a screen') : t('Off')}
          on={on}
          busy={rec.state === 'asking'}
          name={on ? t('Stop recording') : t('Record')}
          onClick={() => {
            tap()
            toggleRecording()
          }}
        />
        <Suspense fallback={phoneTile(t('Show code'))}>
          <PhoneTile />
        </Suspense>
        <Tile icon="wave" color="var(--orange)" label="CS2" state={cs2 ? t('On') : t('Connect')} on={cs2} name="Counter-Strike 2" onClick={() => tray.open('cs2')} />
      </div>
      {rec.state === 'error' && (
        <p className="ui-note su-note" data-tone="bad" role="status">
          {t(rec.error ?? 'Could not record')}
        </p>
      )}
      {on && !rec.sound && (
        <p className="ui-note su-note">
          {t('No game sound')}
          <Info about={t('No game sound')} text={t('Stop, record again, pick Entire screen and turn on "Share system audio".')} />
        </p>
      )}
    </section>
  )
}
