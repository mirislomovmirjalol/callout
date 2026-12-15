// A ready-made home for PairPanel: a centred tray over a scrim, opened from anywhere with openPairTray().
// It mounts its own React root, so it works from any page of the app. Esc, the scrim and the X close it.
import { useEffect, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import { PairPanel } from './PairPanel'

function Tray({ onClose }: { onClose: () => void }) {
  const scrim = useRef<HTMLDivElement>(null)
  const tray = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null
    requestAnimationFrame(() => {
      scrim.current?.classList.add('in')
      tray.current?.focus()
    })
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('keydown', key)
      before?.focus?.()
    }
  }, [onClose])
  return (
    <div ref={scrim} className="dk-scrim" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={tray} className="dk-tray" role="dialog" aria-modal="true" aria-label="Phone deck" tabIndex={-1}>
        <PairPanel onClose={onClose} />
      </div>
    </div>
  )
}

let host: { el: HTMLDivElement; close: () => void } | null = null

export function openPairTray(): void {
  if (host) return
  const el = document.createElement('div')
  document.body.appendChild(el)
  const root = createRoot(el)
  const close = () => {
    root.unmount()
    el.remove()
    host = null
  }
  host = { el, close }
  root.render(<Tray onClose={close} />)
}
