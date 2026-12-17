// What the Record and Clip buttons do, for the dock, the K key, the tray and the phone.
import { clipNow as cutAndSave, recorderStore, startRecording, stopRecording } from './recorder'
import { clipsStore, keepClip } from './clips'
import { requestAngles } from './clip-angles'
import { pushNotice } from './notices'

/** Screen capture and the encoder: a desktop browser. Phones never record. */
export const canRecord = () => typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getDisplayMedia && typeof VideoEncoder !== 'undefined'

export function toggleRecording() {
  if (recorderStore.get().state === 'on') stopRecording()
  else if (recorderStore.get().state !== 'asking') void startRecording()
}

let busy = false

/** Save the last 30 seconds. */
export async function clipNow(): Promise<boolean> {
  if (recorderStore.get().state !== 'on') {
    pushNotice('info', 'Turn on Record first')
    return false
  }
  if (busy) return false
  busy = true
  try {
    const c = await cutAndSave()
    if (!c) throw new Error('nothing recorded')
    pushNotice('info', 'Clip saved')
    return true
  } catch {
    pushNotice('info', 'Could not save the clip')
    return false
  } finally {
    busy = false
  }
}

/** Keep or let go of a clip. Keeping one asks the teammates for their angles of the same moment. */
export async function keepMoment(id: string, saved: boolean): Promise<void> {
  await keepClip(id, saved)
  const c = clipsStore.get().clips.find((x) => x.id === id)
  if (saved && c) requestAngles(c)
}
