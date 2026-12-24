import { resetClubCheck } from '@/hooks/use-onboarding'
import { forgetPlaces } from '@/lib/audio/places'
import { forgetRecent } from '@/lib/room/recent'
import { updateSettings } from '@/lib/app/settings'

/** The keys a club PC clears when its person signs out. Lists the sync bookkeeping too, so the next person starts clean. */
const KEYS = ['callout.sync.v1', 'callout.device.kept.v1']

/**
 * A club PC forgets what its person had: rooms, places, name. Sync was stopped before this runs, so none of it is
 * sent to the account as a removal. A kept device never gets here.
 */
export function forgetThisDevice() {
  forgetRecent()
  forgetPlaces()
  resetClubCheck()
  updateSettings({ nickname: '' })
  for (const k of KEYS) {
    try {
      localStorage.removeItem(k)
    } catch {
      // nothing to remove
    }
  }
}
