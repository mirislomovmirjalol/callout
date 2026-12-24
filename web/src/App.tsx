import { lazy, Suspense, useEffect } from 'react'
import { Notices, Reconnecting } from '@/components/Notices'
import { TrayHost } from '@/components/tray/TrayHost'
import { loadSteps } from '@/components/tray/tray-steps'
import { AppBar } from '@/components/shell/AppBar'
import { loadMoments } from '@/components/shell/places'
import { Home } from '@/pages/Home'
import { loadAccount } from '@/lib/account/account'
import { leaveSession, preloadRoom } from '@/lib/call/join'
import { useRoute } from '@/lib/app/router'
import { sessionStore } from '@/lib/call/session-state'
import { useStore } from '@/lib/app/store'
import { peekTravel } from '@/lib/app/travel'
import { isSoloSpace } from '@/lib/phone/solo-core'

// A first visit only needs the home page. The call code and the room load while the user types.
const Lobby = lazy(() => import('@/pages/Lobby').then((m) => ({ default: m.Lobby })))
const Room = lazy(() => import('@/pages/Room').then((m) => ({ default: m.Room })))
const SidePanel = lazy(() => import('@/components/room/SidePanel').then((m) => ({ default: m.SidePanel })))
const PlanSheet = lazy(() => import('@/components/tactics/PlanSheet').then((m) => ({ default: m.PlanSheet })))
const PlanBuilderHost = lazy(() => import('@/components/tactics/PlanBuilderHost').then((m) => ({ default: m.PlanBuilderHost })))
const Download = lazy(() => import('@/pages/Download'))
const LinkPage = lazy(() => import('@/pages/LinkPage'))
const NamePage = lazy(() => import('@/pages/NamePage'))
const Moments = lazy(loadMoments)

export default function App() {
  const route = useRoute()
  const phase = useStore(sessionStore, (s) => s.phase)
  const sessionSpace = useStore(sessionStore, (s) => s.space)
  const error = useStore(sessionStore, (s) => s.lobbyError)
  const reconnecting = useStore(sessionStore, (s) => s.socket === 'reconnecting' && s.phase === 'room' && !isSoloSpace(s.space))

  useEffect(() => {
    void loadAccount()
    preloadRoom()
    const idle = window.requestIdleCallback as typeof window.requestIdleCallback | undefined
    const warm = () => {
      void loadSteps()
      void loadMoments()
    }
    if (idle) idle(warm, { timeout: 4000 })
    else window.setTimeout(warm, 1500)
  }, [])

  // Navigating elsewhere (back button, link) ends the call. Moments is the other service of the same app: the call keeps running there.
  // Solo (lib/phone/solo.ts) is not a call: it stays on everywhere until stopped or a real room is joined.
  const solo = isSoloSpace(sessionSpace)
  useEffect(() => {
    if (route.page === 'moments' || solo) return
    if (phase !== 'lobby' && (route.page !== 'room' || route.space !== sessionSpace)) leaveSession()
  }, [route, phase, sessionSpace, solo])

  // A tapped Home card keeps Home on screen while the call connects, then travels into the room.
  const travel = peekTravel()
  const stayHome = route.page === 'room' && phase !== 'room' && !error && travel?.kind === 'home' && travel.space === route.space

  let page
  if (route.page === 'download') page = <Download />
  else if (route.page === 'name') page = <NamePage key={route.name} name={route.name} />
  else if (route.page === 'link') page = <LinkPage key={route.kind + route.code} kind={route.kind} code={route.code} />
  else if (route.page === 'moments') page = <Moments tab={route.tab} />
  else if (route.page === 'home' || stayHome) page = <Home />
  else if (phase === 'room' && !solo) page = <Room />
  else page = <Lobby key={route.space} room={route.space} />

  // The room has its own dock and Home its own top bar. Moments and Plans keep a running call: their bar has the chat and the mic.
  const calling = phase === 'room' && !solo
  const bar = route.page === 'moments' && calling

  return (
    <div id="app">
      <div id="shift">
        <Suspense fallback={stayHome || (travel?.kind === 'home' && route.page === 'room') ? <Home /> : null}>{page}</Suspense>
        {bar && <AppBar />}
        {calling && (
          <Suspense fallback={null}>
            <SidePanel />
            <PlanSheet />
          </Suspense>
        )}
        <TrayHost />
        <Suspense fallback={null}>
          <PlanBuilderHost />
        </Suspense>
      </div>
      <Notices />
      {reconnecting && <Reconnecting />}
      {/* Read by Safari to colour its bars (never painted): ui/base.css. */}
      <div className="ui-tint top" aria-hidden="true" />
      <div className="ui-tint side" aria-hidden="true" />
    </div>
  )
}
