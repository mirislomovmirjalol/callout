// Plans an older version kept in a room (per map, with drawings on the shared board) become plans of my own: one tap,
// "Add this room's plans to mine". The room keeps its copy, so everyone in it can do the same.
import { layerKey, simplify, type Mark, type Plan } from '@/lib/game/playbook-core'
import { playbook, savePlan } from '@/lib/game/playbook'
import { requestBoard, tac } from '@/lib/game/tactics'
import { ARROW } from '@/lib/game/tactics-core'

/** Room plans I do not have yet (also not ones I had and deleted). */
export function notMine(list: Plan[] | undefined): Plan[] {
  if (!list?.length) return []
  const have = new Set(playbook.get().items.map((x) => x.id))
  return list.filter((p) => !have.has(p.id))
}

/** Copies the plans with their drawings: the board strokes of every role and floor are asked for first. */
export async function importRoomPlans(map: string, list: Plan[]): Promise<number> {
  const keys = list.flatMap((p) => p.r.flatMap((r) => (['upper', 'lower'] as const).map((f) => layerKey(map, p.id, r.id, f))))
  keys.forEach(requestBoard)
  await new Promise((done) => window.setTimeout(done, 1200))
  const boards = tac.get().boards
  let n = 0
  for (const p of list) {
    const r = p.r.map((role) => {
      const d: Mark[] = []
      for (const f of ['upper', 'lower'] as const) {
        for (const s of boards[layerKey(map, p.id, role.id, f)] ?? []) {
          if (s.p.length < 2) continue
          const pts = s.k === ARROW || s.p.length <= 4 ? s.p.slice(0, 4) : simplify(s.p)
          d.push({ k: pts.length === 2 ? 1 : 0, p: pts, ...(f === 'lower' ? { f: 1 as const } : {}) })
        }
      }
      return { ...role, w: [], d: d.slice(-10) }
    })
    if (savePlan(map, { ...p, r })) n++
  }
  return n
}
