# Voice assistant clips

The voice assistant (Settings, Voice assistant, off by default) plays a recorded clip when one exists here, and
otherwise reads the same words with the browser's speech voice, and otherwise plays a soft tone. Names are never
in a clip: when someone joins or leaves and a voice can pronounce the name, the voice reads the whole sentence
with the name; otherwise a tone plays and the clip (without a name) is used.

Put files at `shared/sounds/voice/<lang>/<event>.wav`, where `<lang>` is `uz`, `ru` or `en`. They are picked up
at build time; no code change is needed.

Format: WAV, 48 kHz, mono, 16-bit, 0.6 to 1.5 seconds, a calm even voice, trimmed tight (no silence at the
start), peak below -6 dBFS and about -18 dBFS RMS like the soundboard clips. The assistant plays them quietly on
its own volume.

## Uzbek phrases to record (`uz/`)

| File | Say |
| --- | --- |
| `joined.wav` | Kimdir qo'shildi |
| `left.wav` | Kimdir chiqib ketdi |
| `muted.wav` | Mikrofon o'chdi (or: mikrofon o'chirildi) |
| `unmuted.wav` | Mikrofon yoqildi |
| `deafened.wav` | Ovoz o'chdi |
| `undeafened.wav` | Ovoz yoqildi |
| `moved.wav` | Kanal almashdi |
| `lost.wav` | Aloqa uzildi |
| `back.wav` | Aloqa tiklandi |
| `chat.wav` | Yangi xabar |

## Russian (`ru/`), optional

| File | Say |
| --- | --- |
| `joined.wav` | Кто-то зашёл |
| `left.wav` | Кто-то вышел |
| `muted.wav` | Микрофон выключен |
| `unmuted.wav` | Микрофон включён |
| `deafened.wav` | Звук выключен |
| `undeafened.wav` | Звук включён |
| `moved.wav` | Канал изменён |
| `lost.wav` | Связь потеряна |
| `back.wav` | Связь вернулась |
| `chat.wav` | Новое сообщение |

## English (`en/`), optional

| File | Say |
| --- | --- |
| `joined.wav` | Someone joined |
| `left.wav` | Someone left |
| `muted.wav` | Mic muted |
| `unmuted.wav` | Mic on |
| `deafened.wav` | Sound off |
| `undeafened.wav` | Sound on |
| `moved.wav` | Channel changed |
| `lost.wav` | Connection lost |
| `back.wav` | Connection back |
| `chat.wav` | New message |

The same wording lives in `web/src/lib/audio/assistant-core.ts` (the speech fallback); keep the two in step.
Speech synthesis follows the system output device (browsers cannot route it elsewhere); clips and tones follow
the output device chosen in Settings.
