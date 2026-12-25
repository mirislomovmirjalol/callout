// The settings list as data: every row a person can change, the group it lives in, and the everyday words people type
// to find it (English, Uzbek, Russian). Search, "In My voice" under a result, the scroll-and-glow after Enter, and the
// map from the old step names all read this one list. No imports on purpose: it runs under plain node for the tests
// (web/tests/settings-index.test.ts). Labels are English keys; the screen translates them where it draws them.

export type GroupId = 'voice' | 'hear' | 'delay' | 'alerts' | 'account' | 'app' | 'tools'

/** Where an entry lives. `top` is level 1 itself ("Check my mic" is its first row). */
type EntryGroup = GroupId | 'top'

export interface Entry {
  /** The row's id: `data-row="<id>"` on its row in the page. Unique. */
  id: string
  group: EntryGroup
  /** The English name, as the row shows it. */
  label: string
  /** What people type: more names, and Uzbek and Russian words. Space separated, lower case. */
  words: string
  /** A row that only shows in one mode (the push to talk key, the gate): the row to glow when it is not there. */
  fallback?: string
  /** A row that opens in place (a device list, the voice assistant): searching for it opens it. */
  open?: true
}

/** The groups, in the order they are drawn: the first four, a gap, then the last three. */
export const GROUPS: ReadonlyArray<{ id: GroupId; label: string; hint: string }> = [
  { id: 'voice', label: 'My voice', hint: 'Place, filter, push to talk, mic' },
  { id: 'hear', label: 'What I hear', hint: 'Voice positions, headphones' },
  { id: 'delay', label: 'Delay', hint: 'What adds delay, how to cut it' },
  { id: 'alerts', label: 'Alerts', hint: 'Cues, voice assistant, vibration' },
  { id: 'account', label: 'Account', hint: 'Name, friends, devices, password' },
  { id: 'app', label: 'App', hint: 'Light or dark, language, keys' },
  { id: 'tools', label: 'Game tools', hint: 'Recording, Moments, Plans, CS2' },
]
export const FIRST_BLOCK = 4

/** The tray step of each group's page. */
export const GROUP_STEP: Record<GroupId, string> = {
  voice: 'settings.voice',
  hear: 'settings.hear',
  delay: 'settings.delay',
  alerts: 'settings.alerts',
  account: 'account',
  app: 'settings.app',
  tools: 'settings.tools',
}

