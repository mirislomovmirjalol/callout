# To do

Unfinished work, in suggested order. Each item says where its code lives. Last updated 2026-12-24.

## Getting new players (proposed 2026-12-17, built 2026-12-18)

Goal: one player, alone, sees their death replayed on their phone before the next round. It took 8 steps (name, room,
mic, account, PowerShell line, restart CS2, Record, scan the code). Solo mode makes it 3: share the screen, scan, tap Replay.

Built and deployed, waiting for a real try:

1. **Solo mode** (`web/src/lib/phone/solo.ts`, `solo-core.ts`, `components/Solo.tsx`, `SoloCard.tsx`). Try it now shares the screen and shows the code. The
   phone pairs through a private room with no mic (`joinSolo` in `lib/call/session.ts`); the phone panel starts that room by itself outside a call. The phone's
   Game tab has a Replay button while Record is on and CS2 is not sending: the last 8 s, cut on the phone from the live video or sent by the PC
   (`deck_cmd replay`), and a full clip kept in Moments. The live video now flows when CS2 is not connected (`gameLive()` in `lib/phone/deck-rtc.ts`).
2. **A first page that explains itself** (`web/src/pages/Home.tsx`, `web/index.html`). One sentence, three steps, Try it now, voice for a squad beside it,
   and three questions: is it a cheat, does it cost FPS, is my screen uploaded. `og:` tags and `public/og.png` (`node web/scripts/og.mjs`).
   - [ ] A 10-second video for the page (needs real footage).
   - [ ] Our own domain (owner).
   - [ ] Measure FPS with Record on and off, then put the number in the FPS answer. Today it says we have not measured it on many PCs.
   - [ ] Ask FACEIT support before saying it is safe there. The page does not mention FACEIT.
3. **Make it work for everyone.**
   - Russian and Uzbek (Latin) text: `web/src/lib/i18n/index.ts`, `ru.ts`, `uz.ts`. The browser language picks it; Settings (PC) and More (phone)
     switch it. Translated: the first page, solo, the phone panel, Moments (tabs, Live, Clips), Settings' first list and the whole phone deck shell,
     Game tab, replays and Moments. Still English: room and voice screens, the rest of Settings, the CS2 connect steps, notices.
   - "Scan with your iPhone camera" is now "Scan with your phone camera".
   - [ ] Test the deck in Android Chrome.
   - [ ] TURN relay key, see "Needs the owner" below. Checked 2026-12-17: the live site offers STUN only.
4. **Share to Telegram** (`web/src/deck/ShareClip.tsx`). Share on the death replay, the clip card and opened Moments: the share sheet with the video and
   our link. Without file sharing it saves the video and opens Telegram's share page with the link.
5. **Count the steps** (`web/src/lib/app/count.ts`, `cloud/src/api/count.rs`, D1 table `counts`). Opened, shared, scanned, replay, back: once per device per day,
   numbers only. Query in `cloud/README.md`.

Then watch about 10 strangers try solo mode at a club, without helping. Fewer than half see a replay: fix the steps. They see it
but don't use it again: rethink the idea before building more on 6 and 7.

6. **All my deaths.** "Play all my deaths" on each match in Moments (PC and phone): every death of that match, oldest first. Unkept clips still go
   when the next match starts (the hint now says so).
7. **Lineups on the phone** (`web/src/lib/clips/lineups.ts`, `deck/Lineups.tsx`). Save lineup (phone Game tab, or Moments > Live on the PC) right after a throw
   keeps 6 s before it to 4 s after it, tagged with the grenade, map and side. In freeze time the phone lists the ones for this map, side and the
   grenades you hold. Lineups have their own section in Moments and do not count towards the 30-clip limit.

Also:
- The squad map is off the Game tab; the map stays in Plans.

Not now: beating Discord on voice (keep voice for the crew), cheaters, Russia (Cloudflare is slowed there; test from there first).

## Live now
- Web app and server: https://callout.elsewise-web.workers.dev (Cloudflare Worker from `cloud/`, D1 database `callout`).

