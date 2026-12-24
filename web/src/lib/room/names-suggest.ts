// Easy words for room names, loaded only where a name is picked (the invite), never on Home. Short plain Latin words
// that Uzbek and Russian speakers type easily. No digits, no apostrophes, nothing hard to spell.
import { isValidName, stemOfRoom } from './names-core.ts'

const MAPS = ['dust', 'mirage', 'inferno', 'nuke', 'vertigo', 'ancient', 'anubis', 'overpass', 'train', 'office', 'italy', 'cache', 'agency']
const CS = [
  'smoke', 'flash', 'molly', 'rush', 'clutch', 'ace', 'eco', 'force', 'push', 'rotate', 'peek', 'boost', 'bomb', 'site', 'awp', 'scout', 'frag', 'knife', 'defuse', 'plant', 'stack', 'lurk', 'entry', 'bait',
]
const ANIMALS = ['wolf', 'fox', 'bear', 'tiger', 'lion', 'eagle', 'hawk', 'falcon', 'shark', 'cobra', 'panda', 'camel', 'horse', 'bull', 'lynx', 'raven', 'viper', 'otter', 'goat', 'dragon']

export const WORDS = { maps: MAPS, cs: CS, animals: ANIMALS } as const

type Random = (n: number) => number
const rnd: Random = (n) => Math.floor(Math.random() * n)

function pick<T>(list: readonly T[], random: Random): T {
  return list[random(list.length)]
}

/**
 * Names to try for a room, best first, at most `count` (the server takes the first free one): the room's own name
 * ("squad-of-tash-7kxm" is "squad-of-tash"); then the name with a CS2 word; then two easy words ("flash-wolf", "mirage-fox").
 */
export function suggestNames(room: string, count = 8, random: Random = rnd): string[] {
  const stem = stemOfRoom(room)
  const out: string[] = []
  const add = (name: string) => {
    if (isValidName(name) && !out.includes(name)) out.push(name)
  }
  add(stem)
  const short = stem.length > 18 ? stem.split('-')[0] : stem
  for (let i = 0; i < 40 && out.length < Math.min(count, 4); i++) add(short ? `${short}-${pick(CS, random)}` : '')
  for (let i = 0; i < 80 && out.length < count; i++) {
    const a = pick([CS, MAPS, ANIMALS], random)
    const b = pick(a === ANIMALS ? [CS, MAPS] : [ANIMALS], random)
    add(`${pick(a, random)}-${pick(b, random)}`)
  }
  return out
}
