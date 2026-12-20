/* Callout room v2 prototype: data. Names, sounds and voices are the real ones (shared/sounds/sounds.json,
   lib/voice-fx-core.ts). Colours are indexes into shared/tokens.json "people". */
(function () {
  const D = (window.D = {});

  D.host = 'callout.elsewise-web.workers.dev'; // roomLink() is location.origin + /r/<word>; this is the live Worker today
  D.room = { name: 'Billz', word: 'billz', color: 'var(--violet)', glyph: 'moon', channel: 'Lobby' };

  D.you = { id: 'you', name: 'Jalol', glyph: 'wave', color: 1 };
  D.peers = [
    { id: 'gayrat', name: 'Gʻayrat', glyph: 'bolt', color: 3 },
    { id: 'malika', name: 'Malika', glyph: 'star', color: 0 },
    { id: 'sardor', name: 'Sardor', glyph: 'leaf', color: 4 },
    { id: 'aziza', name: 'Aziza', glyph: 'flame', color: 5 },
  ];
  D.byId = (id) => (id === 'you' ? D.you : D.peers.find((p) => p.id === id));

  /* ---------- chat: text, a poll, a quick word, a replay moment, and your own messages in every state ---------- */
  D.chat = () => [
    { id: 1, from: 'gayrat', text: 'Bugun Mirage oʻynaymizmi?', at: '21:02' },
    { id: 2, from: 'malika', text: 'Ha, 5 daqiqada', at: '21:02' },
    { id: 3, from: 'sardor', text: 'Who has the smoke on B?', at: '21:06' },
    { id: 4, from: 'you', text: 'Smoke B is mine', at: '21:06', state: 'sent' },
    { id: 5, kind: 'poll', from: 'malika', q: 'Eco or force?', at: '21:07', left: 9, total: 15, options: [
      { label: 'Eco', votes: ['malika', 'sardor'] },
      { label: 'Force', votes: ['gayrat'] },
    ] },
    { id: 6, kind: 'word', from: 'malika', to: 'gayrat', word: 'ns', at: '21:09' },
    { id: 7, kind: 'replay', from: 'gayrat', secs: 8, at: '21:09' },
    { id: 8, from: 'you', text: 'brb 1 min', at: '21:11', state: 'failed' },
    { id: 9, from: 'you', text: 'Rush B, I flash', at: '21:12', state: 'sending' },
  ];
  D.replies = ['Ok', 'Kettik', 'Mayli', 'I have AWP', 'Wait for me', 'Push mid', 'nt', 'Smoke out'];

  /* ---------- quick words: what CS players type, as reactions that pop over a person ---------- */
  D.words = ['ns', 'nt', 'gg', 'wp', 'ty', 'clutch'];

  /* ---------- the soundboard (8) and the voice changer (13) ---------- */
  D.sounds = [
    { id: 'ding', label: 'Nice', color: 'var(--green)' },
    { id: 'airhorn', label: 'Horn', color: 'var(--orange)' },
    { id: 'rimshot', label: 'Drum roll', color: 'var(--violet)' },
    { id: 'boing', label: 'Ace', color: 'var(--blue)' },
    { id: 'sad-trombone', label: 'Sad trombone', color: 'var(--graphite)' },
    { id: 'crickets', label: 'Clock', color: 'var(--gold)' },
    { id: 'fanfare', label: 'Cheer', color: 'var(--pink)' },
    { id: 'buzzer', label: 'Nope', color: 'var(--red)' },
  ];
  D.voices = [
    ['normal', 'Normal', 0], ['deep', 'Deep', 10], ['giant', 'Giant', 10], ['demon', 'Demon', 10], ['high', 'High', 10],
    ['chipmunk', 'Chipmunk', 10], ['alien', 'Alien', 10], ['robot', 'Robot', 0], ['radio', 'Radio', 0],
    ['megaphone', 'Megaphone', 0], ['stadium', 'Stadium', 0], ['underwater', 'Underwater', 3], ['ghost', 'Ghost', 0],
  ].map(([id, label, ms]) => ({ id, label, ms }));

  /* ---------- seats: who sits where, left to right. You are a fixed seat. ---------- */
  D.seats = {
    auto5: ['sardor', 'gayrat', 'you', 'malika', 'aziza'],
    found5: ['aziza', 'you', 'gayrat', 'malika', 'sardor'],
    auto2: ['gayrat', 'you', null],
  };

  /* ---------- settings: 8 rows on the first level, everything else one level down, inline ----------
     Each item: id, label, group, words (what people might type, English, Uzbek and Russian). */
  D.groups = [
    { id: 'voice', label: 'My voice', icon: 'mic', tint: 'var(--blue)', value: 'Loud club' },
    { id: 'hear', label: 'What I hear', icon: 'headphones', tint: 'var(--teal)', value: 'Positions on' },
    { id: 'delay', label: 'Delay', icon: 'gauge', tint: 'var(--orange)', value: '~35 ms' },
    { id: 'alerts', label: 'Alerts', icon: 'bell', tint: 'var(--red)', value: 'Sounds on' },
    { id: 'account', label: 'Account', icon: 'user', tint: 'var(--green)', value: 'jalol' },
    { id: 'app', label: 'App', icon: 'apps', tint: 'var(--indigo)', value: 'Dark' },
    { id: 'tools', label: 'Game tools', icon: 'game', tint: 'var(--gold)', value: '' },
  ];
  D.items = [
    { id: 'check', group: 'top', label: 'Check my mic', words: 'test mic check tune doctor 5 seconds rush b loud room tekshirish проверка' },
    // My voice
    { id: 'place', group: 'voice', label: 'Sound place', words: 'place preset quiet room loud club least delay arena home network saved joy klub xona место' },
    { id: 'talk', group: 'voice', label: 'Talk with', words: 'transmit mode voice activation open mic push to talk ptt gapirish режим' },
    { id: 'ptt', group: 'voice', label: 'Push to talk key', words: 'push to talk key ptt hold bind rebind helper exe windows port tugma клавиша' },
    { id: 'mic', group: 'voice', label: 'Microphone', words: 'microphone device input headset mikrofon микрофон' },
    { id: 'gate', group: 'voice', label: 'How loud you must be', words: 'gate threshold sensitivity open level db sezgirlik порог' },
    { id: 'noise', group: 'voice', label: 'Noise filter', words: 'noise suppression filter rnnoise gtcrn ai max keys fans hiss shovqin шум' },
    { id: 'onlyme', group: 'voice', label: 'Only my voice', words: 'only my voice neighbours others screaming loud club faqat mening ovozim только мой голос' },
    { id: 'micvol', group: 'voice', label: 'Mic volume', words: 'mic volume gain boost auto louder quieter level ovoz balandligi громкость' },
    { id: 'focus', group: 'voice', label: 'Voice focus', words: 'voice focus highpass rumble hiss' },
    { id: 'echo', group: 'voice', label: 'Stop echo', words: 'echo cancellation speakers loop aks sado эхо' },
    { id: 'lab', group: 'voice', label: 'Hear myself', words: 'voice lab hear myself record playback compare test listen' },
    // What I hear
    { id: 'positions', group: 'hear', label: 'Voice positions', words: 'voice positions left right stereo pan seats seat where spatial 3d sides flip chap ongʻ ong oʻrin слева справа стерео' },
    { id: 'out', group: 'hear', label: 'Headphones', words: 'headphones output speaker device quloqchin наушники' },
    { id: 'soundvol', group: 'hear', label: 'Soundboard volume', words: 'soundboard sounds volume horn board' },
    { id: 'people', group: 'hear', label: 'A friend is too loud or quiet', words: 'person volume friend loud quiet mute for me their sounds priority' },
    // Delay
    { id: 'total', group: 'delay', label: 'Your delay', words: 'delay latency lag ping ms speed fast kechikish задержка' },
    { id: 'instant', group: 'delay', label: 'Instant gate', words: 'instant gate lookahead faster clipped' },
    { id: 'buffer', group: 'delay', label: 'Smallest audio buffer', words: 'buffer output latency low small audio' },
    // Alerts
    { id: 'cues', group: 'alerts', label: 'Sound cues', words: 'cues tones join leave mute notification sounds volume ovoz сигналы' },
    { id: 'assistant', group: 'alerts', label: 'Voice assistant', words: 'voice assistant speak notices aloud tts language yordamchi помощник' },
    { id: 'haptics', group: 'alerts', label: 'Vibration', words: 'vibration haptics phone tap buzz tebranish вибрация' },
    // Account
    { id: 'look', group: 'account', label: 'Name and look', words: 'name nickname look glyph colour avatar profile ism имя' },
    { id: 'friends', group: 'account', label: 'Friends', words: 'friends online people dostlar друзья' },
    { id: 'devices', group: 'account', label: 'Devices', words: 'devices sessions sign out everywhere club pc' },
    { id: 'password', group: 'account', label: 'Password', words: 'password change login parol пароль' },
    { id: 'offline', group: 'account', label: 'Appear offline', words: 'appear offline invisible hidden status' },
    { id: 'signout', group: 'account', label: 'Sign out', words: 'sign out log out logout chiqish выйти' },
    // App
    { id: 'theme', group: 'app', label: 'Appearance', words: 'appearance theme dark light mode mavzu тема' },
    { id: 'lang', group: 'app', label: 'Language', words: 'language uzbek russian english til язык' },
    { id: 'keys', group: 'app', label: 'Shortcuts', words: 'shortcuts keys keyboard hotkeys m d tugmalar' },
    { id: 'phone', group: 'app', label: 'Phone remote', words: 'phone remote deck pair qr control telefon телефон' },
    { id: 'overlay', group: 'app', label: 'Overlay', words: 'overlay window over the game who talks' },
    { id: 'desktop', group: 'app', label: 'Desktop app', words: 'desktop app download windows mac install exe' },
    // Game tools
    { id: 'recording', group: 'tools', label: 'Recording', words: 'record recording clips screen moments video share my view death replay yozish запись' },
    { id: 'moments', group: 'tools', label: 'Moments', words: 'moments clips videos replays gallery' },
    { id: 'plans', group: 'tools', label: 'Plans', words: 'plans tactics map strategy smokes reja тактика' },
    { id: 'cs2', group: 'tools', label: 'Counter-Strike 2', words: 'cs2 counter strike gsi game state connect cfg' },
    { id: 'highlights', group: 'tools', label: 'Highlights from Steam or Faceit', words: 'highlights steam faceit matches demo soon' },
  ];
  D.groupOf = (id) => D.groups.find((g) => g.id === id);
  D.search = (q) => {
    const words = q.toLowerCase().replace(/[ʻ'’`]/g, '').split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    const scored = D.items
      .map((it) => {
        const hay = (it.label + ' ' + it.words).toLowerCase().replace(/[ʻ'’`]/g, '');
        const label = it.label.toLowerCase();
        let score = 0;
        for (const w of words) {
          if (label.startsWith(w)) score += 4;
          else if (label.includes(w)) score += 3;
          else if (hay.split(/\s+/).some((h) => h.startsWith(w))) score += 2;
          else return null;
        }
        return { it, score };
      })
      .filter(Boolean);
    return scored.sort((a, b) => b.score - a.score).map((s) => s.it);
  };
})();
