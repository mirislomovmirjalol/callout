import { useEffect } from 'react'
import { startPttBridge, stopPttBridge } from '@/lib/audio/ptt'
import { settingsStore, useSetting } from '@/lib/app/settings'

// Several screens may want the helper connection at once; stop it only when nobody does.
let users = 0

/**
 * Keeps the push-to-talk helper bridge running while `wanted` is true, even outside push-to-talk mode
 * (the settings page shows the helper's status). In push-to-talk mode the session owns the bridge,
 * so it is left running.
 */
export function usePttBridge(wanted: boolean) {
  const port = useSetting('pttHelperPort')
  useEffect(() => {
    if (!wanted) return
    users += 1
    startPttBridge(port)
    return () => {
      users -= 1
      if (users === 0 && settingsStore.get().transmitMode !== 'ptt') stopPttBridge()
    }
  }, [wanted, port])
}
