# Main problems

Each problem says what went wrong, what we did, and where it stands now.

| Problem | Status |
|---|---|
| [1. Other people's voices at the club](#1-other-peoples-voices-at-the-club) | Reduced, not solved |
| [2. Too much delay](#2-too-much-delay) | Improved, needs another club test |
| [3. Nothing can be installed at a club](#3-nothing-can-be-installed-at-a-club) | Solved, except push-to-talk in a game |
| [4. Networks that block direct connections](#4-networks-that-block-direct-connections) | Solved only if the host sets up a relay |
| [5. The link changes on every restart](#5-the-link-changes-on-every-restart) | Needs a domain |
| [6. Noise filters sound the same](#6-noise-filters-sound-the-same) | Partly explained |
| [7. "Hear yourself" lags](#7-hear-yourself-lags) | Open, cause unknown |

## 1. Other people's voices at the club

**Problem.** The person at the next PC can be almost as loud in your microphone as you are.
Noise filters do not help much, because they are made to keep speech, and a neighbor's
shouting is speech too.

**What we did**

- Added **Club check**. It measures the room while you are quiet, then your voice, and puts the gate between them.
- Made the gate listen only to the range where speech is strongest, so low rumble does not open it.
- Turned off the browser's automatic gain. It was raising neighbors to your level.
- Added **Only my voice** (off by default; the *Loud club* place and Club check's loud-room fix turn it on; switch in
  *More sound settings*). The boom mic is about 3 cm from your mouth and a
  neighbor is about 1 m away, so in your mic you are usually 10-25 dB louder than someone shouting next to you. The
  gate now learns how loud you are and opens only for sound at most 14 dB below that. It lives in
  `public/worklets/gate.js`, runs on the audio thread and adds no delay (the 5 ms look-ahead is unchanged).
  - It learns in 50 ms windows. A window that is clearly you (within 12 dB of your level, 8 dB after the first 2 s)
    moves the level a little (up faster than down, which follows the loud end of your syllables). A window that is
    under the open level never teaches, so a quiet stretch full of neighbors cannot pull it toward them. If it ever
    learned too high (one loud shout), 10 s without a clear you plus 2 s of mid-level sound make it come down at
    0.3 dB/s. Moving the gate slider or changing the microphone makes it forget and learn again.
  - While it raises the threshold the gate also holds less (2 dB instead of 4) and, once the 60 ms mark of the hold
    time has passed, quietly ducks the tail to -12 dB, so neighbors in your pauses and in the tail after a word are
    softer. The next word is back at full volume before its first sound arrives.
  - The meter shows where the gate really is (and "Follows your voice" when it is above the slider).
  - Turned off, the output is bit-for-bit what the old gate gave (tested against a frozen copy).

**Measured** (`node scripts/gate-bench.mjs`, macOS only; the fixtures are macOS voices, so treat the numbers as a
direction, not a promise). You: one voice saying callouts, peaks -12 dBFS. Neighbors: two other voices talking over
each other, through a synthetic room (RT60 0.6 s), mixed in 10-22 dB under you (RMS). Chain: RNNoise, then the gate.
"Open" is how much of a 10 s stretch with only the neighbors talking the gate spent open.

| Neighbors under you | Old gate -50 | Only my voice, -50 | Old gate -38 (Loud club) | Only my voice, -38 |
|---|---|---|---|---|
| 10 dB | 97 % open | 58 % open, -2.2 dB passed | 82 % | 57 % |
| 14 dB | 96 % | 4 % open, -13 dB passed | 7 % | 4 % |
| 18 dB | 96 % | 0 % | 0 % | 0 % |
| 22 dB | 85 % | 0 % | 0 % | 0 % |

(Only my voice with the default 14 dB. "Passed" is the neighbors' energy that got through, 0 dB = all of it.)

- While you talk and a neighbor talks too, the neighbor gets about 4.5 dB quieter than with the old gate at -50
  (pauses and the hold tail are ducked or closed). The neighbor-to-you ratio in what is sent improves by 4.4 dB for
  a neighbor 14 dB under you, 4.3 dB at 18 dB, 3.4 dB at 22 dB, and only 2.7 dB at 10 dB under you. Under your voice
  the neighbor still comes through.
- Your speech: 99 % of its energy still passes (old gate 100 %), but of your quiet 20 ms frames (above -45 dBFS)
  95 % pass instead of 99 %: the soft tails of words go. First sound after a pause: the gate now reaches half
  gain on average 18.6 ms after the start of the word (the old gate at -50: about 5 ms before it, thanks to the
  look-ahead), so about 24 ms later; the worst case goes from 0 to 55.6 ms, the same as the old gate at -38. This is the
  price of a threshold that follows your voice (it sits near -37 dB with your voice at -23): it costs about what
  moving the gate to Loud club costs.
- Other K: 10 blocks even the -10 dB neighbor (4 % open) but loses 10 % of your quiet frames and 5 ms more at the
  start of words; 18 loses little (97.5 % of frames, 7.9 ms) but lets the -14 dB neighbor through (61 % open).
  14 was kept: it closes every neighbor 14 dB or more under you, and 12 is the close second if a club needs more.
- RNNoise against GTCRN ("Max"), neighbors alone: RNNoise leaves 2.0 dB less energy, GTCRN 6.8 dB less, and your own
  voice stays at 0 / -0.1 dB. So Max does hide far-off speech better, but only by about 5 dB; it does not remove it.
  With Max in front the old gate at -50 still opens for neighbors 91 % of the time (-14 dB); with Only my voice 0 %.
- Added delay: 0 ms (the first sound of a hard onset leaves at the same sample, 240, with and without it).

**Still open.** If your voice is less than 6 dB above the room, no gate setting is reliable, and
Club check tells you so. A neighbor shouting *while you talk* still comes through under your voice, only partly
reduced, because nothing separates two voices that are both loud right now. The real fix is a filter that learns
*your* voice (a personal voice model); that means paying for one or training our own, so we have not started. Smaller
open points: the learned level needs a few seconds of your speech after joining (until then the gate is the old
one); and the numbers above come from synthetic voices, so a club test with real shouting is still due.

Why it is off by default (bench of 2026-12-19, per word: at least 90 % of the energy through and at most 30 ms of the
start lost): in a quiet room it lets through 41 of 59 normal callouts against 52 of 59 for the old -50 gate, and none
of 8 callouts said 16 dB softer than usual (old gate: 6 of 8). That is the same cost as the Loud club gate at -38,
so in Loud club it costs nothing extra. A mic moved 12 dB further from the mouth is not relearned within 40 s.
A version that lifts only as much as the room needs (git tag `archive/adaptive-gate`, not merged) matches the old gate in a
quiet room, but it leaks for 0.6-0.8 s each time neighbors start shouting (10.2 % open at 14 dB under you against
3.8 %), and it loses the same quiet callouts as soon as your own soft words teach it the room level.

## 2. Too much delay

**Problem.** In a real test, two players in the same club had about 145 ms of delay, even though
the network took almost none of it. The delay came from inside the PCs:

| Part | Delay |
|---|---|
| Network | 0 ms |
| Waiting buffer for incoming sound | 58 ms |
| Playing the sound | about 51 ms |
| Noise filter | about 21 ms |
| Audio packet and gate | 15 ms |

**What we did**

- Friends' voices now play through the browser's direct path. Before, they all went through an extra audio layer that the volume slider needed.
- Cut audio packets from 20 ms to 10 ms.
- Rewrote the noise filter's buffering, which brought it from about 21 ms to 19 ms.
- Added automatic mic volume, so quiet friends no longer need to be boosted.

**Result.** In the next club test the buffer fell from 58 to 30 ms. Playback stayed at 52 ms
because that player's volume was at 200%, and anything above 100% still uses the slow path.

**Still open.** We have no club measurement yet with everyone at 100% or lower.

## 3. Nothing can be installed at a club

**Problem.** Most voice apps need an installer. A browser app does not, but browsers cannot see
key presses while a game is in front, so push-to-talk stops working in the game.

**What we did**

- Made voice activation the default, since it works everywhere.
- Built an optional push-to-talk helper for Windows. It is one file, with no installer and no admin rights.

**Still open.** Clubs may block downloaded programs, so nothing depends on the helper. It has
automated tests, but we have no confirmed run on a real Windows PC.

## 4. Networks that block direct connections

**Problem.** Voice goes directly between players. Some club and mobile networks do not allow
that, and the player stays on "Connecting...".

**What we did.** Added support for a relay (TURN) that carries the voice when the direct path
fails. Players in the same building connect over the local network, and the app shows which
route each person uses.

**Still open.** No relay is included, because running one needs an account or a server. The
host has to add one; the [README](../README.md#when-someone-cant-connect-connecting-forever) explains how.

## 5. The link changes on every restart

**Problem.** The free Cloudflare tunnel gives a new random address each time Callout starts, so
friends need a new link.

**What we did.** Added support for a permanent address, described in the
[README](../README.md#a-permanent-link-instead-of-a-random-trycloudflare-one).

**Still open.** That needs your own domain. We are looking at a free alternative.

## 6. Noise filters sound the same

**Problem.** Players heard almost no difference between Browser, AI and Max.

**What we found.** In voice activation mode the gate already silences you between words. That is
when noise is easiest to hear, so the filters have little left to show. One test with a computer
voice and artificial noise showed that AI and Max do differ:

| Noise removed | AI (RNNoise) | Max (GTCRN) |
|---|---|---|
| Fan | 48 dB | 28 dB |
| Keyboard | 4 dB | 52 dB |

To hear it yourself, record in Voice lab while typing and compare with the gate off.

**Still open.** Browser was not measured, and neither was real club noise. The settings screen
says AI removes keyboard clatter, which this test does not support.

## 7. "Hear yourself" lags

**Problem.** Players report lag when they listen to their own voice in Voice lab.

**What we know.** Some delay is expected: you hear yourself after the noise filter, the gate and
the sound output. We do not know yet whether the reports are about that delay or about choppy
sound, or whether Bluetooth headphones play a part.
