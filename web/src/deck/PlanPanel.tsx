// Plan tab: the shared tactics board on the map the game is on.
import { Board } from '@/components/tactics/Board'
import { deck } from './client'
import { gameOf } from './game-core'
import { useStore } from '@/lib/store'

export function PlanPanel() {
  const map = useStore(deck, (s) => gameOf(s.state)?.me.map ?? '')
  return <Board gameMap={map} />
}
