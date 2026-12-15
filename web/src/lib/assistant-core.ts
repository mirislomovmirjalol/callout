// Voice assistant: the pure part. Decides which spoken notices to say when several things happen at once, which
// installed voice can read a name, and the words. No imports on purpose: it runs under plain node for the tests.

export type AssistantEvent = 'joined' | 'left' | 'muted' | 'unmuted' | 'deafened' | 'undeafened' | 'moved' | 'lost' | 'back' | 'chat'
/** The switches. Undeafened shares the Deafened switch. */
export type AssistantSwitch = 'joined' | 'left' | 'muted' | 'unmuted' | 'deafened' | 'moved' | 'lost' | 'back' | 'chat'
export const SWITCH_OF: Record<AssistantEvent, AssistantSwitch> = {
  joined: 'joined',
  left: 'left',
  muted: 'muted',
  unmuted: 'unmuted',
  deafened: 'deafened',
  undeafened: 'deafened',
  moved: 'moved',
  lost: 'lost',
  back: 'back',
  chat: 'chat',
}

export type Lang = 'uz' | 'ru' | 'en'

export interface RawEvent {
  kind: AssistantEvent
  /** Who joined, left or wrote. */
  name?: string
  at: number
}

/** Events closer together than this are said as one. */
export const BATCH_MS = 700
/** Things I did myself are said sooner: nothing else is likely to pile up beside them. */
export const SELF_BATCH_MS = 200
const SELF: ReadonlySet<AssistantEvent> = new Set(['muted', 'unmuted', 'deafened', 'undeafened', 'moved'])
/** An event that waited longer than this is stale: skipped. */
export const STALE_MS = 3000
/** Most notices said for one batch. */
export const MAX_PER_BATCH = 2

export interface Announcement {
  kind: AssistantEvent
  names: string[]
  /** People in the batch who have no name to say (joined or left, merged). */
  count: number
}

const RANK: Record<AssistantEvent, number> = { lost: 0, back: 1, deafened: 2, undeafened: 2, moved: 3, muted: 4, unmuted: 4, left: 5, joined: 6, chat: 7 }

/**
 * One batch of events becomes the few notices worth saying: opposite events cancel (muted then unmuted, lost then
 * back, someone joined then left), joins and leaves merge into one line, and when there is still too much only the
 * most important notices stay.
 */
export function planBatch(events: RawEvent[], now: number): Announcement[] {
  const live = events.filter((e) => now - e.at <= STALE_MS)
  const net = (a: AssistantEvent, b: AssistantEvent) => {
    // Pairs of opposite events in time order cancel; what is left over is the last state change.
    const seq = live.filter((e) => e.kind === a || e.kind === b)
    let last: RawEvent | null = null
    let open = 0
    for (const e of seq) {
      open += e.kind === a ? 1 : -1
      last = e
    }
    return { seq, open, last }
  }

  const out: Announcement[] = []
  for (const [on, off] of [
    ['muted', 'unmuted'],
    ['deafened', 'undeafened'],
    ['lost', 'back'],
  ] as const) {
    const { seq, open, last } = net(on, off)
    if (!seq.length) continue
    // An even number of flips ends where it began.
    if (seq.length % 2 === 0 && open === 0) continue
    if (last) out.push({ kind: last.kind, names: [], count: 0 })
  }

  // People: someone who joined and left inside the batch was never there.
  const joined: string[] = []
  const left: string[] = []
  for (const e of live) {
    if (e.kind === 'joined') joined.push(e.name ?? '')
    else if (e.kind === 'left') {
      const i = joined.lastIndexOf(e.name ?? '')
      if (i >= 0) joined.splice(i, 1)
      else left.push(e.name ?? '')
    }
  }
  // Moving channels: once, however many times it happened.
  if (live.some((e) => e.kind === 'moved')) out.push({ kind: 'moved', names: [], count: 0 })
  const wrote = live.filter((e) => e.kind === 'chat').map((e) => e.name ?? '')
  if (wrote.length) out.push({ kind: 'chat', names: wrote.filter(Boolean), count: wrote.filter((n) => !n).length })
  if (left.length) out.push({ kind: 'left', names: left.filter(Boolean), count: left.filter((n) => !n).length })
  if (joined.length) out.push({ kind: 'joined', names: joined.filter(Boolean), count: joined.filter((n) => !n).length })

  out.sort((a, b) => RANK[a.kind] - RANK[b.kind])
  return out.slice(0, MAX_PER_BATCH)
}

/**
 * Collects events and hands them out in batches, only when the previous notice has finished. Everything that
 * piles up while a notice is spoken is planned together afterwards, and what got stale is dropped. So the queue
 * never grows: at most one batch waits.
 */
export class Batcher {
  private events: RawEvent[] = []

