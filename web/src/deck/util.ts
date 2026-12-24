// Teammate colours: the design's palette without red (red means muted) and graphite.
const PALETTE = ['#1E9BFF', '#14B86A', '#FF8A1F', '#8B4DFF', '#10B5C4', '#F03FA8', '#E9A90C']
export const colorOf = (i: number) => PALETTE[((i % PALETTE.length) + PALETTE.length) % PALETTE.length]

export function prettySpace(space: string): string {
  const s = space.replace(/-/g, ' ').trim()
  return s ? s[0].toUpperCase() + s.slice(1) : 'Room'
}

/** A light tap on press (Android vibrates, iOS 18+ plays its switch haptic). Settings have a switch for it. */
export { tap as tick } from '@/lib/app/haptics'
