// Replay's plain data and the key rule (no browser APIs), shared by the app and the tests.

/** How much talking a replay plays, and how little is not worth playing. */
export const REPLAY_MS = 8000
export const MIN_TALK_MS = 1000

interface KeyLike {
  key: string
  ctrlKey: boolean
  metaKey: boolean
  altKey: boolean
  repeat: boolean
  target: unknown
}

/** Is this the R key meant as "replay": no modifier, no key repeat, and not typed into a field? */
export function isReplayKey(event: KeyLike): boolean {
  if (event.key !== 'r' && event.key !== 'R') return false
  if (event.ctrlKey || event.metaKey || event.altKey || event.repeat) return false
  const target = event.target as { isContentEditable?: boolean; tagName?: string } | null
  if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName ?? ''))) return false
  return true
}
