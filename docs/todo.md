# To do

Unfinished work after v5, in suggested order. Each item says where its code lives.
Last updated 2026-12-15 (after the motion, keyboard, haptics and speed pass).

## Live now
- Web app and server: https://callout.elsewise-web.workers.dev (Cloudflare Worker from `cloud/` on `v5`).
- Branch `v5` passes the local test suite (`./scripts/e2e.sh`: e2e, channels, chat, deck).

## Fix soon
- **Two rate-limit checks fail on the Cloudflare server, but pass on the Go server.**
  - `e2e/chat.mjs` "sending too fast shows a notice in the chat": the Worker's chat limit doesn't send the same `slow_down` notice the web app expects.
  - `e2e/deck.mjs` "guessing codes gets throttled": the Worker answers `expired` instead of throttling repeated wrong Deck codes.
  - `e2e/deck.mjs` on the live Worker also fails "the PC tray shows a QR code with a single-use link" (likely the QR chunk is now lazy-loaded and slower over the network; check the test's wait) and "three scans in a row from a phone that lost its page all pair" (only 2 of 3 paired: the Worker's code rotation differs from Go's).
  - Fix them in `cloud/src/core.rs` and `cloud/src/core/deck.rs`, to match `server/`.
- **Phone Deck colours.** The Room and Sounds tabs still use their own colours and glyphs. Use `look` and the sound colours, which are already in the deck state (`web/src/deck/**`).
- **No relay for strict networks.** Cloudflare Realtime TURN isn't wired up (TODO in `cloud/src/ice.rs`). Some club networks may block direct connections.

## Needs a person to test
- **iPhone Safari:** the chat tray staying above the keyboard and haptics (iOS 18+) were only checked in emulation.
- **Windows desktop app with CS2:** global hotkeys, the click-through overlay over the game, and the installer. Download it from the "Desktop release" GitHub Actions run on branch `ci-release`.
- **macOS:** hotkeys (needs Input Monitoring permission), tray, `callout://` links, rejoining the last space.
- **Installers aren't signed.** Windows SmartScreen and the macOS Gatekeeper first-open warning will appear. Signing costs money, so decide later.

## Paused features (code on their own branches, pushed)
- **`features-v5`**
  - Mic doctor: done, with UI.
  - Voice assistant: not started. It should be off by default, with Uzbek clips first; phrases to record go in `shared/sounds/voice/uz/`.
  - Voice positions: not started. Gentle stereo only when more than 2 people, user-adjustable, and the added delay must be measured.
- **`accounts`** (Cloudflare D1)
  - Built and tested locally (`e2e/accounts.mjs`, API plus browsers): QR sign-in with number matching, sessions and Devices, squads (kick, lock, pass host, last 200 chat lines), friends and presence, and the UI for all of it.
  - Not deployed. Create the D1 database, apply the migrations and add provider secrets: exact commands in `cloud/README.md`.
  - Needs the owner: a Telegram bot (OIDC client id and secret) and Google OAuth keys. Steam is a stub.
  - Other people see a signed-in person's circle glyph from their name, not their chosen glyph (only the person's own Home and friends list use it).
  - Not tried on real hardware: scanning the QR with an iPhone camera, the Telegram and Google redirects.

## Delay
- Today about 85–88 ms mouth to ear with default settings.
- **Next win, 15–20 ms:** the receive buffer often sticks at 30–37 ms instead of 20 ms. It needs a trim that doesn't cause audible concealment. See `delay-v5` history and `e2e/latency.mjs`.
- **Untested:** the automatic switch back from low-latency output on slow PCs.

## Later
- Desktop auto-update UI: `desktop/core/src/update.rs` checks GitHub Releases, but the app doesn't show it yet. Releases are created by pushing a `desktop-v*` tag.
- Retire the Go server once the Worker matches it fully, so features are built only once. Keep it for LAN-only use if wanted.
- Clippy warnings in `desktop/`.
