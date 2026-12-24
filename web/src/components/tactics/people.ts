// The people in this PC's room, for "who plays what" in a shown plan. PC only (the deck reads its own state).
import { useMemo } from 'react'
import type { Who } from '@/lib/game/playbook-core'
import { sessionStore } from '@/lib/call/session-state'
import { isSoloSpace } from '@/lib/phone/solo-core'
import { useStore } from '@/lib/app/store'

export function useRoomPeople(): Who[] {
  const channels = useStore(sessionStore, (s) => s.channels)
  return useMemo(() => {
    const seen = new Set<string>()
    return channels.flatMap((c) => c.members).filter((p) => !seen.has(p.id) && seen.add(p.id)).map((p) => ({ id: p.id, n: p.name }))
  }, [channels])
}

/** In a call (not solo): plans can be shown to the team. */
export function useInRoom(): boolean {
  return useStore(sessionStore, (s) => s.phase === 'room' && !isSoloSpace(s.space))
}
