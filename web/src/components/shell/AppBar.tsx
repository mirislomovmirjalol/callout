// The one bar of the app, the same on every page: where you are (Room, Moments, Plans) and, in a call, the chat and
// the mic next to it. Nothing has to be left to reach anything else.
//
//   sidebar (computers, an iPad on its side) a left sidebar with names: places, the room and its controls, you (Sidebar.tsx)
//   roomy   (tablets) one dock with everything: mic, sound, the places, sounds, chat, record, phone, settings, leave
//   tight   (phones, narrow windows) places, chat and mic; the room's other controls sit above it on the Room page (RoomActions)
//   side    (a phone on its side) the same, upright on the edge away from the camera cutout
//   rail    (the iPhone Duo as a Home Screen app) the same, inside the control rail
// The places are icons in equal cells; hold the bar (or press and slide) to see every name (ui/Tabs peek).
// Styles: ui/screens/shell.css.
import '@/ui/screens/shell.css'
import { useLayoutEffect, type ReactNode } from 'react'
import { Icon } from '@/components/Icon'
import { goPlace, loadMoments, placeOf, type Place } from '@/components/shell/places'
import { Sidebar } from '@/components/shell/Sidebar'
import { canRecord } from '@/lib/clip-actions'
import { useRail } from '@/lib/device'
import { t } from '@/lib/i18n'
import { layoutStore, safeInsets, useLayout } from '@/lib/layout'
import { panelStore } from '@/lib/panel'
import { useRoute } from '@/lib/router'
import { useSetting } from '@/lib/settings'
import { useStore } from '@/lib/store'
import { useRenderProbe } from '@/lib/ui-store'
import { cn } from '@/lib/utils'
import { Tabs, type TabItem } from '@/ui/Tabs'
import { DockButton, TalkChip, phone, settings, useCall, useCallButtons, useRecord, useSide } from './controls'

export { DockButton, useCall } from './controls'

/** Is there room for everything in one row? Phones never; a window, when the chat panel leaves 700 px. A sidebar holds it all. */
export function useTight(): boolean {
  const lay = useLayout()
  const rail = useRail()
  const side = useSide()
  const panel = useStore(panelStore, (s) => s.open)
  const call = useCall()
  const width = useStore(layoutStore, (s) => s.width)
  if (side) return false
  const free = width - (lay === 'wide' && panel && call ? Math.min(380, Math.max(320, width * 0.34)) + 24 : 0)
  return lay === 'compact' || lay === 'side' || !!rail || free < (call ? 748 : 520)
}

function Places({ upright, block, cell, growTo }: { upright?: boolean; block?: boolean; cell: number; growTo?: 'left' | 'right' }) {
  const place = placeOf(useRoute())
  const call = useCall()
  const items: TabItem<Place>[] = [
    {
      id: 'room',
      label: call ? t('Room') : t('Home'),
      icon: (
        <span className="ab-ic">
          <Icon name={call ? 'headphones' : 'home'} size={22} />
          {call && <span className="ab-call" aria-hidden="true" />}
        </span>
      ),
    },
    { id: 'moments', label: t('Moments'), icon: <Icon name="film" size={22} /> },
    { id: 'plans', label: t('Plans'), icon: <Icon name="plan" size={22} /> },
  ]
  return (
    <nav className="ab-places" aria-label={t('Places')} onPointerEnter={() => void loadMoments()} onPointerDown={() => void loadMoments()}>
      <Tabs peek cell={cell} block={block} orient={upright ? 'v' : 'h'} growTo={growTo} variant="bar" items={items} value={place} onChange={goPlace} label={t('Places')} />
    </nav>
  )
}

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
  const tight = useTight()
  const call = useCall()
  const ptt = useSetting('transmitMode') === 'ptt'
  const short = useStore(layoutStore, (s) => s.height < 440)
  const b = useCallButtons()
  const rec = useRecord()
  const sideEdge = useSideEdge(!rail && lay === 'side')
  useBarMark(rail ? 'rail' : lay === 'side' ? 'side' : 'bottom', !rail && lay === 'side' ? sideEdge : undefined)
  const host = canRecord()

  if (rail || lay === 'side') {
    // The Duo closed on its side leaves about 160 px under the status glyphs: the places only, the rest is in the room.
    const few = !!rail && short
    const edge = rail ?? sideEdge
    return (
      <div className={cn('dockwrap ab', rail ? 'ui-rail' : 'ab-side')} data-few={few || undefined} data-edge={edge}>
        {rail && <span />}
        <div className="ab-col">
          <Places upright cell={few ? 44 : 52} growTo={edge === 'right' ? 'left' : 'right'} />
          {call && !few && (
            <div className="dock" role="toolbar" aria-label={t('Call')} aria-orientation="vertical">
              <DockButton {...b.chat} />
              <DockButton {...b.mic} />
            </div>
          )}
        </div>
      </div>
    )
  }
  if (tight) {
    return (
      <div className="dockwrap ab ab-bottom" data-tight="">
        <Places cell={60} block={lay === 'compact'} />
        {call && (
          <div className="dock" role="toolbar" aria-label={t('Call')}>
            <DockButton {...b.chat} />
            <DockButton {...b.mic} />
          </div>
        )}
      </div>
    )
  }
  // No call: Home and Moments show Record, Phone and CS2 as tiles, so the bar is only the places.
  if (!call) {
    return (
      <div className="dockwrap ab ab-bottom">
        <Places cell={64} />
      </div>
    )
  }
  return (
    <div className="dockwrap ab ab-bottom">
      <div className="dock" role="toolbar" aria-label={t('Controls')}>
        <DockButton {...b.mic} />
        <DockButton {...b.sound} word={undefined} />
        <DockButton {...b.voice} word={undefined} />
        {ptt && <TalkChip />}
        <Places cell={52} />
        <DockButton {...b.chat} />
        <DockButton {...b.sounds} word={undefined} />
        {rec && <DockButton {...rec} word={undefined} />}
        {host && <DockButton {...phone()} word={undefined} />}
        <DockButton {...settings()} word={undefined} />
        <DockButton {...b.leave} word={undefined} />
      </div>
    </div>
  )
}

export function AppBar(): ReactNode {
  useRenderProbe('Dock')
  const lay = useLayout()
  const rail = useRail()
  const side = useSide()
  if (side) return <Sidebar side={side} />
  return <Bar rail={rail} lay={lay} />
}

/** The room's other controls, above the bar on phones and in narrow windows: round buttons with their word under them. */
export function RoomActions(): ReactNode {
  const tight = useTight()
  const rail = useRail()
  const few = useStore(layoutStore, (s) => s.height < 440) && !!rail
  const ptt = useSetting('transmitMode') === 'ptt'
  const b = useCallButtons()
  const rec = useRecord()
  if (!tight) return null
  return (
    <div className="ab-room">
      {ptt && <TalkChip />}
      <div className="ab-acts" role="toolbar" aria-label={t('Room controls')}>
        {few && <DockButton {...b.mic} main={undefined} word={b.mic.label} />}
        {few && <DockButton {...b.chat} word={t('Chat')} />}
        <DockButton {...b.sound} />
        <DockButton {...b.sounds} />
        <DockButton {...b.voice} />
        {rec && <DockButton {...rec} />}
        {canRecord() && <DockButton {...phone()} />}
        {!few && <DockButton {...settings()} />}
        <DockButton {...b.leave} />
      </div>
    </div>
  )
}
