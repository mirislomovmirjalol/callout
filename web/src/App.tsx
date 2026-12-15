import { m } from 'motion/react'
import { lazy, Suspense, useEffect } from 'react'
import { Toasts } from '@/components/Toasts'
import { Home } from '@/pages/Home'
import { leaveSession, preloadRoom } from '@/lib/join'
import { enter, MotionProvider } from '@/lib/motion'
import { useRoute } from '@/lib/router'
import { sessionStore } from '@/lib/session-state'
import { useStore } from '@/lib/store'

// A first visit only needs the home page. The call code and the room load while the user types.
const Lobby = lazy(() => import('@/pages/Lobby').then((m) => ({ default: m.Lobby })))
const Room = lazy(() => import('@/pages/Room').then((m) => ({ default: m.Room })))
const Download = lazy(() => import('@/pages/Download'))

export default function App() {
  const route = useRoute()
  const phase = useStore(sessionStore, (s) => s.phase)
  const sessionSpace = useStore(sessionStore, (s) => s.space)

  useEffect(preloadRoom, [])

  // Navigating elsewhere (back button, link) ends the call.
  useEffect(() => {
    if (phase !== 'lobby' && (route.page !== 'room' || route.space !== sessionSpace)) leaveSession()
  }, [route, phase, sessionSpace])

  let page
  let key: string
  if (route.page === 'home') {
    page = <Home />
    key = 'home'
  } else if (route.page === 'download') {
    page = <Download />
    key = 'download'
  } else if (phase === 'room') {
    page = <Room />
    key = 'room'
  } else {
    page = <Lobby key={route.space} room={route.space} />
    key = `lobby:${route.space}`
  }

  // Pages only fade in: an exit would hold the old page on screen while its session state is already gone.
  return (
    <MotionProvider>
        <Suspense fallback={null}>
          <m.div key={key} initial={{ opacity: 0 }} animate={{ opacity: 1, transition: enter }}>
            {page}
          </m.div>
        </Suspense>
        <Toasts />
    </MotionProvider>
  )
}
