import { useMemo } from 'react'
import { PersonCircle } from '@/components/PersonCircle'
import { fromDb, type Level } from '@/lib/level'
import { noticeWho } from '@/lib/notices'
import { levelStore, sessionStore } from '@/lib/session-state'
import { useHudModel, useRecentNotices, type HudPerson } from './model'

// The overlay is a separate document with the app's stylesheet. Only people talking right now are listed, as a
// small circle with its ring and their name on a dark pill. Notices sit under them in the same pill. Quiet: nothing.

function useLevelOf(id: string): Level {
  return useMemo(
    () => ({
      get: () => {
        const s = sessionStore.get()
        if (id === (s.selfId ?? 'me')) return fromDb(levelStore.get().level)
        return s.peers.find((p) => p.id === id)?.level ?? 0
      },
      on: (_event: 'change', listener: () => void) => {
        const offs = [levelStore.subscribe(listener), sessionStore.subscribe(listener)]
        return () => offs.forEach((off) => off())
      },
    }),
    [id],
  )
}

function Row({ p }: { p: HudPerson }) {
  const level = useLevelOf(p.id)
  return (
    <li className={`ov-pill${p.speaking ? '' : ' quiet'}`}>
      <PersonCircle name={p.name} color={p.color} size={28} live={p.speaking} level={level} className="thin" dim={p.silenced && !p.speaking} />
      <span>{p.name}</span>
    </li>
  )
}

export function Hud({ win }: { win: Window }) {
  const model = useHudModel()
  const notices = useRecentNotices(win)
  const rows = model.showAll ? model.people : model.people.filter((p) => p.speaking)
  const state = model.deafened ? 'Deafened' : model.muted ? 'Muted' : null
  return (
    <div className="ov" role="status" aria-live="polite">
      <ul className="ov-list" aria-label="Talking now">
        {rows.map((p) => (
          <Row key={p.id} p={p} />
        ))}
        {state && (
          <li className="ov-pill note">
            <span className="alert" aria-hidden="true" />
            <span>{state}</span>
          </li>
        )}
        {notices.map((n) => {
          const who = noticeWho(n)
          return (
            <li key={n.id} className="ov-pill note">
              {who && n.color !== undefined && <PersonCircle name={who} color={n.color} size={20} className="thin" />}
              <span>{n.text}</span>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
