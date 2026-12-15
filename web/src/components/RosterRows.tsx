import { useRef } from 'react'
import { RemoteDetails, SelfDetails } from '@/components/RosterDetails'
import { RosterRow } from '@/components/RosterRow'
import { levelStore, sessionStore } from '@/lib/session'
import { useSetting } from '@/lib/settings'
import type { LinkType } from '@/lib/stats'
import { sameFields, useSelect, useStoreMotionValue } from '@/lib/ui-store'

/** Mic level in dBFS mapped onto the 0..1 range the waveform expects. */
const fromDb = (db: number) => Math.min(1, Math.max(0, (db + 60) / 45))

export function SelfRow() {
  const view = useSelect(
    sessionStore,
    (s) => ({
      name: s.name,
      color: s.channels.flatMap((c) => c.members).find((m) => m.id === s.selfId)?.color ?? 0,
      muted: s.muted,
      deafened: s.deafened,
      away: s.away,
      speaking: s.localSpeaking,
      transmitting: s.transmitting,
    }),
    sameFields,
  )
  const mode = useSetting('transmitMode')
  const level = useStoreMotionValue(levelStore, (s) => fromDb(s.level))
  return (
    <RosterRow {...view} you ptt={mode === 'ptt'} level={level}>
      <SelfDetails />
    </RosterRow>
  )
}

interface PeerShape {
  name: string
  color: number
  muted: boolean
  deafened: boolean
  away: boolean
  ptt: boolean
  speaking: boolean
  delayMs: number | null
  route: LinkType | null
}

export function PeerRow({ id }: { id: string }) {
  const found = useSelect(
    sessionStore,
    (s): PeerShape | null => {
      const p = s.peers.find((x) => x.id === id)
      if (!p) return null
      return {
        name: p.name,
        color: p.color,
        muted: p.muted,
        deafened: p.deafened,
        away: p.away,
        ptt: p.ptt,
        speaking: p.speaking,
        delayMs: p.delayMs === null ? null : Math.round(p.delayMs),
        route: p.connectionState === 'connected' ? p.type : null,
      }
    },
    (a, b) => (a === null || b === null ? a === b : sameFields(a, b)),
  )
  // While the row plays its exit animation the peer is already gone from the store: keep showing the last state.
  const last = useRef(found)
  if (found) last.current = found
  const view = found ?? last.current
  const level = useStoreMotionValue(sessionStore, (s) => s.peers.find((p) => p.id === id)?.level ?? 0)
  const localMuted = useSetting('localMutes')[view?.name ?? ''] === true
  const soundMuted = useSetting('soundMutes')[view?.name ?? ''] === true
  const priority = useSetting('priority')[view?.name ?? ''] === true
  if (!view) return null
  return (
    <RosterRow {...view} level={level} localMuted={localMuted} priority={priority}>
      <RemoteDetails id={id} name={view.name} localMuted={localMuted} soundMuted={soundMuted} priority={priority} />
    </RosterRow>
  )
}
