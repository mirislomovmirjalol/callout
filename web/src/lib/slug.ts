// Room ids for a new room. Only the New room step needs them, so they are not part of identity.ts (which every page loads).

const CYRILLIC: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'yo', ж: 'j', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'x', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sh', ъ: '', ы: 'i', ь: '', э: 'e', ю: 'yu', я: 'ya', ў: 'o', қ: 'q', ғ: 'g', ҳ: 'h',
}

/** A name as a slug: lower case, Cyrillic as Uzbek Latin, no apostrophes, words joined by hyphens, at most 30 characters. */
export function slugify(text: string): string {
  const latin = [...text.toLowerCase().normalize('NFC')]
    .map((ch) => CYRILLIC[ch] ?? ch)
    .join('')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\u2018\u2019\u02bb\u02bc\u02b9`'\u00b4]/g, '')
  return latin
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 30)
    .replace(/-+$/, '')
}

const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789'
/** The id of a new room: the name as a slug and a random end, so nobody lands in a stranger's room by using the same name. */
export function roomEnd(random: (n: number) => number = (n) => Math.floor(Math.random() * n)): string {
  const pick = () => ALPHABET[random(ALPHABET.length)]
  let tail = ''
  while (tail.length < 3) tail += pick()
  if (/^[0-9]{3}$/.test(tail)) tail = tail.slice(0, 2) + 'k'
  return `${String(2 + random(8))}${tail}`
}

export function newRoomId(name: string, random?: (n: number) => number): string {
  return `${slugify(name) || 'room'}-${roomEnd(random)}`
}
