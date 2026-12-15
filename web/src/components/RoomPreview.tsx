import type { RoomLook } from '@/lib/identity'
import { RoomHeader } from '@/components/RoomCard'

/** The header card at tray width: what the room will look like. Decoration only. */
export function HeaderPreview({ space, placeholder, look }: { space: string; placeholder?: boolean; look?: RoomLook }) {
  return (
    <div style={{ opacity: placeholder ? 0.45 : 1, transition: 'opacity 200ms' }}>
      <RoomHeader space={space} look={look} preview onInvite={() => undefined} channels={[{ id: 'lobby', name: 'Lobby', count: 0, active: true }]} />
    </div>
  )
}
