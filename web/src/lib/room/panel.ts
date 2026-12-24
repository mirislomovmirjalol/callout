// The side panel (Chat and Sounds) that wide windows have next to the room. Open or closed is remembered.
// In every other layout the same two things are trays.
import { tray, trayState } from '@/components/tray/tray-store'
import { layout } from '@/lib/app/layout'
import { createStore } from '@/lib/app/store'

/** The chat field's id: panel.ts must not import the chat component, or the call code lands in the first download. */
export const CHAT_INPUT_ID = 'chat-input'

export type PanelTab = 'chat' | 'sounds'
const KEY = 'callout.panel.v1'

function load(): { open: boolean; tab: PanelTab } {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null') as { open?: unknown; tab?: unknown } | null
    return { open: raw?.open !== false, tab: raw?.tab === 'sounds' ? 'sounds' : 'chat' }
  } catch {
    return { open: true, tab: 'chat' }
  }
}

export const panelStore = createStore(load())
panelStore.subscribe(() => {
  try {
    localStorage.setItem(KEY, JSON.stringify(panelStore.get()))
  } catch {
    // private mode: it lasts for this visit only
  }
})

export const panelWanted = () => layout() === 'wide'
export const closePanel = () => panelStore.patch({ open: false })

/** The dock button of a tab: opens the panel on that tab, or closes it when that tab is the one showing. */
function togglePanel(tab: PanelTab) {
  const s = panelStore.get()
  if (s.open && s.tab === tab) panelStore.patch({ open: false })
  else panelStore.patch({ open: true, tab })
}

export function toggleChat() {
  if (panelWanted()) togglePanel('chat')
  else tray.toggle('chat')
}

export function toggleSounds() {
  if (panelWanted()) togglePanel('sounds')
  else tray.toggle('sounds')
}

/** T and Enter: open the chat wherever it lives and put the cursor in the message field. */
export function focusChat() {
  if (!panelWanted()) {
    if (!trayState.get().open) tray.open('chat')
    return
  }
  panelStore.patch({ open: true, tab: 'chat' })
  window.requestAnimationFrame(() => document.getElementById(CHAT_INPUT_ID)?.focus())
}
