// Haptics. Android Chrome has navigator.vibrate. iOS Safari has none, but 18+ plays the system "switch" haptic when
// an <input type="checkbox" switch> is toggled, and clicking its <label> from script does that too. Both only work
// inside the user's own tap, so nothing here fires unless it is called synchronously from a pointer, touch or key
// event handler (a timer, a socket message or a promise never buzzes the phone).
import { settingsStore } from './settings'

const canVibrate = typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function'

/** True only while the browser is dispatching a user's pointer, touch or key event. */
let inGesture = false
if (typeof window !== 'undefined') {
  const open = (event: Event) => {
    // Only a real tap or key press: not element.click() from a script.
    if (!event.isTrusted) return
    inGesture = true
    // If a handler stops the event before it bubbles up, do not stay open for the next task.
    setTimeout(close, 0)
  }
  const close = () => {
    inGesture = false
  }
  // Moves count too, so sliding a finger across the tab bar can tick on Android (iOS only buzzes on a real tap).
  for (const type of ['pointerdown', 'pointerup', 'pointermove', 'click', 'touchstart', 'touchmove', 'touchend', 'keydown', 'keyup'] as const) {
    window.addEventListener(type, open, { capture: true, passive: true })
    window.addEventListener(type, close, { passive: true })
  }
}

let iosLabel: HTMLLabelElement | null = null
function iosClick() {
  if (!iosLabel) {
    const input = document.createElement('input')
    input.type = 'checkbox'
    input.setAttribute('switch', '')
    input.tabIndex = -1
    iosLabel = document.createElement('label')
    iosLabel.setAttribute('aria-hidden', 'true')
    iosLabel.style.display = 'none'
    iosLabel.append(input)
    document.body.append(iosLabel)
  }
  iosLabel.click()
}

/** iOS Safari and iPadOS: a touch device without vibrate. Other browsers would just toggle a hidden checkbox. */
const isIos = () => !canVibrate && typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches

function fire(pattern: number | number[]) {
  if (!settingsStore.get().haptics || !inGesture) return
  if (canVibrate) {
    try {
      navigator.vibrate(pattern)
    } catch {
      // not allowed right now
    }
  } else if (isIos()) iosClick()
}

/** A press: mute, deafen, open a tray, a tab. */
export const tap = () => fire(8)
/** Moving a choice: a segmented control, a channel, a toggle. */
export const select = () => fire(10)
/** Something went through: a message sent, a sound played. */
export const success = () => fire([10, 30, 12])
/** Something was refused or is about to be undone. */
export const warn = () => fire([15, 40, 15])
