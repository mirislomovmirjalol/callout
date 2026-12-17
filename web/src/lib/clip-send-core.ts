// Which clips go to a phone, and when a piece may leave (no browser APIs), shared by the app and the tests.

export const KEEP_OTHERS = 3
/** Hold the next piece while this much is still waiting in the socket, so voice messages behind it are never late. */
export const MAX_BUFFERED = 64 * 1024
/** Pieces sent per tick. */
export const PIECES_PER_TICK = 4

export const canSendPiece = (buffered: number) => buffered <= MAX_BUFFERED

/** Keep the newest death clip and the last `others` others. `items` is newest first; the order stays. */
export function keepClips<T extends { kind: string }>(items: readonly T[], others = KEEP_OTHERS): T[] {
  const death = items.find((c) => c.kind === 'death')
  const rest = items.filter((c) => c !== death).slice(0, others)
  const keep = new Set<T>([...(death ? [death] : []), ...rest])
  return items.filter((c) => keep.has(c))
}

/** What a phone that just joined needs: the clips worth keeping that it does not have yet, oldest first. */
export function backlog<T extends { id: string; kind: string }>(items: readonly T[], has: ReadonlySet<string>): T[] {
  return keepClips(items)
    .filter((c) => !has.has(c.id))
    .reverse()
}
