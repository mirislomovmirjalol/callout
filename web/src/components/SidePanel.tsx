import { useEffect } from 'react'
import { ChatBody } from '@/components/ChatPanel'
import { SoundsBody } from '@/components/Sounds'
import { Segment } from '@/components/tray/ui'
import { trayState } from '@/components/tray/tray-store'
import { tray } from '@/components/tray/tray-store'
import { setChatVisible } from '@/lib/chat'
import { useLayout } from '@/lib/layout'
import { closePanel, panelStore, type PanelTab } from '@/lib/panel'
import { useStore } from '@/lib/store'

/**
 * Chat and Sounds next to the room, in wide windows. One card, a two-way switch, and a close button: it can always be
 * closed, by that button, by the dock button of the tab showing, and by Escape while the focus is inside it.
 * Closed, the room takes the whole width. Remembered.
 */
export function SidePanel() {
  const lay = useLayout()
  const open = useStore(panelStore, (s) => s.open)
  const tab = useStore(panelStore, (s) => s.tab)
  const shown = lay === 'wide' && open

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

  if (!shown) return null
  return (
    <aside
      className="sidepanel"
      aria-label="Chat and sounds"
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || e.defaultPrevented) return
        e.preventDefault()
        closePanel()
        document.querySelector<HTMLElement>('.dockwrap .dbtn')?.focus()
      }}
    >
      <div className="sp-head">
        <div className="sp-switch">
          <Segment<PanelTab>
            label="Panel"
            value={tab}
            options={[
              { value: 'chat', label: 'Chat' },
              { value: 'sounds', label: 'Sounds' },
            ]}
            onChange={(t) => panelStore.patch({ tab: t })}
          />
        </div>
        <button className="close" type="button" aria-label="Close panel" onClick={closePanel}>
          <svg width="30" height="30" viewBox="0 0 30 30" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" aria-hidden="true">
            <path d="M10.5 10.5l9 9M19.5 10.5l-9 9" />
          </svg>
        </button>
      </div>
      <div className="sp-body" key={tab}>
        {tab === 'chat' ? <ChatBody inTray={false} onEscape={() => document.querySelector<HTMLElement>('.dockwrap .dbtn')?.focus()} /> : <div className="sp-scroll"><SoundsBody /></div>}
      </div>
    </aside>
  )
}
