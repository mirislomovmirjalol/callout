// Word names for rooms: say "billz" or "squad of tash" instead of a code. A name is letters and single hyphens only
// (no digits), 3 to 30 characters. Digits are left for room ids (`/r/billz-7kxm`) and the old six-digit codes, so a typed
// text can never be two things at once. The servers check the same rule: cloud/src/api/names.rs, server/roomnames.go
// (tests/names.test.ts keeps the three reserved lists equal).
//
// Who owns a name: the room, while it is in use and for 24 hours after (see "Room names" in docs/protocol.md). Then it is free again.
import { slugify } from './slug.ts'

export const NAME_MIN = 3
export const NAME_MAX = 30

/**
 * Names nobody can have: every first path segment the app or the servers answer to, so `/<name>` never hides a page or
 * a file. A new file in web/public needs its name here (tests/names.test.ts fails until it is added).
 */
export const RESERVED = [
  'admin', 'api', 'app', 'assets', 'clips', 'deck', 'deck-tab', 'download', 'favicon', 'fonts', 'help', 'home', 'icons', 'index', 'join', 'live', 'login', 'manifest', 'moments', 'new', 'og', 'plans',
  'privacy', 'q', 'radar', 'room', 'settings', 'splash', 'sw', 'terms', 'worklets', 'ws', 'healthz', 'r', 's', 'f', 'd', 'j',
] as const
const RESERVED_SET = new Set<string>(RESERVED)

const NAME_RE = /^[a-z]+(?:-[a-z]+)*$/

export const isReserved = (name: string) => RESERVED_SET.has(name)

/** A name the servers will accept: lower case letters and single hyphens, 3 to 30 characters, not reserved. */
export function isValidName(name: string): boolean {
  return name.length >= NAME_MIN && name.length <= NAME_MAX && NAME_RE.test(name) && !isReserved(name)
}

/**
 * What a person types for a room name ("Squad of Tash", "squad-of-tash", "Билз", " billz "), as the name it means.
 * Null when it cannot be one (digits, symbols, too short or reserved).
 */
export function nameFromTyped(text: string): string | null {
  const name = slugify(text)
  return isValidName(name) ? name : null
}

/** The random end of a room id ("-7kxm"); the same rule as `spaceTitle` in identity.ts. */
const ROOM_END = /-\d(?![0-9]{3}$)[0-9a-z]{3}$/

/**
 * The words of a room's id, without its random end and without digits: "squad-of-tash-7kxm" is "squad-of-tash". A part
 * with digits in it keeps only its runs of 3 or more letters ("team2024" is "team"), so a code like "c6f3b4" leaves no
 * stray letters ("shots-c6f3b4" is "shots", not "shots-c-f-b"). '' when nothing is left.
 */
export function stemOfRoom(room: string): string {
  return room
    .replace(ROOM_END, '')
    .split('-')
    .map((w) => (/[0-9]/.test(w) ? w.split(/[0-9]+/).filter((p) => p.length >= 3).join('-') : w))
    .filter(Boolean)
    .join('-')
    .slice(0, NAME_MAX)
    .replace(/-$/, '')
}

/** The same room-id rule as `sanitizeSpace` and `SPACE_RE` in router.ts (kept here so this file loads without a browser). */
const cleanRoomId = (text: string) => text.toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '').slice(0, 40).replace(/^-+/, '')
const ROOM_ID = /^[a-z0-9][a-z0-9-]{0,39}$/

export type Typed =
  | { kind: 'code'; code: string }
  | { kind: 'room'; space: string }
  /** `link`: it came from a short link ("callout.example/billz"), which is complete, so it needs no Enter. */
  | { kind: 'name'; name: string; link: boolean }
  | null

function decode(segment: string): string {
  try {
    return decodeURIComponent(segment)
  } catch {
    return segment
  }
}

/**
 * What was typed or pasted in a "join" field:
 * a six-digit code ("482 913", from before names); a room link (`/r/<id>`) or a room id (it has a digit: the random end);
 * a short link (`host/billz`); or a name as people type it ("billz", "squad of tash", "Squad-of-Tash", "Билз").
 */
export function readJoinInput(text: string): Typed {
  const s = text.trim()
  if (!s) return null
  const digits = s.replace(/[\s-]/g, '')
  if (/^\d{6}$/.test(digits)) return { kind: 'code', code: digits }
  const long = /\/r\/([^/?#\s]+)/.exec(s)
  if (long) {
    const space = cleanRoomId(decode(long[1]))
    return ROOM_ID.test(space) ? { kind: 'room', space } : null
  }
  const short = /^(?:(?:https?:\/\/)?(?:[^\s/]*[.:][^\s/]*|localhost)|)\/([^/?#\s]+)\/?(?:[?#]\S*)?$/i.exec(s)
  if (short) {
    const name = nameFromTyped(decode(short[1]))
    return name ? { kind: 'name', name, link: true } : null
  }
  // A link that is not one of ours (the home page, /download, ...) is not a name.
  if (/^https?:\/\//i.test(s) || /^[^\s/]*[.:][^\s/]*\//.test(s)) return null
  if (/[0-9]/.test(s)) {
    const space = cleanRoomId(s)
    return ROOM_ID.test(space) ? { kind: 'room', space } : null
  }
  const name = nameFromTyped(s)
  return name ? { kind: 'name', name, link: false } : null
}
