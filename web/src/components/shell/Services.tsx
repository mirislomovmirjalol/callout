// The two services of the app and the way between them: Comms (rooms, voice, chat) and Moments (the game side).
// Wide screens get a small switch in the page's own top row; phones get a bottom bar. A call keeps running in Moments,
// and a pill there brings you back to it.
import '@/design/services.css'
import { Icon, type IconName } from '@/components/Icon'
import { spaceTitle } from '@/lib/identity'
import { isSoloSpace } from '@/lib/solo-core'
import { t } from '@/lib/i18n'
import { momentsPath, navigate, useRoute, type MomentsTab } from '@/lib/router'
import { sessionStore } from '@/lib/session-state'
import { useStore } from '@/lib/store'
import { tap } from '@/lib/haptics'
import { cn } from '@/lib/utils'

export type Service = 'comms' | 'moments'

/** The Moments page is its own chunk: warm it on hover or when the browser is idle. */
export const loadMoments = () => import('@/pages/Moments')

let lastTab: MomentsTab = 'clips'
export const rememberMomentsTab = (tab: MomentsTab) => (lastTab = tab)

/** Comms is the call when there is one, Home otherwise. */
function commsPath(): string {
  const s = sessionStore.get()
  return s.phase !== 'lobby' && s.space && !isSoloSpace(s.space) ? `/r/${s.space}` : '/'
}

export function goService(to: Service) {
  tap()
  navigate(to === 'comms' ? commsPath() : momentsPath(lastTab), false, 'service')
}

const SERVICES: Array<{ id: Service; label: string; icon: IconName }> = [
  { id: 'comms', label: t('Comms'), icon: 'headphones' },
  { id: 'moments', label: t('Moments'), icon: 'film' },
]

function useService(): Service {
  const route = useRoute()
  return route.page === 'moments' ? 'moments' : 'comms'
}

/** The switch in a page's top row (hidden on phones in portrait, where the bottom bar does it). */
export function ServiceSwitch({ className }: { className?: string }) {
  const cur = useService()
  return (
    <nav className={cn('svc-switch', className)} aria-label="Services">
      {SERVICES.map((s) => (
        <button
          key={s.id}
          type="button"
          className="svc-opt"
          aria-label={s.label}
          aria-current={cur === s.id ? 'page' : undefined}
          onPointerEnter={s.id === 'moments' ? () => void loadMoments() : undefined}
          onClick={() => cur !== s.id && goService(s.id)}
        >
          <Icon name={s.icon} size={18} />
          <span>{s.label}</span>
        </button>
      ))}
    </nav>
  )
}

/** The phone's bottom bar, on Home and in Moments. */
export function ServiceBar() {
  const cur = useService()
  const inCall = useStore(sessionStore, (s) => s.phase === 'room' && !isSoloSpace(s.space))
  return (
    <nav className="svc-bar" aria-label="Services">
      {SERVICES.map((s) => (
        <button key={s.id} type="button" className="svc-tab" aria-current={cur === s.id ? 'page' : undefined} onPointerDown={s.id === 'moments' ? () => void loadMoments() : undefined} onClick={() => cur !== s.id && goService(s.id)}>
          <span className="svc-ic">
            <Icon name={s.icon} size={22} />
            {s.id === 'comms' && inCall && <span className="svc-live" aria-hidden="true" />}
          </span>
          <span>{s.id === 'comms' && inCall ? t('In call') : s.label}</span>
        </button>
      ))}
    </nav>
  )
}

/** Outside the room while the call runs: who you are with, Mute, and the way back. */
export function CallPill() {
  const phase = useStore(sessionStore, (s) => s.phase)
  const space = useStore(sessionStore, (s) => s.space)
  const muted = useStore(sessionStore, (s) => s.muted || s.deafened)
  const talking = useStore(sessionStore, (s) => s.localSpeaking && s.transmitting && !s.muted && !s.deafened)
  const n = useStore(sessionStore, (s) => s.peers.length + 1)
  if (phase === 'lobby' || !space || isSoloSpace(space)) return null
  const joining = phase !== 'room'
  return (
    <div className="callpill" role="group" aria-label="Your call">
      <button type="button" className="cp-back" onClick={() => navigate(`/r/${space}`, false, 'service')}>
        <span className={cn('cp-dot', talking && 'on', joining && 'wait')} aria-hidden="true" />
        <span className="cp-tx">
          <b>{spaceTitle(space)}</b>
          <small>{joining ? 'Joining' : `${n} in call`}</small>
        </span>
      </button>
      <button
        type="button"
        className={cn('cp-mute', muted && 'off')}
        aria-label={muted ? 'Unmute' : 'Mute'}
        aria-pressed={muted}
        disabled={joining}
        onClick={() => {
          tap()
          void import('@/lib/session').then((m) => m.toggleMute())
        }}
      >
        <Icon name={muted ? 'micoff' : 'mic'} size={20} />
      </button>
    </div>
  )
}
