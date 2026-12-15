import { useEffect, useRef } from 'react'

function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return (
    target.isContentEditable ||
    ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) ||
    target.getAttribute('role') === 'combobox'
  )
}

const dialogOpen = () => document.querySelector('[data-slot="dialog-content"], .tray.show') !== null

/**
 * Single-key shortcuts. Ignored while typing, with a modifier held, and while a dialog is open
 * (except for keys listed in `whileDialog`, such as `?`). The latest bindings are always used
 * without re-subscribing.
 */
export function useHotkeys(bindings: Record<string, () => void>, whileDialog: string[] = []) {
  const latest = useRef(bindings)
  latest.current = bindings
  const always = useRef(whileDialog)
  always.current = whileDialog

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.repeat || event.ctrlKey || event.metaKey || event.altKey || isTyping(event.target)) return
      const key = event.key.toLowerCase()
      const action = latest.current[key]
      if (!action) return
      if (dialogOpen() && !always.current.includes(key)) return
      event.preventDefault()
      action()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])
}
