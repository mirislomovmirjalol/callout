/** Who is in a room right now: the parts of `GET /api/peek` that need no browser. */
export interface PeekPerson {
  name: string
  /** An index into the teammate palette. */
  color: number
}
export interface Peek {
  n: number
  people: PeekPerson[]
  locked: boolean
}

/** 404, or a 200 that is really the single-page app (the Go server): there is no such API here. */
export function peekGone(status: number, contentType: string): boolean {
  return status === 404 || !contentType.toLowerCase().includes('json')
}

function asPeek(v: unknown, toIndex: (color: string) => number): Peek | null {
  if (typeof v !== 'object' || v === null) return null
  const o = v as { n?: unknown; people?: unknown; locked?: unknown }
  if (typeof o.n !== 'number' || !Number.isFinite(o.n)) return null
  const people: PeekPerson[] = []
  if (Array.isArray(o.people)) {
    for (const p of o.people.slice(0, 8)) {
      if (typeof p !== 'object' || p === null) continue
      const q = p as { name?: unknown; color?: unknown }
      if (typeof q.name !== 'string') continue
      people.push({ name: q.name, color: typeof q.color === 'number' ? q.color : typeof q.color === 'string' ? toIndex(q.color) : 0 })
    }
  }
  return { n: Math.max(0, Math.floor(o.n)), people, locked: o.locked === true }
}

/** The body of a peek answer, or null when it is not one. */
export function parsePeek(body: unknown, rooms: string[], toIndex: (color: string) => number = () => 0): Record<string, Peek> | null {
  const list = (body as { rooms?: unknown } | null)?.rooms
  if (typeof list !== 'object' || list === null) return null
  const out: Record<string, Peek> = {}
  for (const room of rooms) {
    const p = asPeek((list as Record<string, unknown>)[room], toIndex)
    if (p) out[room] = p
  }
  return out
}

/** "Gʻayrat and Malika are in", "4 people are in", "Nobody is in yet". Without an answer: the fallback. */
export function peekLine(p: Peek | undefined, fallback: string): string {
  if (!p) return fallback
  if (p.n <= 0) return 'Nobody is in yet'
  if (p.n === 1) return p.people.length === 1 ? `${p.people[0].name} is in` : '1 person is in'
  if (p.n === 2 && p.people.length === 2) return `${p.people[0].name} and ${p.people[1].name} are in`
  return `${p.n} people are in`
}
