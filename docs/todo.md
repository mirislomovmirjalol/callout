# To do

Unfinished work after v5, in suggested order. Each item says where its code lives.
Last updated 2026-12-15 (after the motion, keyboard, haptics and speed pass).

## Live now
- Web app and server: https://callout.elsewise-web.workers.dev (Cloudflare Worker from `cloud/` on `v5`).
- Branch `v5` passes the local test suite (`./scripts/e2e.sh`: e2e, channels, chat, deck).

## Fix soon
- **Cloudflare TURN needs a key.** The Worker supports it (`cloud/src/ice.rs`) but nothing is enabled until the owner creates a TURN key and sets `TURN_KEY_ID` and `TURN_KEY_API_TOKEN` (steps in `cloud/README.md`). Then deploy.
- **Deploy the Worker.** The live Worker predates the rate-limit, Deck throttling and code-rotation fixes; the local build passes all four e2e suites.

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
- Desktop update row: Home shows "Update available" when GitHub has a newer `desktop-v*` release; it only appears after the next redraw and wasn't screenshot-checked.
- Retire the Go server once the Worker matches it fully, so features are built only once. Keep it for LAN-only use if wanted.
