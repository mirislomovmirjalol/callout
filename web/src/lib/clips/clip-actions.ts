// What the Record and Clip buttons do, for the dock, the K key, the tray and the phone.
import { clipNow as cutAndSave, recorderStore, startRecording, stopRecording } from './recorder'
import { clipsStore, keepClip } from './clips'
import { t } from '@/lib/i18n'
import { pushNotice } from '@/lib/app/notices'
import { settingsStore, updateSettings } from '@/lib/app/settings'

/** Screen capture and the encoder: a desktop browser. Phones never record. */
export const canRecord = () => typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getDisplayMedia && typeof VideoEncoder !== 'undefined'

/** Asks for the screen. Once it records, entering a room asks again by itself (settings.autoRecord). */
export async function record(): Promise<void> {
  await startRecording()
  const st = recorderStore.get().state
  if (st === 'on') updateSettings({ autoRecord: true })
  // Picker closed: they do not want it now, so the next room does not ask.
  else if (st === 'off') updateSettings({ autoRecord: false })
}

export function toggleRecording() {
  if (recorderStore.get().state === 'on') {
    stopRecording()
    updateSettings({ autoRecord: false })
  } else if (recorderStore.get().state !== 'asking') void record()
}

/** Inside the tap that enters a room: people who recorded last time are asked for their screen right away. */
export function resumeRecording() {
  if (settingsStore.get().autoRecord && canRecord() && recorderStore.get().state === 'off') void record()
}

let busy = false

/** Save the last 30 seconds. */
export async function clipNow(): Promise<boolean> {
  if (recorderStore.get().state !== 'on') {
    pushNotice('info', t('Turn on Record first'))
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
  // Other angles only exist in a room, so the room's code is already loaded by then.
  if (saved && c) void import('./clip-angles').then((m) => m.requestAngles(c))
}
