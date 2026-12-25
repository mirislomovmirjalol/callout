# Working on Callout

Voice chat for a CS2 squad, in the browser. Real use is one crew in one room, often in a loud PC club, on Windows PCs and iPhones.
Three rules win every argument:

1. **Nothing may add delay to the voice path** without being measured and shown in Settings, Delay.
2. **Web first.** Club PCs cannot install anything. The desktop app is parked: do not add features to it.
3. **Quiet, simple UI.** Few words, few taps. Read `design/SPEC-room-v2.md` and `design/SPEC-native.md` before changing how something looks.

## Where things are

| You want to change | Go to |
|---|---|
| Joining, leaving, moving, muting | `web/src/lib/call/session.ts` (state shape: `session-state.ts`) |
| Peer connections | `web/src/lib/call/mesh.ts`, `peer.ts`, `sdp.ts`, `stats.ts` |
| Fast voice inside one local network | `web/src/lib/call/lane*.ts`, `web/public/worklets/lane.js`, `lane-worker.js` |
| Mic, noise filter, gate | `web/src/lib/audio/audio.ts`, `web/public/worklets/gate.js` |
| How friends' voices play | `web/src/lib/audio/playback.ts` |
| Voice positions (left/right, off by default) | `web/src/lib/audio/positions*.ts`, `seats*.ts` |
| Mic check, warnings about the mic | `web/src/lib/audio/mic-doctor*.ts`, `mic-watch*.ts` |
| Voice changer and Replay audio (Rust) | `web/fx/` (run `web/fx/build.sh`, commit `fx.wasm`) |
| Room screen | `web/src/pages/Room.tsx`, `web/src/components/room/`, `web/src/ui/screens/room.css`, `cards.css` |
| Chat, quick words, polls | `web/src/lib/room/chat*.ts`, `web/src/components/room/ChatPanel.tsx`, `components/fun/` |
| Room names and links | `web/src/lib/room/names*.ts` |
| A setting | value: `web/src/lib/app/settings.ts`; page: `components/settings/settings-sections.tsx`; search: `lib/app/settings-index.ts` |
| Trays (sheets, popovers, the settings window) | `web/src/components/tray/` (`tray.open('name')`, steps in `steps.tsx` and `settings-steps.tsx`) |
| Recording, clips, Moments | `web/src/lib/clips/`, `web/src/pages/Moments.tsx` |
| CS2 connection, plans | `web/src/lib/game/`, `web/src/components/tactics/` |
| Phone deck | page: `web/src/deck/`; PC side: `web/src/lib/phone/` |
| Accounts, sync | `web/src/lib/account/`, `cloud/src/api/`, `cloud/src/hub.rs` |
| Texts | `t('English')` in the code, translations in `web/src/lib/i18n/ru.ts` and `uz.ts` |
| Colours, spacing, shared controls | `shared/tokens.json`, `web/src/ui/tokens.css`, `web/src/ui/kit.tsx`, `kit.css` |
| Server messages | see "Two servers" below |

How the parts fit together: `docs/architecture.md`.

## Commands

| Command | What |
|---|---|
| `make dev` | Hot reload plus a local server |
| `cd web && pnpm check` | Types, lint, unit tests. Takes seconds: run it after every change |
| `./scripts/e2e.sh chat fun` | Only these browser suites (`e2e/*.mjs`), built and served for you |
| `make e2e` | The everyday browser set. Takes minutes: once, before a deploy |
| `make check` | `pnpm check` plus the Go tests |
| `cd cloud && source ~/.cargo/env && cargo test` | The Worker's rules |
| `python3 scripts/i18n-check.py` | Texts missing in Russian or Uzbek |

Run the suite nearest to your change, not all of them. Measurements (delay, load, frames) are in `e2e/bench/` and `web/scripts/`.

## Conventions

- `foo-core.ts` is pure (no browser APIs, no React) and has a test in `web/tests/`. `foo.ts` beside it does the live part.
  Core files are run by plain Node, so they import each other with a relative path and the `.ts` ending.
- State lives in small stores (`lib/app/store.ts`) outside React. Components read them with `useStore(store, selector)`.
- Import across folders with `@/`, inside a folder with `./`.
- Load heavy screens with a typed `import()`: `import('x').then((m) => ({ default: m.Body }))`. Never look an export up by a string.
- Every visible text goes through `t()` and gets a Russian and an Uzbek translation.
- Each screen's CSS file has its own class prefix, named in its first comment.
- Saved settings: when a default changes, use a new `localStorage` key and read the old one (see `features-settings.ts`), because the
  whole object is saved on any change.

## Two servers

`cloud/` (Rust, Cloudflare Worker) is the live one. `server/` (Go) is for local runs, LAN hosting and the browser tests. They speak the
same protocol, so a change to a message touches four places: `web/src/lib/call/protocol.ts`, `cloud/src/core.rs`, `server/protocol.go`
(plus its handler) and `docs/protocol.md`. Accounts exist only in `cloud/`.

## Take care

- Do not run `scripts/build.sh` or `pnpm build` just to test: they overwrite `./callout` and `server/dist`. Use `pnpm check` or `scripts/e2e.sh`.
- Port 8080 may be a real call. Tests use other ports.
- Deploy only when the owner asks. The steps are in `cloud/README.md`.
- `web/public/sw.js` decides how updates reach players. Read `docs/service-worker.md` first and run `./scripts/e2e.sh shell` after.
