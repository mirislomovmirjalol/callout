// The microphone permission, read without opening the mic: the Lobby shows the way to unblock it before the Join tap
// rather than after a failed join. Browsers that cannot tell (an old Safari rejects the name) leave it 'unknown'.
import { useEffect, useState } from 'react'
import { t } from '@/lib/i18n'

export type MicPermission = PermissionState | 'unknown'

export function useMicPermission(): MicPermission {
  const [state, setState] = useState<MicPermission>('unknown')
  useEffect(() => {
    let status: PermissionStatus | null = null
    let gone = false
    const read = () => {
      if (!gone && status) setState(status.state)
    }
    try {
      navigator.permissions
        ?.query({ name: 'microphone' as PermissionName })
        .then((s) => {
          status = s
          read()
          // Fixed in the browser's settings while this page is open: the note goes away by itself.
          s.addEventListener('change', read)
        })
        .catch(() => undefined)
    } catch {
      // no Permissions API
    }
    return () => {
      gone = true
      status?.removeEventListener('change', read)
    }
  }, [])
  return state
}

/** Where this device lets you allow the microphone again, in one line. */
export function micFixSteps(): string {
  const ua = navigator.userAgent
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)
  if (ios) {
    const homeScreen = (navigator as Navigator & { standalone?: boolean }).standalone === true || matchMedia('(display-mode: standalone)').matches
    return homeScreen ? t('Open Settings, then Safari, and set Microphone to Allow.') : t('Tap aA in the address bar, then Website Settings, and set Microphone to Allow.')
  }
  if (/Android/.test(ua)) return t('Tap the icon left of the address, then Permissions, and allow the Microphone.')
  return t('Click the lock icon in the address bar and set Microphone to Allow.')
}
