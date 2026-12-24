// The call outside the room. Moments and Plans keep the call running, so their pages get a small bar with the chat and
// the mic: at the bottom, upright on the edge without the camera cutout for a phone on its side, inside the control
// rail on the iPhone Duo. The room has its own dock (components/room/RoomDock.tsx); Home has its own top bar.
// Styles: ui/screens/shell.css.
import '@/ui/screens/shell.css'
import { useLayoutEffect, type ReactNode } from 'react'
import { useRail } from '@/lib/app/device'
import { t } from '@/lib/i18n'
import { layoutStore, safeInsets, useLayout } from '@/lib/app/layout'
import { useStore } from '@/lib/app/store'
import { useRenderProbe } from '@/lib/app/ui-store'
import { cn } from '@/lib/app/utils'
import { DockButton, useCall, useCallButtons } from './controls'

export { useCall } from './controls'

/** Tells the frame how much room the bar takes, and on which edge (ui/frame.css). */
function useBarMark(kind: 'bottom' | 'side' | 'rail', edge?: 'left' | 'right') {
  useLayoutEffect(() => {
    const root = document.documentElement
    root.dataset.bar = kind
    if (edge) root.dataset.barEdge = edge
    else delete root.dataset.barEdge
    return () => {
      if (root.dataset.bar === kind) delete root.dataset.bar
      delete root.dataset.barEdge
    }
  }, [kind, edge])
}

/** A phone on its side: the bar goes on the edge without the camera cutout (Android reports it on one side only;
 *  iPhones report both sides alike, and then it stays on the trailing edge). */
function useSideEdge(on: boolean): 'left' | 'right' {
  const w = useStore(layoutStore, (s) => s.width)
  const h = useStore(layoutStore, (s) => s.height)
  if (!on || !w || !h) return 'right'
  const i = safeInsets()
  return i.r > i.l + 8 ? 'left' : 'right'
}

function Bar({ rail, lay }: { rail: 'left' | 'right' | null; lay: string }): ReactNode {
  const b = useCallButtons()
  const sideEdge = useSideEdge(!rail && lay === 'side')
  const upright = !!rail || lay === 'side'
  useBarMark(rail ? 'rail' : lay === 'side' ? 'side' : 'bottom', !rail && lay === 'side' ? sideEdge : undefined)
  const dock = (
    <div className="dock" role="toolbar" aria-label={t('Call')} aria-orientation={upright ? 'vertical' : 'horizontal'}>
      <DockButton {...b.chat} />
      <DockButton {...b.mic} />
    </div>
  )
  if (upright) {
    return (
      <div className={cn('dockwrap ab', rail ? 'ui-rail' : 'ab-side')} data-edge={rail ?? sideEdge}>
        {rail && <span />}
        <div className="ab-col">{dock}</div>
      </div>
    )
  }
  return <div className="dockwrap ab ab-bottom">{dock}</div>
}

export function AppBar(): ReactNode {
  useRenderProbe('Dock')
  const lay = useLayout()
  const rail = useRail()
  const call = useCall()
  if (!call) return null
  return <Bar rail={rail} lay={lay} />
}
