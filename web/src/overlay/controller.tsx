import { createRoot, type Root } from 'react-dom/client'
import { pushNotice } from '@/lib/notices'
import { sessionStore } from '@/lib/session-state'
import { createStore, useStore } from '@/lib/store'

/** The slice of the Document Picture-in-Picture API we use (not in TypeScript's DOM lib yet). */
interface DocumentPictureInPicture {
  readonly window: Window | null
  requestWindow(options?: {
    width?: number
    height?: number
    disallowReturnToOpener?: boolean
    preferInitialWindowPlacement?: boolean
  }): Promise<Window>
}

function pipApi(): DocumentPictureInPicture | null {
  const api = (window as unknown as { documentPictureInPicture?: DocumentPictureInPicture }).documentPictureInPicture
  return api ?? null
}

/** Chrome / Edge 116+ on desktop. */
export function isOverlaySupported(): boolean {
  return typeof window !== 'undefined' && pipApi() !== null
}

/** Small by default; the list still works down to 160 x 80. */
export const DEFAULT_OVERLAY_SIZE = { width: 220, height: 120 } as const

const overlayState = createStore({ open: false })

/** True while the overlay window is open. Stays correct when the user closes it with its own X. */
export function useOverlayOpen(): boolean {
  return useStore(overlayState, (s) => s.open)
}

const COPY_ATTR = 'data-callout-copied'

/** Copies every stylesheet of the app into the PiP document so the app's tokens, fonts and overlay styles work there. */
function copyStyles(target: Document) {
  target.head.querySelectorAll(`[${COPY_ATTR}]`).forEach((n) => n.remove())
  for (const sheet of Array.from(document.styleSheets)) {
    const owner = sheet.ownerNode
    let node: HTMLElement | null = null
    if (owner instanceof HTMLLinkElement && sheet.href) {
      const link = target.createElement('link')
      link.rel = 'stylesheet'
      link.href = sheet.href // absolute, so it resolves the same way in the other document
      node = link
    } else {
      let css = ''
      try {
        css = Array.from(sheet.cssRules, (r) => r.cssText).join('\n')
      } catch {
        css = owner?.textContent ?? ''
      }
      if (css) {
        const style = target.createElement('style')
        style.textContent = css
        node = style
      }
    }
    if (node) {
      node.setAttribute(COPY_ATTR, '')
      target.head.append(node)
    }
  }
}

interface Live {
  win: Window
  root: Root
  teardown: () => void
}

let live: Live | null = null

async function mount(win: Window): Promise<Live> {
  const { Hud } = await import('./Hud')
  const doc = win.document
  doc.title = 'Callout overlay'
  doc.documentElement.className = 'dark'
  doc.documentElement.style.cssText = 'height:100%;background:var(--bg)'
  doc.body.style.cssText = 'margin:0;height:100%;overflow:hidden;background:var(--bg)'
  copyStyles(doc)

  const container = doc.createElement('div')
  container.id = 'callout-overlay'
  container.style.height = '100%'
  doc.body.append(container)
  const root = createRoot(container)
  root.render(<Hud win={win} />)

  // In dev, Vite swaps <style> contents on hot reload: re-copy so the overlay keeps up.
  let observer: MutationObserver | null = null
  let timer = 0
  if (import.meta.env.DEV) {
    observer = new MutationObserver(() => {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => copyStyles(doc), 120)
    })
    observer.observe(document.head, { childList: true, subtree: true, characterData: true })
  }

  const closeWithOpener = () => win.close()
  const offLobby = sessionStore.subscribe(() => {
    if (sessionStore.get().phase === 'lobby') win.close() // left the space: nothing left to show
  })
  let done = false
  const teardown = () => {
    if (done) return
    done = true
    window.clearTimeout(timer)
    observer?.disconnect()
    offLobby()
    window.removeEventListener('pagehide', closeWithOpener)
    win.removeEventListener('pagehide', teardown)
    try {
      root.unmount()
    } catch {
      // The window may already be gone.
    }
    if (live?.win === win) live = null
    overlayState.set({ open: false })
  }

  win.addEventListener('pagehide', teardown)
  window.addEventListener('pagehide', closeWithOpener)
  return { win, root, teardown }
}

/**
 * Opens the overlay. Must run inside a user gesture (a click or key press), so the first await is the
 * requestWindow call itself.
 */
export async function openOverlay(size: { width: number; height: number } = DEFAULT_OVERLAY_SIZE): Promise<boolean> {
  const api = pipApi()
  if (!api || live) return live !== null
  try {
    const win = await api.requestWindow({
      width: size.width,
      height: size.height,
      disallowReturnToOpener: false,
      preferInitialWindowPlacement: false,
    })
    if (live) {
      win.close()
      return true
    }
    live = await mount(win)
    overlayState.set({ open: true })
    return true
  } catch (err) {
    console.warn('[overlay] could not open', err)
    pushNotice('error', 'Could not open the overlay. Click the button again.')
    return false
  }
}

export function closeOverlay() {
  const current = live
  if (!current) return
  current.win.close()
  current.teardown()
}

export function toggleOverlay(): Promise<boolean> | void {
  if (live) return void closeOverlay()
  return openOverlay()
}
