import { useEffect, useLayoutEffect } from 'react'
import { useCall } from '@/components/shell/AppBar'
import { ChatBody } from '@/components/room/ChatPanel'
import { SoundsBody } from '@/components/room/Sounds'
import { tray, trayState } from '@/components/tray/tray-store'
import { IconButton, Segment } from '@/ui/kit'
import { t } from '@/lib/i18n'
import { setChatVisible } from '@/lib/room/chat'
import { useLayout } from '@/lib/app/layout'
import { closePanel, panelStore, type PanelTab } from '@/lib/room/panel'
import { usePresence } from '@/lib/app/presence'
import { useStore } from '@/lib/app/store'

const PANEL = [{ id: 'panel' }]
const NONE: typeof PANEL = []

/** Back to the dock's Chat button (the button that opens what was just closed). */
const toDock = () => (document.querySelector<HTMLElement>('.dockwrap .dbtn[aria-keyshortcuts="c"]') ?? document.querySelector<HTMLElement>('.dockwrap .dbtn'))?.focus()

/** Escape closes it at once: keyboard actions have no motion (SPEC-room-v2, Motion). */
function closeNow() {
  const root = document.documentElement
  root.dataset.kb = ''
  closePanel()
  requestAnimationFrame(() => requestAnimationFrame(() => delete root.dataset.kb))
}

/**
 * Chat and Sounds next to every page of a call (the room, Moments, Plans), in wide windows. One card, a two-way switch, and a close button: it can always be
 * closed, by that button, by the dock button of the tab showing, and by Escape (in the room: wherever the focus is).
 * Closed, the room takes the whole width. Remembered.
 */
export function SidePanel() {
  const lay = useLayout()
  const open = useStore(panelStore, (s) => s.open)
  const tab = useStore(panelStore, (s) => s.tab)
  const call = useCall()
  const shown = lay === 'wide' && open && call
  // The pages and the bar make room for it (ui/frame.css).
  useLayoutEffect(() => {
    document.documentElement.toggleAttribute('data-panel', shown)
    return () => document.documentElement.removeAttribute('data-panel')
  }, [shown])
  // Closing: it stays a moment, out of the grid, and slides away.
  const leaving = usePresence(shown ? PANEL : NONE, 180).some((p) => p.leaving) && lay === 'wide'

  // The window became wide while the chat or the sounds were a tray: they move into the panel, nothing is lost.
  useEffect(() => {
    if (lay !== 'wide') return
    const s = trayState.get()
    if (s.open && (s.name === 'chat' || s.name === 'sounds')) {
      panelStore.patch({ open: true, tab: s.name as PanelTab })
      tray.close({ instant: true, noFocus: true })
    }
  }, [lay])

  // Escape with the focus anywhere on the page (no tray open, no field that uses Escape itself) closes it too.
  useEffect(() => {
    if (!shown) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || trayState.get().open) return
      const a = document.activeElement
      if (a && a !== document.body && !a.closest('.pg-room')) return
      e.preventDefault()
      closeNow()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [shown])

  const chatOn = shown && tab === 'chat'
  useEffect(() => {
    if (!chatOn) return
    setChatVisible(true)
    return () => setChatVisible(false)
  }, [chatOn])

  if (!shown && !leaving) return null
  return (
    <aside
      className="rm-panel"
      data-leaving={!shown || undefined}
      inert={!shown}
      aria-label={t('Chat and sounds')}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || e.defaultPrevented) return
        e.preventDefault()
        closeNow()
        toDock()
      }}
    >
      <div className="rm-panel-head">
        <div className="rm-panel-switch">
          <Segment<PanelTab>
            label={t('Panel')}
            value={tab}
            options={[
              { value: 'chat', label: t('Chat') },
              { value: 'sounds', label: t('Sounds') },
            ]}
            onChange={(tab) => panelStore.patch({ tab })}
          />
        </div>
        <IconButton icon="x" iconSize={18} label={t('Close panel')} onClick={closePanel} />
      </div>
      <div className="rm-panel-body" key={tab}>
        {tab === 'chat' ? <ChatBody inTray={false} onEscape={toDock} /> : <div className="rm-panel-scroll"><SoundsBody /></div>}
      </div>
    </aside>
  )
}
