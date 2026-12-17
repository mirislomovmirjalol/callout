// Plans tab: the squad's playbook on the map the game is on (follows the game, a manual pick holds until the map changes).
import { PlanView } from '@/components/tactics/PlanView'
import { deck } from './client'
import { gameOf } from './game-core'
import { useStore } from '@/lib/store'

export function PlanPanel() {
  const st = useStore(deck, (s) => s.state)
  const map = gameOf(st)?.me.map ?? ''
  const seen = new Set<string>()
  const people = (st?.channels ?? []).flatMap((c) => c.people).filter((p) => !seen.has(p.id) && seen.add(p.id)).map((p) => ({ id: p.id, name: p.name }))
  return <PlanView gameMap={map} selfId={st?.selfId ?? null} people={people} />
}
