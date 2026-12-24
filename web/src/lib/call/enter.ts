import type { RoomLook } from '@/lib/room/identity'
import { startJoin } from './join'
import { resumeRecording } from '@/lib/clips/clip-actions'
import { addRecent } from '@/lib/room/recent'
import { navigate } from '@/lib/app/router'
import { settingsStore, updateSettings } from '@/lib/app/settings'

/**
 * One click into a room. Runs inside the click, so the call code can create its AudioContext right here.
 * Returns false when there is no nickname yet: the caller asks for one.
 */
export function enterSpace(space: string, as?: string, look?: RoomLook): boolean {
  const name = (as ?? settingsStore.get().nickname).trim()
  if (!name) return false
  updateSettings({ nickname: name })
  addRecent(space, name, look)
  startJoin(space, name)
  resumeRecording()
  navigate(`/r/${space}`)
  return true
}
