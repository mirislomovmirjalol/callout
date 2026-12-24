# Clips and "How I died"

Goal: Callout keeps the last 30 s of your screen. When you die, your phone deck shows how, a few seconds later, looping. Kills worth keeping (3k+, or a round you won with 2+ kills) and anything you tap Clip on are saved. Web only. Never read or touch game memory or game files other than writing our one GSI config.

## Flow
CS2 (Valve Game State Integration) --POST JSON--> `POST /api/gsi` (Worker) --> Hub DO `user-<id>` (diffs state, makes events) --> the user's account sockets (`/api/ws`, already exist) --> PC tab (`lib/game/game.ts`) --> recorder cuts a clip --> PC sends it to its phone over the existing deck channel.

## 1. Server (Rust, cloud/) — branch `gsi-server`
- `POST /api/gsi/token` (signed in): makes a token `g_<userId>_<32 random url-safe chars>`, stores its sha256 in the Hub `user-<id>` object storage (replacing any older one; a club device's token is marked to expire with that session, max 12 h), returns `{ token, cfg }`. `cfg` is the full text of `gamestate_integration_callout.cfg`:
  ```
  "Callout"
  {
   "uri" "https://<host>/api/gsi"
   "timeout" "1.0"
   "buffer" "0.0"
   "throttle" "0.1"
   "heartbeat" "10.0"
   "auth" { "token" "<token>" }
   "data" { "provider" "1" "map" "1" "round" "1" "player_id" "1" "player_state" "1" "player_match_stats" "1" }
  }
  ```
- `DELETE /api/gsi/token` (signed in): forgets it.
- `POST /api/gsi` (from the game: no Origin, no cookies). Body cap 64 KiB for this route only. Read `auth.token`, take the user id from it, forward the raw body to `user-<id>` at `/user/gsi`. Answer 200 with an empty body as fast as possible; never D1 on this path. Exempt from the Origin check. Rate limit per user ~30/s, answer 200 even when dropping (the game retries otherwise).
- Hub `/user/gsi`: check the token hash (in memory after the first read), ignore payloads whose `player.steamid` differs from `provider.steamid` (you are spectating someone: still send `live`, but no death/kill events for them). Keep the previous payload in memory and emit to the account sockets, as `{ "t": "game", "ev": <ev>, ... }`:
  - `live` {map, phase, round, ct, t, health, armor, money, roundKills, alive} at most 2/s, only when something changed.
  - `death` {round, map, at} when health goes from >0 to 0 within the same round and the map phase is live.
  - `kill` {round, roundKills, headshot} when `round_kills` goes up.
  - `round` {round, winner, won, roundKills} when `round.phase` becomes `over`.
  - `map` {map, phase} on map change or gameover.
  - `at` is the server time in ms. Keep all of this small and pure: put the diffing in a pure function with unit tests (`core/gsi.rs`).

## 2. Recorder (web/src/lib) — branch `clip-rec`
- `lib/clips/recorder.ts`: `startRecording()` asks `getDisplayMedia({ video: { frameRate: 30, width: 1280, height: 720 }, audio: true (system audio, optional), preferCurrentTab: false, selfBrowserSurface: 'exclude', surfaceSwitching: 'include' })`. Frames through `MediaStreamTrackProcessor` into WebCodecs `VideoEncoder` (`avc1.4d0028` or the first supported, `hardwareAcceleration: 'prefer-hardware'`, `latencyMode: 'realtime'`, ~3.5 Mbps, keyframe every 1 s). Keep a ring of encoded chunks covering 32 s (drop whole GOPs). `clip(seconds, afterSeconds = 0)` waits `afterSeconds`, then muxes from the keyframe at or before `now - seconds` into an MP4 Blob (use `mp4-muxer`, pin an exact version). Audio (system sound) via `AudioEncoder` (opus) if granted, else video only. Exports: `recorderStore` ({ state: 'off'|'asking'|'on'|'error', error? }), `startRecording`, `stopRecording`, `clip`. Must cost as little as possible: no canvas, no copies, close every VideoFrame at once, skip encoding when the queue is >2 (drop frames rather than lag the game).
- `lib/game/game.ts`: listens to `{ t: 'game' }` messages on the account socket (add one small hook in account.ts), exposes `gameStore` (last `live`, last events) and `onGame(ev => …)`.
- `lib/clips/clips.ts`: IndexedDB store of clips `{ id, kind: 'death'|'moment'|'manual', blob, at, map, round, title, ms }`, newest first, keep the last 30 (and at most 400 MB), `saveClip`, `listClips`, `deleteClip`, `clipsStore`.
- Automatic rules, when recording is on: `death` → `clip(7, 2)` kind `death`, title "How you died, round N"; `round` with `won && roundKills >= 2` or any `roundKills >= 3` → `clip(25, 1)` kind `moment`, title like "3 kills, round 14"; `clipNow()` → `clip(30)` kind `manual`.
- Pure parts (ring trimming, which GOP to start from, the automatic rules) in `*-core.ts` with node tests, like the existing cores.

## 3. UI and deck (web/src) — branch `clip-ui`
Uses the exports above (stub them while 2 is in progress; same names and types).
- Settings > a "Game" section: **Connect CS2**. Calls `POST /api/gsi/token`, then `showDirectoryPicker({ id: 'cs2cfg', mode: 'readwrite', startIn: 'documents' })`; the user picks `…/Counter-Strike Global Offensive/game/csgo/cfg` (show that path, and the usual Steam path, under the button, with a copy button). Accept the folder if it is named `cfg` (else warn and still allow). Write the file. Keep the handle in memory; on Sign out on a club device delete the file again. Fallback when the API is missing or refused: download the file and show the path. Then "Restart CS2 once". Status row: "Connected, last seen 3 s ago" from `gameStore`.
- Room: a **Record** dock control (or in the Sounds/More tray if the dock is full) that toggles recording, with a small red dot while on. A **Clip** action (key K when the tab is focused). A **Clips** tray: grid of clips, tap to play, Save (download .mp4), Delete, Send to room chat later (not now).
- Phone deck (`web/src/deck`, `lib/phone/deck-protocol.ts`, `lib/phone/deck-host.ts`): a **Clip** button; a **How I died** card that appears on `death` clips: autoplay, muted, loop, playsinline, a 0.5x toggle, round and map; plus a small live strip from `live` (HP, money, round, score). Clips go from PC to phone over the existing deck channel as base64 chunks of 192 KiB with `{ id, seq, total }`, phone reassembles into a Blob URL; only the newest death clip and the last 3 others are kept on the phone.

## Rules for every agent
- Stay in your files. Commit small, push your branch often. Do not deploy.
- Testing budget is small: type-check, build, unit tests for the pure cores. No screenshot rounds, no full e2e suites. One quick manual run at most.
- Plain, short copy. Benji style as in the rest of the app.
