// Plan tab: the plan on everyone's screen ("Your job" first), then my PC's plans for the map the game is on (follows the
// game; a manual pick holds until the map changes). Plans are made on the PC; here they are looked at and shown.
import { PlanView } from '@/components/tactics/PlanView'
import { useStore } from '@/lib/app/store'
import { deck } from './client'
import { gameOf } from './game-core'
import { useDeckPeople } from './PlanStrip'

export function PlanPanel() {
  const st = useStore(deck, (s) => s.state)
  const open = useStore(deck, (s) => s.link === 'open')
  const map = gameOf(st)?.me.map ?? ''
  const people = useDeckPeople()
  return <PlanView gameMap={map} selfId={st?.selfId ?? null} people={people} canShow={open && !st?.solo} canEdit={false} />
}
