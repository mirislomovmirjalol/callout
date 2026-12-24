// The app's three places and how to get to them: the room (or Home without one), Moments and Plans. A call keeps
// running in all of them. Moments and Plans open from Settings, Game tools; their Back goes to the room. Light on
// purpose: the first page loads it.
import { tap } from '@/lib/app/haptics'
import { navigate, momentsPath } from '@/lib/app/router'
import { sessionStore } from '@/lib/call/session-state'
import { isSoloSpace } from '@/lib/phone/solo-core'

export type Place = 'room' | 'moments' | 'plans'

/** The Moments page is its own chunk: warm it on hover or when the browser is idle. */
export const loadMoments = () => import('@/pages/Moments')

export function goPlace(to: Place) {
  tap()
  const s = sessionStore.get()
  const room = s.phase !== 'lobby' && s.space && !isSoloSpace(s.space) ? `/r/${s.space}` : '/'
  navigate(to === 'room' ? room : momentsPath(to === 'plans' ? 'plans' : 'clips'), false, 'service')
}