## Needs the owner
- **Sign-in provider (optional).** Username and password work without keys. For Telegram or Google buttons create the keys and set the secrets (`cloud/README.md`).
- **TURN relay key.** Create a Cloudflare Realtime TURN key and set `TURN_KEY_ID` and `TURN_KEY_API_TOKEN` so strict club networks still connect.
- **Uzbek voice clips** for the voice assistant: phrases are listed in `shared/sounds/voice/README.md`. Without them it uses the browser's speech voice or a tone.

## Needs a person to test
- **iPhone Safari:** the chat tray above the keyboard, haptics (iOS 18+), dragging voice positions, scanning the sign-in QR, and whether an Uzbek speech voice exists. For voice positions also: that a placed voice plays (WebKit passed on a Mac), that AirPods in call mode report one channel (then nothing is placed, by design), and the CPU with several friends.
- **Voice positions in a real club** (off by default since 2026-12-24: voices from several sides were hard to follow in a match), only if the feature is taken up again: whether friends side by side are seen as one club (a club network that keeps PCs apart makes everyone "not in the club"), whether the near/far ear sound is natural on club headsets, and whether the seat finder finds the row: with 3+ friends in the club, play a few minutes, then run `window.__callout.seats()` in the console (each row shows how loud each friend leaks into that mic, and how sure it is). The browser's echo canceller and loud keyboards were not simulated.
- **Windows desktop app with CS2:** global hotkeys, the click-through overlay over the game, and the installer. Download it from https://callout.elsewise-web.workers.dev/download (latest GitHub Release). New releases: push a `desktop-vX.Y.Z` tag.
- **macOS:** hotkeys (needs Input Monitoring permission), tray, `callout://` links, rejoining the last space.
- **Installers aren't signed.** Windows SmartScreen and the macOS Gatekeeper first-open warning will appear. Signing costs money, so decide later.

## Known gaps
- `./scripts/e2e.sh deck` has 2 failing checks, both older than the 2026-12-24 cleanup: the phone's Chat tab showed no unread count for a message that arrived on the Room tab (maybe a real bug, start at `chatTabOpen` in `web/src/deck/client.ts`), and it expects a toast when a friend changes channel, which the PC does not announce.
- A placed voice comes about 16 ms later than a direct one (Chrome feeding a received voice into Web Audio; median of 6 headless runs, 8–22 ms). Only when voice positions are switched on; a voice in the exact middle stays direct. Settings says so. A cheaper path wasn't found.
- Other people see a signed-in person's glyph from their name, not the one they chose.
- On a phone, after typing in chat and then opening the squad tray, the stage can shift about 34 px left.
- Speech voices ignore the chosen output device (browser limit); clips and tones follow it.

## Delay
- Today about 85–88 ms mouth to ear with default settings when the receive buffer settles at 20 ms. With voice positions on, a friend in your club plays placed: about 16 ms more. A call that starts quiet keeps 30–37 ms instead and measures about 96 ms (`e2e/bench/latency.mjs` with `QUIET_MS=3000`).
- **Why it sticks:** for its first half second Chrome's receive buffer aims at 80 ms and stretches silent packets to get there. Afterwards it only speeds up above its target + 20 ms, so the extra 10–17 ms stays for the whole call.
- **Tried, not shipped (2026-12-19):** Opus DTX (`usedtx=1` in `sdp.ts`) stops the stretching: 96 → 85 ms on localhost. Through a 0–25 ms jitter relay (`JITTER=25`) it concealed audio in 2 of 24 quiet-start runs and sped it up in 1, against 0 of 35 for either with `usedtx=0`. With DTX, `stats.ts` must also count frame length per packet, not per second. A receive-side trim isn't possible in Chrome 159: it can't retime received frames, and it drops frames a script builds.
- **Test in a club:** the fast lane (Settings, Delay, Fast local voice) on real Windows PCs with CS2 running. Tap a friend and note Delay, Buffer and Output with it on, then off. Buffer near 7 ms means the lane is playing. Also check echo on speakers and the effect on FPS.
- With the lane on, the noise filter and gate (24 ms) are the largest part we control.
- **Untested:** the automatic switch back from low-latency output on slow PCs.

## Later
- Desktop update row: Home shows "Update available" when GitHub has a newer `desktop-v*` release; it only appears after the next redraw and wasn't screenshot-checked.
- Retire the Go server once the Worker matches it fully, so features are built only once. Keep it for LAN-only use if wanted.
