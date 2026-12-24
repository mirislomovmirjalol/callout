import { tap } from '@/lib/app/haptics'
import { createStore } from '@/lib/app/store'

/** Every action opens the one tray; its next step changes the content and the height. */
export type StepName =
  | 'person'
  | 'peerstats'
  | 'sounds'
  | 'invite'
  | 'newroom'
  | 'newroom2'
  | 'homescreen'
  | 'removeroom'
  | 'join'
  | 'channels'
  | 'newchannel'
  | 'chat'
  | 'doctor'
  | 'phone'
  | 'signin'
  | 'signin.phone'
  | 'account'
  | 'profile'
  | 'password'
  | 'devices'
  | 'friends'
  | 'squad'
  | 'squadinvite'
  | 'settings'
  | 'settings.sound'
  | 'settings.place'
  | 'settings.tune'
  | 'settings.mic'
  | 'settings.out'
  | 'settings.noise'
  | 'settings.gate'
  | 'settings.level'
  | 'settings.delay'
  | 'settings.ptt'
  | 'settings.alerts'
  | 'settings.assistant'
  | 'settings.more'
  | 'settings.keys'
  | 'settings.overlay'
  | 'settings.positions'
  | 'settings.lab'
  | 'settings.voice'
  | 'settings.hear'
  | 'settings.app'
  | 'settings.tools'
  | 'settings.search'
  | 'moments.settings'
  | 'cs2'

export type StepParams = Record<string, unknown>

export interface OpenOptions {
  /** What the tray belongs to: on a desktop a small step becomes a popover pointing at it. Left out, it is the control
      that was just pressed (or focused and activated with a key); null opens it in the middle. */
  anchor?: HTMLElement | null
}

export interface CloseOptions {
  instant?: boolean
  noFocus?: boolean
  done?: () => void
}

interface Controller {
  open(name: StepName, params?: StepParams, opts?: OpenOptions): void
  go(name: StepName, params?: StepParams): void
  back(): void
  close(opts?: CloseOptions): void
}

/** What the rest of the app needs to know: is a tray open, which step, how deep. */
export const trayState = createStore({ open: false, name: null as StepName | null, depth: 0 })

/** What is typed in the settings search. The field (in the window's sidebar, or on top of the list on a phone), the
    results, and the Esc key (which clears it before it closes the window) all read this one place. */
export const settingsSearch = createStore({ q: '' })

let controller: Controller | null = null
export function registerTray(c: Controller | null) {
  controller = c
}

export const tray = {
  open: (name: StepName, params?: StepParams, opts?: OpenOptions) => {
    // Here, in the tap itself: the tray loads its steps a moment later, when the gesture is over.
    tap()
    controller?.open(name, params, opts)
  },
  go: (name: StepName, params?: StepParams) => controller?.go(name, params),
  back: () => controller?.back(),
  close: (opts?: CloseOptions) => controller?.close(opts),
  /** Open it, or close it when this very step is already showing. */
  toggle(name: StepName, params?: StepParams, opts?: OpenOptions) {
    const s = trayState.get()
    if (s.open && s.name === name) controller?.close()
    else tray.open(name, params, opts)
  },
  isOpen: () => trayState.get().open,
}