export const ENTRIES: readonly Entry[] = [
  { id: 'check', group: 'top', label: 'Check my mic', words: 'test check tune doctor 5 seconds rush loud room tekshirish tekshir mikrofon sinov проверка проверить тест' },
  // My voice
  { id: 'place', group: 'voice', label: 'Sound place', words: 'place preset quiet room loud club least delay arena home network saved save update rename delete joy klub xona jonli sokin место комната клуб' },
  { id: 'talk', group: 'voice', label: 'Talk with', words: 'transmit mode voice activation open mic push to talk gapirish ovoz rejim режим голос открытый' },
  { id: 'ptt', group: 'voice', label: 'Push to talk key', words: 'ptt push talk hold key bind rebind in tab tugma bosib klavisha клавиша кнопка рация', fallback: 'talk' },
  { id: 'helper', group: 'voice', label: 'Helper for Windows', words: 'helper exe windows port download pttport yordamchi dastur помощник программа порт', fallback: 'talk' },
  { id: 'gate', group: 'voice', label: 'How loud you must be', words: 'gate threshold sensitivity open level db sezgirlik eshik порог чувствительность', fallback: 'talk' },
  { id: 'noise', group: 'voice', label: 'Noise filter', words: 'noise suppression filter rnnoise gtcrn ai max browser keys fans hiss shovqin shovqinni filtr шум шумы фильтр подавление' },
  { id: 'onlyme', group: 'voice', label: 'Only my voice', words: 'only neighbours neighbors others screaming loud club faqat mening ovozim qoshni только мой голос соседи' },
  { id: 'mic', group: 'voice', label: 'Microphone', words: 'microphone device input headset mikrofon qurilma микрофон устройство', open: true },
  { id: 'micvol', group: 'voice', label: 'Automatic mic volume', words: 'mic volume gain boost auto louder quieter level ovoz balandligi avto громкость усиление авто' },
  { id: 'focus', group: 'voice', label: 'Voice focus', words: 'highpass rumble hiss fokus гул фокус' },
  { id: 'echo', group: 'voice', label: 'Stop echo', words: 'echo cancellation speakers loop aks sado exo эхо' },
  { id: 'lab', group: 'voice', label: 'Hear myself', words: 'voice lab record playback compare test listen oʻzimni eshitish ovoz laboratoriya услышать себя запись лаборатория', open: true },
  // What I hear
  { id: 'positions', group: 'hear', label: 'Voice positions', words: 'positions left right stereo pan seats seat where spatial sides flip chap ong oʻrin слева справа стерео позиции место' },
  { id: 'people', group: 'hear', label: 'A friend is too loud or quiet', words: 'person volume friend loud quiet mute their sounds priority do‘st dost ovoz друг громкость тише громче' },
  { id: 'soundvol', group: 'hear', label: 'Soundboard volume', words: 'soundboard sounds volume horn board tovushlar ovozi саундборд звуки громкость' },
  { id: 'out', group: 'hear', label: 'Headphones', words: 'output speaker device quloqchin karnay наушники динамик вывод', open: true },
  // Delay
  { id: 'total', group: 'delay', label: 'Delay', words: 'latency lag ping ms speed fast total kechikish kechikishi задержка лаг пинг' },
  { id: 'instant', group: 'delay', label: 'Instant gate', words: 'lookahead faster clipped tezkor eshik мгновенный шлюз быстрее' },
  { id: 'buffer', group: 'delay', label: 'Smallest audio buffer', words: 'output latency low small audio bufer буфер' },
  { id: 'lane', group: 'delay', label: 'Fast local voice', words: 'lan local network club wired instant latency mahalliy tarmoq tezkor локальная сеть быстро клуб' },
  { id: 'fast', group: 'delay', label: 'Use Least delay', words: 'least delay fastest preset eng kam kechikish минимальная задержка' },
  // Alerts
  { id: 'cues', group: 'alerts', label: 'Sound cues', words: 'cues tones join leave mute notification volume try ovoz signal сигналы звуки громкость' },
  { id: 'assistant', group: 'alerts', label: 'Voice assistant', words: 'speak notices aloud tts language yordamchi помощник голосовой', open: true },
  { id: 'haptics', group: 'alerts', label: 'Vibration', words: 'haptics phone tap buzz tebranish вибрация' },
  // Account
  { id: 'look', group: 'account', label: 'Name and look', words: 'nickname glyph colour color avatar profile ism ismi имя ник профиль' },
  { id: 'friends', group: 'account', label: 'Friends', words: 'online people dostlar doʻstlar друзья' },
  { id: 'devices', group: 'account', label: 'Devices', words: 'sessions club pc computer qurilmalar устройства сессии' },
  { id: 'password', group: 'account', label: 'Change password', words: 'login parol parolni пароль' },
  { id: 'offline', group: 'account', label: 'Appear offline', words: 'invisible hidden status offlayn oflayn невидимка оффлайн' },
  { id: 'signout', group: 'account', label: 'Sign out', words: 'log out logout chiqish выйти выход' },
  { id: 'signoutall', group: 'account', label: 'Sign out everywhere', words: 'log out all devices hammasidan chiqish выйти везде' },
  // App
  { id: 'theme', group: 'app', label: 'Appearance', words: 'theme dark light mode night mavzu qorongʻi tun тема тёмная светлая' },
  { id: 'lang', group: 'app', label: 'Language', words: 'uzbek russian english til oʻzbek русский английский язык' },
  { id: 'keys', group: 'app', label: 'Shortcuts', words: 'keys keyboard hotkeys tugmalar tez klavishi горячие клавиши' },
  { id: 'phone', group: 'app', label: 'Phone remote', words: 'deck pair qr control telefon пульт телефон' },
  { id: 'overlay', group: 'app', label: 'Overlay', words: 'window over the game who talks oyna поверх игры оверлей', open: true },
  { id: 'desktop', group: 'app', label: 'Desktop app', words: 'download windows mac install exe yuklash kompyuter приложение скачать' },
  // Game tools
  { id: 'recording', group: 'tools', label: 'Recording', words: 'record clips screen video share my view death yozish yozib запись видео' },
  { id: 'moments', group: 'tools', label: 'Moments', words: 'clips videos replays gallery lahzalar моменты клипы' },
  { id: 'plans', group: 'tools', label: 'Plans', words: 'tactics map strategy smokes reja taktika планы тактика' },
  { id: 'cs2', group: 'tools', label: 'Counter-Strike 2', words: 'cs2 counter strike gsi game state connect cfg kontr страйк' },
  { id: 'highlights', group: 'tools', label: 'Highlights from Steam or Faceit', words: 'steam faceit matches demo soon yaqinda скоро хайлайты' },
]

