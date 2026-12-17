// Which saved clips to keep (no browser APIs), shared by the app and the tests.

export const MAX_CLIPS = 30
export const MAX_BYTES = 400 * 1024 * 1024

/** Ids to delete. `list` is newest first: keep the newest ones within the count and the byte budget (always at least one). */
export function pruneIds(list: ReadonlyArray<{ id: string; size: number }>, maxCount = MAX_CLIPS, maxBytes = MAX_BYTES): string[] {
  const drop: string[] = []
  let total = 0
  list.forEach((c, i) => {
    total += c.size
    if (i >= maxCount || (i > 0 && total > maxBytes)) drop.push(c.id)
  })
  return drop
}
