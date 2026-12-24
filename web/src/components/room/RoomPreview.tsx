import { t } from '@/lib/i18n'
import '@/ui/screens/home.css'
import type { RoomLook } from '@/lib/room/identity'
import { RoomHeader } from '@/components/room/RoomCard'

/** The header card at tray width: what the room will look like. Decoration only. */
export function HeaderPreview({ space, placeholder, look }: { space: string; placeholder?: boolean; look?: RoomLook }) {
  return (
    <div className="hm-preview" data-placeholder={placeholder || undefined}>
      <RoomHeader space={space} look={look} preview here={t("{n} here", { n: 1 })} onInvite={() => undefined} channels={[{ id: 'lobby', name: 'Lobby', count: 0, active: true }]} />
    </div>
  )
}
