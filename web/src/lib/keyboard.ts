// The on-screen keyboard (iPhone Safari draws it over the page and only the visual viewport shrinks).
//   --kb   how much of the page's bottom edge the keyboard covers, in px (0 when there is none)
//   --vvh  the height you can actually see
// Trays lift by --kb with a compositor-only `translate`, so nothing is re-laid out and nothing jumps.
// On browsers that resize the layout viewport instead (Android Chrome, interactive-widget=resizes-content)
// innerHeight shrinks with the visual viewport, so --kb stays 0 and the page just fits.

/** Visible height, for code that sizes things to what is on screen. */
export const keyboardInset = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--kb')) || 0
export const visibleHeight = () => window.visualViewport?.height ?? window.innerHeight

/** A text field has the focus on a touch screen: <html data-typing>, so bars that would sit on the keyboard step aside. */
function trackTyping(root: HTMLElement) {
  const isField = (a: Element | null) =>
    a instanceof HTMLElement &&
    (a.isContentEditable || a instanceof HTMLTextAreaElement || (a instanceof HTMLInputElement && !/^(button|checkbox|radio|range|submit|reset|file|color|image)$/.test(a.type)))
  const sync = () => root.toggleAttribute('data-typing', root.dataset.input === 'touch' && isField(document.activeElement))
  document.addEventListener('focusin', sync)
  document.addEventListener('focusout', () => window.setTimeout(sync, 0))
}

export function installKeyboard(): void {
  const root = document.documentElement
  trackTyping(root)
  const vv = window.visualViewport
  if (!vv) return
  let raf = 0
  const apply = () => {
    raf = 0
    const kb = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop))
    // Under 80 px is browser chrome (the URL bar), not a keyboard.
    const lift = kb > 80 ? kb : 0
    root.style.setProperty('--kb', `${lift}px`)
    root.style.setProperty('--vvh', `${Math.round(vv.height)}px`)
  }
  const schedule = () => {
    if (!raf) raf = requestAnimationFrame(apply)
  }
  apply()
  vv.addEventListener('resize', schedule)
  vv.addEventListener('scroll', schedule)
  window.addEventListener('orientationchange', schedule)
}
