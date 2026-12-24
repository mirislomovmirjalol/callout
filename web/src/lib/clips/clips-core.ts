// Which saved clips to keep (no browser APIs), shared by the app and the tests.

export const MAX_CLIPS = 30
export const MAX_BYTES = 400 * 1024 * 1024

/**
 * Ids to delete. `list` is newest first: keep the newest ones within the count and the byte budget (always at least one).
 * Oldest unsaved clips go first; saved ones only go when nothing unsaved is left.
 */
export function pruneIds(list: ReadonlyArray<{ id: string; size: number; saved?: boolean }>, maxCount = MAX_CLIPS, maxBytes = MAX_BYTES): string[] {
  const keep = list.slice()
  const drop: string[] = []
  let total = keep.reduce((n, c) => n + c.size, 0)
  while (keep.length > maxCount || (keep.length > 1 && total > maxBytes)) {
    let i = keep.length - 1
    while (i > 0 && keep[i].saved) i--
    if (keep[i].saved) i = keep.length - 1
    const [c] = keep.splice(i, 1)
    total -= c.size
    drop.push(c.id)
  }
  const gone = new Set(drop)
  return list.filter((c) => gone.has(c.id)).map((c) => c.id)
}
