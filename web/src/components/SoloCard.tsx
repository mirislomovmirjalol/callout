// Solo mode on the PC (lib/solo.ts): three steps with their state (screen shared, phone scanned, CS2 connected, which
// is optional), and Stop. Shown on Home and in Moments > Live while solo is on. Loaded lazily (it needs deck-host).
import { Icon, type IconName } from '@/components/Icon'
import { Btn } from '@/components/tray/ui'
import { useDeck } from '@/lib/deck-host'
import { gameStore } from '@/lib/game'
import { t } from '@/lib/i18n'
import { recorderStore, startRecording } from '@/lib/recorder'
import { momentsPath, navigate } from '@/lib/router'
import { stopSolo, useSolo } from '@/lib/solo'
import { useStore } from '@/lib/store'
import { cn } from '@/lib/utils'
import { openPhone } from './Solo'

function Step({ icon, done, title, sub, action }: { icon: IconName; done: boolean; title: string; sub: string; action?: React.ReactNode }) {
  return (
    <div className={cn('row tall plain solo-step', done && 'done')}>
      <Icon name={done ? 'check' : icon} />
      <span className="tx">
        {title}
        <small>{sub}</small>
      </span>
      {action}
    </div>
  )
}

export default function SoloCard() {
  const solo = useSolo()
  const rec = useStore(recorderStore, (s) => s.state)
  const phones = useDeck().phones.filter((p) => !p.local).length
  const cs2 = useStore(gameStore, (s) => !!s.seenAt && Date.now() - s.seenAt < 90_000)
  if (!solo) return null
  return (
    <div className="solo stack" aria-label={t('Solo')}>
      <Step
        icon="monitor"
        done={rec === 'on'}
        title={rec === 'on' ? t('Your screen is recorded') : t('Share your screen')}
        sub={rec === 'on' ? t('The last 30 seconds, kept on this PC') : rec === 'asking' ? t('Pick the screen CS2 is on') : t('Pick the screen CS2 is on')}
        action={rec !== 'on' && <Btn small tone="quiet" label={t('Share')} onClick={() => void startRecording()} />}
      />
      <Step
        icon="phone"
        done={phones > 0}
        title={phones > 0 ? t('Phone connected') : t('Scan the code with your phone')}
        sub={phones > 0 ? t('Die, then tap Replay on the phone') : t('The camera opens the page, nothing to install')}
        action={phones === 0 && <Btn small tone="quiet" label={t('Show code')} onClick={openPhone} />}
      />
      <Step
        icon="wave"
        done={cs2}
        title={cs2 ? t('CS2 connected') : t('Automatic replays (optional)')}
        sub={cs2 ? t('Every death replays by itself') : t('Connect CS2 and you never tap Replay')}
        action={!cs2 && <Btn small tone="quiet" label={t('Connect')} onClick={() => navigate(momentsPath('settings'), false, 'service')} />}
      />
      <Btn tone="quiet" small label={t('Stop solo')} onClick={stopSolo} />
    </div>
  )
}
