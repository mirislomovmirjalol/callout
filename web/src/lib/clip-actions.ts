// What the Record and Clip buttons do, for the dock, the K key, the tray and the phone.
import { clip, recorderStore, startRecording, stopRecording } from './recorder'
import { saveClip } from './clips'
import { gameStore } from './game'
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
  const t = Date.now()
  try {
    const blob = await clip(30)
    const live = gameStore.get().live
    await saveClip({ id: `${t}-manual`, kind: 'manual', blob, at: t, map: live?.map ?? '', round: live?.round ?? 0, title: 'Clip', ms: 30_000 })
    pushNotice('info', 'Clip saved')
    return true
  } catch {
    pushNotice('info', 'Could not save the clip')
    return false
  } finally {
    busy = false
  }
}
