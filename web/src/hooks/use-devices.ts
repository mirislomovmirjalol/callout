import { useCallback, useEffect, useState } from 'react'

export interface DeviceLists {
  inputs: MediaDeviceInfo[]
  outputs: MediaDeviceInfo[]
}

/** Lists audio devices; call `refresh` after microphone permission is granted so labels appear. */
export function useDevices(): DeviceLists & { refresh: () => void } {
  const [lists, setLists] = useState<DeviceLists>({ inputs: [], outputs: [] })

  const refresh = useCallback(() => {
    navigator.mediaDevices
      .enumerateDevices()
      .then((devices) => {
        const unique = (kind: MediaDeviceKind) => {
          const seen = new Set<string>()
          return devices.filter((d) => {
            if (d.kind !== kind || seen.has(d.deviceId)) return false
            seen.add(d.deviceId)
            return true
          })
        }
        setLists({ inputs: unique('audioinput'), outputs: unique('audiooutput') })
      })
      .catch(() => undefined)
  }, [])

  useEffect(() => {
    refresh()
    navigator.mediaDevices.addEventListener('devicechange', refresh)
    return () => navigator.mediaDevices.removeEventListener('devicechange', refresh)
  }, [refresh])

  return { ...lists, refresh }
}
