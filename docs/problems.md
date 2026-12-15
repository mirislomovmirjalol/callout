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

**Still open.** If your voice is less than 6 dB above the room, no gate setting is reliable, and
Club check tells you so. The real fix is a filter that learns *your* voice. That means paying
for one or training our own, so we have not started.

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
