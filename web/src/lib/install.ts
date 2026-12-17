import { useSyncExternalStore } from 'react'

/** Install to the Home Screen: iPhone Safari only (other browsers there cannot do it), and not once it is already installed. */
const KEY = 'callout.install.dismissed.v1'

export function isIphoneSafari(ua = navigator.userAgent): boolean {
  return /iPhone|iPod/.test(ua) && /Safari/.test(ua) && !/CriOS|FxiOS|EdgiOS|OPiOS|GSA\//.test(ua)
}

export function isStandalone(): boolean {
  return (navigator as Navigator & { standalone?: boolean }).standalone === true || matchMedia('(display-mode: standalone)').matches
}

let dismissed = (() => {
  try {
    return localStorage.getItem(KEY) === '1'
  } catch {
    return false
  }
})()
const listeners = new Set<() => void>()

export function dismissInstall() {
  dismissed = true
  try {
    localStorage.setItem(KEY, '1')
  } catch {
    // storage may be unavailable; the row then stays gone for this visit only
  }
  listeners.forEach((l) => l())
}

/** True when Home should offer "Put Callout on your Home Screen". */
export function useInstallRow(): boolean {
  const gone = useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => dismissed,
  )
  return !gone && isIphoneSafari() && !isStandalone()
}
