// What the PC (deck-host.ts) and the phone page (src/deck) say to each other through the server.
// The server never looks inside any of this.
import type { GlyphName, ObjectColor } from '@/lib/room/identity'
import type { DeckGameState } from '@/lib/game/game-types'
import type { Plan } from '@/lib/game/playbook-core'

export interface DeckPerson {
  id: string
  name: string
  /** Index into the teammate colours (modulo). */
  color: number
  muted: boolean
  deafened: boolean
  ptt: boolean
  away: boolean
  me: boolean
  /** My playback volume for them, percent 0..200. */
  volume: number
  /** Muted for me only. */
  localMuted: boolean
  /** Round trip to them in ms, when known. */
  ping: number | null
}

export interface DeckChannel {
  id: string
  name: string
  people: DeckPerson[]
}

interface DeckNotice {
  id: number
  kind: string
  text: string
  color?: number
  at: number
}

export interface DeckDevice {
  id: string
  label: string
}

export type DeckMode = 'voice' | 'ptt' | 'open'
export type DeckNoise = 'off' | 'browser' | 'rnnoise' | 'gtcrn'

export interface DeckState {
  v: 1
  /** Counts up with every snapshot; `deck_levels` carries the one it belongs to. */
  n: number
  space: string
  selfId: string | null
  name: string
  channel: string
  channels: DeckChannel[]
  muted: boolean
  deafened: boolean
  away: boolean
  mode: DeckMode
  noise: DeckNoise
  /** The voice gate in dBFS (-80..-10), for transmit mode 'voice'. Older PCs do not send it. */
  gate?: number
  micId: string
  outputId: string
  inputs: DeckDevice[]
  outputs: DeckDevice[]
  outputVolume: number
  cues: boolean
  /** The PC's connection to the server. */
  socket: 'connecting' | 'open' | 'reconnecting' | 'closed'
  ping: number | null
  sounds: Array<{ id: string; label: string; color: ObjectColor }>
  /** The room's saved colour and glyph on this PC. */
  look: { color: ObjectColor; glyph: GlyphName }
  notices: DeckNotice[]
  /** Counter-Strike, when Callout is getting its data. Older PCs do not send it. */
  game?: DeckGameState | null
  /** The PC is recording its screen. */
  rec?: boolean
  /** Moments setting on the PC: show my death on the phone (absent = on). */
  deathReplay?: boolean
  /** Solo mode (lib/phone/solo.ts): no call, no room. The phone shows only the game side. */
  solo?: boolean
}

/**
 * A clip goes from the PC to the phone as base64 pieces of CLIP_CHUNK_BYTES (before base64), in order.
 * The first piece (seq 0) also says what the clip is. The phone keeps the newest death clip and the last 3 others.
 */
// 40 KiB of video is about 54 KiB of base64: under the 64 KiB frame cap of the room socket.
export const CLIP_CHUNK_BYTES = 40 * 1024
/** A `deck_clip` with this id carries the Moments list: total 1, `d` is base64 of the JSON of a DeckClipInfo[]. (It rides the clip relay so the server needs no new message type.) */
export const CLIP_LIST_ID = '@list'
/** A `deck_clip` with this id carries my plans for one map, the same way: `d` is base64 of the JSON of a DeckPlans. */
export const PLANS_ID = '@plans'
export interface DeckPlans {
  m: string
  plans: Plan[]
}
export interface DeckClipInfo {
  id: string
  kind: DeckClipKind
  title: string
  map: string
  round: number
  at: number
  ms: number
  saved: boolean
  match: string
  parent?: string
  owner?: string
  /** Lineups: the grenade thrown and my side then. */
  nade?: LineupNade
  side?: 'CT' | 'T'
}
export type DeckClipKind = 'death' | 'moment' | 'manual' | 'lineup'
export type LineupNade = 'smoke' | 'flash' | 'molotov' | 'he' | 'decoy'
export interface DeckClipMessage {
  t: 'deck_clip'
  id: string
  seq: number
  total: number
  /** base64 of this piece. */
  d: string
  /** Only with seq 0. */
  meta?: { kind: DeckClipKind; title: string; map: string; round: number; at: number; mime: string; ms?: number; death?: boolean; req?: boolean }
  to?: string
}

/**
 * `deck_levels.l`: whole numbers 0..100.
 *   l[0]  my mic level, even while the gate is closed
 *   l[1]  1 when my gate is open, else 0
 *   l[2+i] the i-th person of my channel in `DeckState.channels` order (me included), 0 when silent
 * It is only valid for the snapshot numbered `n`.
 */
export type DeckLevels = number[]

export type DeckSettingKey = 'transmitMode' | 'suppression' | 'threshold' | 'micId' | 'outputId' | 'cues' | 'outputVolume'

export type DeckCommand =
  | { action: 'sync' }
  | { action: 'mute'; args: { on: boolean } }
  | { action: 'deafen'; args: { on: boolean } }
  | { action: 'move'; args: { channel: string } }
  | { action: 'volume'; args: { id: string; percent: number } }
  | { action: 'local_mute'; args: { id: string; on: boolean } }
  | { action: 'sound'; args: { sound: string } }
  | { action: 'chat'; args: { text: string } }
  | { action: 'clip' }
  /** Solo replay: the last seconds, now, as a death clip (the phone has no live video to cut it from). */
  | { action: 'replay' }
  /** Save the throw I just made as a lineup (the last seconds, kept). */
  | { action: 'lineup' }
  | { action: 'clips_list' }
  /** The direct video link (deck-rtc.ts): ask for an offer, or answer one. */
  | { action: 'rtc'; args: { want: true } | { sdp: string } }
  | { action: 'clip_get'; args: { id: string } }
  | { action: 'clip_keep'; args: { id: string; saved: boolean } }
  | { action: 'clip_delete'; args: { id: string } }
  | { action: 'setting'; args: { key: DeckSettingKey; value: string | number | boolean } }
  /** My plans for a map, please (the PC answers with a PLANS_ID piece, and again whenever they change). */
  | { action: 'plans'; args: { map: string } }
  /** Keep a copy of the plan on everyone's screen in my plans (the PC has it too: same room). */
  | { action: 'plan_keep' }

export const DECK_CHAT_TEXT_MAX = 300
export const DECK_CHAT_KEEP = 40
