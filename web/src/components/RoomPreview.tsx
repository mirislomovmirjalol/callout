import { RoomHeader } from '@/components/RoomCard'

/** The header card at tray width: what the room will look like. Decoration only. */
export function HeaderPreview({ space, placeholder }: { space: string; placeholder?: boolean }) {
  return (
    <div style={{ opacity: placeholder ? 0.45 : 1, transition: 'opacity 200ms' }}>
      <RoomHeader space={space} preview onInvite={() => undefined} channels={[{ id: 'lobby', name: 'Lobby', count: 0, active: true }]} />
    </div>
  )
}
