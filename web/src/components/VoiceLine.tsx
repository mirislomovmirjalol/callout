import { useEffect, useRef } from 'react'
import { fromDb } from '@/lib/level'
import { clamp } from '@/lib/spring'
import { startVoiceLine } from '@/lib/voice-line'
import { levelStore, sessionStore } from '@/lib/session-state'

/** Everybody's loudness right now, 0..1. */
function loudness(): number {
  const s = sessionStore.get()
  let sum = 0
  for (const p of s.peers) if (p.speaking) sum += p.level
  if (s.transmitting && !s.muted && !s.deafened) sum += fromDb(levelStore.get().level)
  return clamp(sum * 1.1, 0, 1)
}

export function VoiceLine() {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => (ref.current ? startVoiceLine(ref.current, loudness) : undefined), [])
  return <canvas ref={ref} className="vline" aria-hidden="true" />
}
