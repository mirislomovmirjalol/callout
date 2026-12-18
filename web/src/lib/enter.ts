import type { RoomLook } from './identity'
import { startJoin } from './join'
import { resumeRecording } from './clip-actions'
import { addRecent } from './recent'
import { navigate } from './router'
import { settingsStore, updateSettings } from './settings'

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
