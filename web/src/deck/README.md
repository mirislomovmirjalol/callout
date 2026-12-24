# Callout Deck

The phone page that controls and shows one PC's voice session. The PC shows a QR code, the iPhone scans it, and
`/d/<space>` opens. The phone carries no audio: every control is a command to the PC (`lib/phone/deck-host.ts` applies it with the
same functions the PC's buttons use), and everything on screen is the PC's own state coming back. Protocol and pairing rules:
[docs/protocol.md](../../../docs/protocol.md#phone-deck).

## The phone page (this folder)

It loads as its own entry (`web/deck.html` -> `main.tsx`), so the main app's code is not in it.

| File | What |
|---|---|
| `main.tsx`, `DeckApp.tsx` | Entry, tabs, gone and reconnecting states, keyboard handling |
| `RoomPanel`, `ChatPanel`, `SoundsPanel`, `AudioPanel`, `GamePanel`, `PlanPanel`, `MomentsPanel`, `MorePanel` | One per tab or page |
| `DeathReplay.tsx`, `death-buffer.ts` | The replay of your death from the live video |
| `game-core.ts`, `SquadMap.tsx`, `Lineups.tsx`, `maps/` | The Game tab's rules, map and lineups |
| `client.ts`, `transport.ts` | Pairing, the token, reconnect, commands |
| `ui.tsx`, `icons.tsx`, `util.ts`, `wake.ts` | Circle, slider, sheet; icons; colours; Wake Lock |
| `deck.css`, `game.css`, `media.css` | Styles, built on `ui/` (tokens, kit, frame) |
| `PairPanel.tsx`, `pair.css` | **PC side:** QR, code, connected phone, Disconnect. Shown by the `phone` tray step |

## The PC side (`lib/phone/`)

| File | What |
|---|---|
| `deck-host.ts` | Snapshots of the call for the phone, and the phone's commands |
| `deck-wire.ts` | The list of phones and the one way out to them |
| `deck-clips.ts` | Sending clips and the Moments list |
| `deck-rtc.ts` | Live video to the phone |
| `deck-local.ts` | The deck in another tab of the same browser |
| `deck-protocol.ts` | The message types both sides share |

## Running it

```sh
make dev                  # /d/<space>/<code> is rewritten to deck.html by a small plugin in vite.config.ts
./scripts/e2e.sh deck     # SHOTS=/tmp/callout-shots/deck also saves phone screenshots
```

The Go server serves `/d/*` from `deck.html` (`server/web.go`), the Worker from the `/deck` asset (`cloud/src/lib.rs`).
The page sets `referrer: no-referrer` and removes the used code from the address bar as soon as it is paired.