  add(event: RawEvent) {
    this.events.push(event)
  }

  pending(): boolean {
    return this.events.length > 0
  }

  /** When the oldest event that is still news happened: the age base of the batch about to be taken. */
  oldest(now: number): number | null {
    const live = this.events.filter((e) => now - e.at <= STALE_MS)
    return live.length ? Math.min(...live.map((e) => e.at)) : null
  }

  /** When the next batch may be taken (ms, same clock as `at`), or null when nothing is waiting. */
  readyAt(): number | null {
    if (!this.events.length) return null
    return Math.min(...this.events.map((e) => e.at + (SELF.has(e.kind) ? SELF_BATCH_MS : BATCH_MS)))
  }

  /** The batch, or null when it is not time yet or a notice is still being spoken. */
  take(now: number, busy: boolean): Announcement[] | null {
    const at = this.readyAt()
    if (at === null || now < at || busy) return null
    const batch = planBatch(this.events, now)
    this.events = []
    return batch
  }

  clear() {
    this.events = []
  }
}

// ---- words ------------------------------------------------------------------------------------------

type Words = {
  one: (name: string) => string
  two: (a: string, b: string) => string
  many: (n: number) => string
  someone: string
  fixed: string
}

const T: Record<Lang, Record<'joined' | 'left' | 'chat', Words> & Record<'muted' | 'unmuted' | 'deafened' | 'undeafened' | 'moved' | 'lost' | 'back', string>> = {
  en: {
    joined: { one: (n) => `${n} joined`, two: (a, b) => `${a} and ${b} joined`, many: (n) => `${n} people joined`, someone: 'Someone joined', fixed: 'joined' },
    left: { one: (n) => `${n} left`, two: (a, b) => `${a} and ${b} left`, many: (n) => `${n} people left`, someone: 'Someone left', fixed: 'left' },
    chat: { one: (n) => `${n} wrote`, two: (a, b) => `${a} and ${b} wrote`, many: (n) => `${n} new messages`, someone: 'New message', fixed: 'wrote' },
    moved: 'Channel changed',
    muted: 'Mic muted',
    unmuted: 'Mic on',
    deafened: 'Sound off',
    undeafened: 'Sound on',
    lost: 'Connection lost',
    back: 'Connection back',
  },
  ru: {
    joined: { one: (n) => `${n} зашёл`, two: (a, b) => `${a} и ${b} зашли`, many: (n) => `Зашли ${n}`, someone: 'Кто-то зашёл', fixed: 'зашёл' },
    left: { one: (n) => `${n} вышел`, two: (a, b) => `${a} и ${b} вышли`, many: (n) => `Вышли ${n}`, someone: 'Кто-то вышел', fixed: 'вышел' },
    chat: { one: (n) => `${n} написал`, two: (a, b) => `${a} и ${b} написали`, many: (n) => `Новых сообщений: ${n}`, someone: 'Новое сообщение', fixed: 'написал' },
    moved: 'Канал изменён',
    muted: 'Микрофон выключен',
    unmuted: 'Микрофон включён',
    deafened: 'Звук выключен',
    undeafened: 'Звук включён',
    lost: 'Связь потеряна',
    back: 'Связь вернулась',
  },
  uz: {
    joined: { one: (n) => `${n} qoʻshildi`, two: (a, b) => `${a} va ${b} qoʻshildi`, many: (n) => `${n} kishi qoʻshildi`, someone: 'Kimdir qoʻshildi', fixed: 'qoʻshildi' },
    left: { one: (n) => `${n} chiqib ketdi`, two: (a, b) => `${a} va ${b} chiqib ketdi`, many: (n) => `${n} kishi chiqib ketdi`, someone: 'Kimdir chiqib ketdi', fixed: 'chiqib ketdi' },
    chat: { one: (n) => `${n} yozdi`, two: (a, b) => `${a} va ${b} yozdi`, many: (n) => `${n} ta yangi xabar`, someone: 'Yangi xabar', fixed: 'yozdi' },
    moved: 'Kanal almashdi',
    muted: 'Mikrofon oʻchdi',
    unmuted: 'Mikrofon yoqildi',
    deafened: 'Ovoz oʻchdi',
    undeafened: 'Ovoz yoqildi',
    lost: 'Aloqa uzildi',
    back: 'Aloqa tiklandi',
  },
}

/** The sentence for a notice. `withNames` false says it without anybody's name. */
export function sentence(a: Announcement, lang: Lang, withNames: boolean): string {
  if (a.kind !== 'joined' && a.kind !== 'left' && a.kind !== 'chat') return T[lang][a.kind]
  const w = T[lang][a.kind]
  const total = a.names.length + a.count
  if (!withNames || !a.names.length) return total <= 1 ? w.someone : w.many(total)
  // One person writing three times is "3 new messages", not "Ali and Ali wrote".
  if (a.kind === 'chat' && new Set(a.names).size === 1 && total > 1) return w.many(total)
  if (total === 1) return w.one(a.names[0])
  if (total === 2 && a.names.length === 2) return w.two(a.names[0], a.names[1])
  return w.many(total)
}

