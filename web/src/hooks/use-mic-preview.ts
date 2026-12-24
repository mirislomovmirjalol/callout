import { useCallback, useEffect, useState } from 'react'
import { MicPreview } from '@/lib/audio/preview'

export type PreviewStatus = 'asking' | 'ready' | 'denied' | 'missing' | 'failed'

/** Opens the selected mic for the lobby level meter and reports its level in dBFS. */
export function useMicPreview(deviceId: string, enabled: boolean, onReady: () => void) {
  const [level, setLevel] = useState(-120)
  const [status, setStatus] = useState<PreviewStatus>('asking')
  const [attempt, setAttempt] = useState(0)
  const retry = useCallback(() => setAttempt((n) => n + 1), [])

  useEffect(() => {
    if (!enabled) return
    let cancelled = false
    let preview: MicPreview | null = null
    setStatus('asking')
    MicPreview.open(deviceId, (db) => {
      if (!cancelled) setLevel(db)
    })
      .then((opened) => {
        if (cancelled) return opened.stop()
        preview = opened
        setStatus('ready')
        onReady()
      })
      .catch((err: unknown) => {
        if (cancelled) return
        const name = err instanceof DOMException ? err.name : ''
        setStatus(
          name === 'NotAllowedError' || name === 'SecurityError'
            ? 'denied'
            : name === 'NotFoundError'
              ? 'missing'
              : 'failed',
        )
      })
    return () => {
      cancelled = true
      preview?.stop()
      setLevel(-120)
    }
    // onReady is intentionally excluded: it only refreshes device labels.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deviceId, enabled, attempt])

  return { level, status, retry }
}
