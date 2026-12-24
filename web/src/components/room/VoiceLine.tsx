import { useEffect, useRef, useState } from 'react'
import { fromDb } from '@/lib/call/level'
import { clamp } from '@/lib/app/spring'
import { startVoiceLine, type VoiceLineHandle } from '@/lib/audio/voice-line'
import { replayStore } from '@/lib/audio/replay'
import { useStore } from '@/lib/app/store'
import { levelStore, sessionStore } from '@/lib/call/session-state'

/** Everybody's loudness right now, 0..1. */
function loudness(): number {
  const s = sessionStore.get()
  let sum = 0
  for (const p of s.peers) if (p.speaking) sum += p.level
  if (s.transmitting && !s.muted && !s.deafened) sum += fromDb(levelStore.get().level)
  return clamp(sum * 1.1, 0, 1)
}

/** The card's line. While a replay plays, the line it is replaying is drawn again over the dimmed live one. */
export function VoiceLine() {
  const ref = useRef<HTMLCanvasElement>(null)
  const line = useRef<VoiceLineHandle | null>(null)
  const playing = useStore(replayStore, (s) => s.playing)
  const [echo, setEcho] = useState({ d: '', w: 0, h: 0, at: 0, ms: 0 })

  useEffect(() => {
    if (!ref.current) return
    line.current = startVoiceLine(ref.current, loudness)
    return () => line.current?.stop()
  }, [])

  useEffect(() => {
    const { startedAt: at, duration: ms } = replayStore.get()
    if (playing && line.current) setEcho({ ...line.current.trace(), at, ms })
  }, [playing])

  return (
    <>
      <canvas ref={ref} className="vline" data-echo={playing || undefined} aria-hidden="true" />
      <svg className="vline vline-echo" data-on={playing || undefined} viewBox={`0 0 ${echo.w || 1} ${echo.h || 1}`} aria-hidden="true">
        {/* A new element for each replay, so the drawing starts from the left again. */}
        {echo.d && <path key={echo.at} d={echo.d} style={{ animationDuration: `${echo.ms}ms` }} />}
      </svg>
    </>
  )
}
