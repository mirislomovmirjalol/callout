import { deck, type TimelineItem } from './client'
import { useStore } from '@/lib/app/store'

/** The PC's notices plus the mutes this page noticed, newest first. */
export function useAlerts(): TimelineItem[] {
  const state = useStore(deck, (s) => s.state)
  const derived = useStore(deck, (s) => s.derived)
  const fromPc: TimelineItem[] = (state?.notices ?? [])
    // The PC's chat notices repeat what the Chat tab shows; keep them, they are what an alert is.
    .filter((n) => n.kind !== 'info' || n.text)
    .map((n) => ({ id: `n${n.id}`, kind: n.kind, text: n.text, color: n.color, at: n.at }))
  return [...fromPc, ...derived].sort((a, b) => b.at - a.at).slice(0, 40)
}