/** The old step names, still called from other files: the page each one now opens, and the row it points at. `open`
    opens that row in place. */
export const OLD_STEPS: Readonly<Record<string, { group: GroupId; row?: string; open?: true }>> = {
  'settings.sound': { group: 'voice' },
  'settings.tune': { group: 'voice', row: 'onlyme' },
  'settings.mic': { group: 'voice', row: 'mic', open: true },
  'settings.noise': { group: 'voice', row: 'noise' },
  'settings.gate': { group: 'voice', row: 'gate' },
  'settings.level': { group: 'voice', row: 'micvol' },
  'settings.ptt': { group: 'voice', row: 'ptt' },
  'settings.lab': { group: 'voice', row: 'lab', open: true },
  'settings.out': { group: 'hear', row: 'out', open: true },
  'settings.positions': { group: 'hear', row: 'positions' },
  'settings.delay': { group: 'delay' },
  'settings.alerts': { group: 'alerts' },
  'settings.assistant': { group: 'alerts', row: 'assistant', open: true },
  'settings.more': { group: 'app' },
  'settings.keys': { group: 'app', row: 'keys' },
  'settings.overlay': { group: 'app', row: 'overlay', open: true },
}

export const entryById = (id: string): Entry | undefined => ENTRIES.find((e) => e.id === id)

// ------------------------------------------------------------------------------------------------ search

/** Lower case, no apostrophes (o', oʻ, o‘ are all "o"), ё as е. */
const fold = (s: string) => s.toLowerCase().replace(/[ʻ'’‘`]/g, '').replace(/ё/g, 'е')
const tokens = (s: string) => fold(s).split(/[^\p{L}\p{N}]+/u).filter(Boolean)

/**
 * The entries a query finds, best first. Every word of the query must match: a name word that is the same (best), a
 * name that starts with it, a name that has it inside, an everyday word that is the same or starts with it. `tr` also
 * lets people find a row by the name they see on screen in their own language. Ties keep the list's order.
 */
export function searchSettings(query: string, tr?: (english: string) => string): Entry[] {
  const q = tokens(query)
  if (!q.length) return []
  const hits: Array<{ e: Entry; score: number; at: number }> = []
  ENTRIES.forEach((e, at) => {
    const names = [fold(e.label)]
    if (tr) names.push(fold(tr(e.label)))
    const nameWords = names.flatMap((n) => tokens(n))
    const keyWords = tokens(e.words)
    let score = 0
    for (const w of q) {
      if (nameWords.includes(w) || keyWords.includes(w)) score += 6
      else if (names.some((n) => n.startsWith(w))) score += 5
      else if (nameWords.some((n) => n.startsWith(w))) score += 4
      else if (names.some((n) => n.includes(w))) score += 3
      else if (keyWords.some((k) => k.startsWith(w))) score += 2
      else return
      // A name that begins with what was typed comes before one that only has it somewhere.
      if (names.some((n) => n.startsWith(w))) score += 2
    }
    hits.push({ e, score, at })
  })
  return hits.sort((a, b) => b.score - a.score || a.at - b.at).map((h) => h.e)
}

/** Rows that may be missing from the page (they show in one mode only) point at one that is there. */
export const ROW_FALLBACK: Readonly<Record<string, string>> = Object.fromEntries(ENTRIES.filter((e) => e.fallback).map((e) => [e.id, e.fallback as string]))
