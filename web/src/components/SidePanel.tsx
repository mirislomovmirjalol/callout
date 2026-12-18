import { useEffect, useLayoutEffect } from 'react'
import { useCall } from '@/components/shell/AppBar'
import { ChatBody } from '@/components/ChatPanel'
import { SoundsBody } from '@/components/Sounds'
import { tray, trayState } from '@/components/tray/tray-store'
import { IconButton, Segment } from '@/ui/kit'
import { t } from '@/lib/i18n'
import { setChatVisible } from '@/lib/chat'
import { useLayout } from '@/lib/layout'
import { closePanel, panelStore, type PanelTab } from '@/lib/panel'
import { usePresence } from '@/lib/presence'
import { useStore } from '@/lib/store'

const PANEL = [{ id: 'panel' }]
const NONE: typeof PANEL = []

/**
 * Chat and Sounds next to every page of a call (the room, Moments, Plans), in wide windows. One card, a two-way switch, and a close button: it can always be
 * closed, by that button, by the dock button of the tab showing, and by Escape while the focus is inside it.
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
      aria-label="Chat and sounds"
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || e.defaultPrevented) return
        e.preventDefault()
        closePanel()
        document.querySelector<HTMLElement>('.dockwrap .dbtn')?.focus()
      }}
    >
      <div className="rm-panel-head">
        <div className="rm-panel-switch">
          <Segment<PanelTab>
            label="Panel"
            value={tab}
            options={[
              { value: 'chat', label: t('Chat') },
              { value: 'sounds', label: t('Sounds') },
            ]}
            onChange={(tab) => panelStore.patch({ tab })}
          />
        </div>
        <IconButton icon="x" iconSize={18} label="Close panel" onClick={closePanel} />
      </div>
      <div className="rm-panel-body" key={tab}>
        {tab === 'chat' ? <ChatBody inTray={false} onEscape={() => document.querySelector<HTMLElement>('.dockwrap .dbtn')?.focus()} /> : <div className="rm-panel-scroll"><SoundsBody /></div>}
      </div>
    </aside>
  )
}
