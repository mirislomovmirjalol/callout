// The app's three places and how to get to them from anywhere: the room (or Home without one), Moments and Plans.
// A call keeps running in all of them. Light on purpose: the first page loads it.
import { tap } from '@/lib/haptics'
import { navigate, momentsPath, type Route } from '@/lib/router'
import { sessionStore } from '@/lib/session-state'
import { isSoloSpace } from '@/lib/solo-core'

export type Place = 'room' | 'moments' | 'plans'

/** The Moments page is its own chunk: warm it on hover or when the browser is idle. */
export const loadMoments = () => import('@/pages/Moments')

/** In a room with people (solo is not a call). */
export const inCall = () => {
  const s = sessionStore.get()
  return s.phase === 'room' && !isSoloSpace(s.space)
}

export const placeOf = (route: Route): Place => (route.page === 'moments' ? (route.tab === 'plans' ? 'plans' : 'moments') : 'room')

export function goPlace(to: Place) {
  tap()
  const s = sessionStore.get()
  const room = s.phase !== 'lobby' && s.space && !isSoloSpace(s.space) ? `/r/${s.space}` : '/'
  navigate(to === 'room' ? room : momentsPath(to === 'plans' ? 'plans' : 'clips'), false, 'service')
}