// ---- names and voices ------------------------------------------------------------------------------

export type Script = 'latin' | 'cyrillic' | 'mixed' | 'other' | 'none'

/** Which alphabet a name is written in. Digits, spaces and marks do not count; emoji and symbols alone are 'none'. */
export function scriptOf(name: string): Script {
  let latin = false
  let cyrillic = false
  let other = false
  for (const ch of name.normalize('NFC')) {
    if (/[\p{M}\p{N}\p{Z}\p{P}\p{S}\p{C}]/u.test(ch) || /[ʻʼ]/.test(ch)) continue
    const code = ch.codePointAt(0) as number
    if (/\p{Script=Latin}/u.test(ch)) latin = true
    else if (code >= 0x0400 && code <= 0x052f) cyrillic = true
    else other = true
  }
  if (other) return 'other'
  if (latin && cyrillic) return 'mixed'
  if (latin) return 'latin'
  if (cyrillic) return 'cyrillic'
  return 'none'
}

/** Uzbek Latin spelling: oʻ and gʻ with any of the usual apostrophes. */
export const hasUzbekMarks = (name: string) => /[oOgGоОгГ]['ʻʼ’`‘´]/.test(name) || /[ʻʼ]/.test(name)

export interface VoiceInfo {
  name: string
  lang: string
  uri?: string
}

const langOf = (v: VoiceInfo) => v.lang.toLowerCase().replace('_', '-').split('-')[0]

const LATIN_ORDER: Record<Lang, string[]> = { uz: ['uz', 'tr', 'en'], ru: ['en', 'tr', 'uz'], en: ['en', 'tr', 'uz'] }
const CYRILLIC_ORDER = ['ru', 'uz', 'uk', 'bg', 'sr', 'be', 'kk', 'ky', 'mk']
/** Without a name: the voice for the user's own language first, then the languages they are likely to follow. */
const PLAIN_ORDER: Record<Lang, string[]> = { uz: ['uz', 'tr', 'ru', 'en'], ru: ['ru', 'en'], en: ['en', 'ru'] }
/** The language a voice speaks decides which words it is given. */
const TEMPLATE_OF: Record<string, Lang> = { uz: 'uz', tr: 'uz', ru: 'ru', uk: 'ru', bg: 'ru', sr: 'ru', be: 'ru', kk: 'ru', ky: 'ru', mk: 'ru', en: 'en' }

export function pickVoice(voices: VoiceInfo[], order: string[]): VoiceInfo | null {
  for (const lang of order) {
    const hit = voices.find((v) => langOf(v) === lang)
    if (hit) return hit
  }
  return null
}

export interface Plan {
  /** What to say; null when no voice can speak and only a tone is left. */
  text: string | null
  voice: VoiceInfo | null
  /** BCP 47 tag for the utterance. */
  lang: string
  named: boolean
}

/**
 * The voice and words for one notice. A name is only said when an installed voice can read its alphabet: Latin
 * names go to an Uzbek voice (Uzbek spellings with oʻ or gʻ), then a Turkish one, then English; Cyrillic names
 * need a Russian (or another Cyrillic) voice. Mixed or unreadable names, or no fitting voice, fall back to the
 * same notice without the name, in a voice for the user's own language. No voices at all: a tone.
 */
export function planSpeech(a: Announcement, pref: Lang, voices: VoiceInfo[]): Plan {
  const wantsName = (a.kind === 'joined' || a.kind === 'left' || a.kind === 'chat') && a.names.length > 0
  if (wantsName) {
    const scripts = new Set(a.names.map(scriptOf))
    scripts.delete('none')
    const only = scripts.size === 1 ? [...scripts][0] : null
    let order: string[] | null = null
    if (only === 'cyrillic') order = CYRILLIC_ORDER
    else if (only === 'latin') order = a.names.some(hasUzbekMarks) ? ['uz', 'tr', 'en'] : LATIN_ORDER[pref]
    const voice = order ? pickVoice(voices, order) : null
    if (voice) {
      const lang = TEMPLATE_OF[langOf(voice)] ?? 'en'
      return { text: sentence(a, lang, true), voice, lang: voice.lang, named: true }
    }
  }
  const voice = pickVoice(voices, PLAIN_ORDER[pref])
  if (!voice) return { text: null, voice: null, lang: '', named: false }
  const lang = TEMPLATE_OF[langOf(voice)] ?? 'en'
  return { text: sentence(a, lang, false), voice, lang: voice.lang, named: false }
}
