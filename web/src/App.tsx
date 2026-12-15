import { m } from 'motion/react'
import { useEffect } from 'react'
import { Toaster } from '@/components/ui/sonner'
import { TooltipProvider } from '@/components/ui/tooltip'
import { Home } from '@/pages/Home'
import { Lobby } from '@/pages/Lobby'
import { Room } from '@/pages/Room'
import { enter, MotionProvider } from '@/lib/motion'
import { useRoute } from '@/lib/router'
import { leaveRoom, sessionStore } from '@/lib/session'
import { useSetting } from '@/lib/settings'
import { useStore } from '@/lib/store'

export default function App() {
  const route = useRoute()
  const phase = useStore(sessionStore, (s) => s.phase)
  const theme = useSetting('theme')
  const sessionSpace = useStore(sessionStore, (s) => s.space)

  // Navigating elsewhere (back button, link) ends the call.
  useEffect(() => {
    if (phase !== 'lobby' && (route.page !== 'room' || route.space !== sessionSpace)) leaveRoom()
  }, [route, phase, sessionSpace])

  let page
  let key: string
  if (route.page === 'home') {
    page = <Home />
    key = 'home'
  } else if (phase === 'room') {
    page = <Room />
    key = 'room'
  } else {
    page = <Lobby key={route.space} room={route.space} />
    key = `lobby:${route.space}`
  }

  // Pages only animate in: an exit would hold the old page on screen while its session state is already gone.
  // The wrapper only fades (never moves, which also keeps the room's fixed control bar in place);
  // each page staggers its own sections in with riseIn.
  return (
    <MotionProvider>
      <TooltipProvider>
        <m.div
          key={key}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1, transition: enter }}
        >
          {page}
        </m.div>
        <Toaster theme={theme} position="bottom-center" offset={96} duration={2600} />
      </TooltipProvider>
    </MotionProvider>
  )
}
