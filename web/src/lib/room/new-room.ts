// A new room in one tap: named after you, a colour your other rooms do not have. The "New room" tray is for choosing.
import { enterSpace } from '@/lib/call/enter'
import { roomLook } from './identity'
import { freeRoomColor } from './recent'
import { settingsStore } from '@/lib/app/settings'
import { newRoomId } from './slug'

/** Call from the tap itself (the call needs it). False without a nickname. */
export function newRoomNow(): boolean {
  const name = settingsStore.get().nickname.trim()
  if (!name) return false
  const space = newRoomId(`${name}'s room`)
  const look = roomLook(space)
  return enterSpace(space, undefined, { glyph: look.glyph, color: freeRoomColor(look.color) })
}
