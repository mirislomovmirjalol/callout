// Teammate colours: the design's palette without red (red means muted) and graphite.
export const PALETTE = ['#1E9BFF', '#14B86A', '#FF8A1F', '#8B4DFF', '#10B5C4', '#F03FA8', '#E9A90C']
export const colorOf = (i: number) => PALETTE[((i % PALETTE.length) + PALETTE.length) % PALETTE.length]

/** The room card's colour comes from the space name, the same one every time. */
export function spaceColor(space: string): string {
  let h = 0
  for (const ch of space) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return PALETTE[h % PALETTE.length]
}

export function prettySpace(space: string): string {
  const s = space.replace(/-/g, ' ').trim()
  return s ? s[0].toUpperCase() + s.slice(1) : 'Room'
}

/** A light tick where the platform has one (Android). iOS Safari has no vibration API; the press scale carries it. */
export function tick(ms = 8) {
  try {
    navigator.vibrate?.(ms)
  } catch {
    // not available
  }
}

export function ago(at: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - at) / 1000))
  if (s < 10) return 'now'
  if (s < 60) return `${s} s ago`
  const m = Math.round(s / 60)
  if (m < 60) return `${m} min ago`
  return `${Math.round(m / 60)} h ago`
}
