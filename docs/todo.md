# To do

Unfinished work after v5, in suggested order. Each item says where its code lives.
Last updated 2026-12-15, after all features were merged and deployed.

## Live now
- Web app and server: https://callout.elsewise-web.workers.dev (Cloudflare Worker from `cloud/` on `v5`, D1 database `callout`).
- All features are built and merged into `v5`: new design, iPhone Deck, chat, soundboard, mic doctor, voice assistant, voice positions, accounts with squads and friends, desktop apps with an update notice.
- Tests: `./scripts/e2e.sh` passes locally (122 checks), and e2e, channels, chat and deck pass against the live site.

## Needs the owner
- **Sign-in provider.** Accounts are live but hidden until at least one provider is set, because the QR sign-in needs an already signed-in phone. Create a Telegram bot or Google OAuth keys and set the secrets (`cloud/README.md`).
- **TURN relay key.** Create a Cloudflare Realtime TURN key and set `TURN_KEY_ID` and `TURN_KEY_API_TOKEN` so strict club networks still connect.
- **Uzbek voice clips** for the voice assistant: phrases are listed in `shared/sounds/voice/README.md`. Without them it uses the browser's speech voice or a tone.

## Needs a person to test
- **iPhone Safari:** the chat tray above the keyboard, haptics (iOS 18+), dragging voice positions, scanning the sign-in QR, and whether an Uzbek speech voice exists.
- **Windows desktop app with CS2:** global hotkeys, the click-through overlay over the game, and the installer. Download it from https://callout.elsewise-web.workers.dev/download (latest GitHub Release). New releases: push a `desktop-vX.Y.Z` tag on `ci-release`.
- **macOS:** hotkeys (needs Input Monitoring permission), tray, `callout://` links, rejoining the last space.
- **Installers aren't signed.** Windows SmartScreen and the macOS Gatekeeper first-open warning will appear. Signing costs money, so decide later.

## Known gaps
- Voice positions adds about 15 ms (WebAudio playout path), only while it is active (3+ people). Settings warns about it. A cheaper path wasn't found.
- Other people see a signed-in person's glyph from their name, not the one they chose.
- On a phone, after typing in chat and then opening the squad tray, the stage can shift about 34 px left.
- Speech voices ignore the chosen output device (browser limit); clips and tones follow it.

## Delay
- Today about 85–88 ms mouth to ear with default settings.
- **Next win, 15–20 ms:** the receive buffer often sticks at 30–37 ms instead of 20 ms. It needs a trim that doesn't cause audible concealment. See `delay-v5` history and `e2e/latency.mjs`.
- **Untested:** the automatic switch back from low-latency output on slow PCs.

## Later
- Desktop update row: Home shows "Update available" when GitHub has a newer `desktop-v*` release; it only appears after the next redraw and wasn't screenshot-checked.
- Retire the Go server once the Worker matches it fully, so features are built only once. Keep it for LAN-only use if wanted.
