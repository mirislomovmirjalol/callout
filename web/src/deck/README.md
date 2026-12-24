# Callout Deck

The phone page that controls and shows one PC's voice session. The PC shows a QR code, the iPhone scans it, and
`/d/<space>` opens. The phone carries no audio: every control is a command to the PC (`lib/phone/deck-host.ts` applies it with the
same functions the PC's buttons use), and everything on screen is the PC's own state coming back. Protocol and pairing rules:
[docs/protocol.md](../../../docs/protocol.md#phone-deck).

## What is where

Everything for the phone page is in this folder and loads as its own entry (`web/deck.html` -> `src/deck/main.tsx`), so the
main app's code and styles are not in it and it can be restyled or merged on its own.

| File | What |
|---|---|
| `main.tsx`, `DeckApp.tsx` | Entry, tabs, gone / reconnecting states, keyboard handling |
| `RoomPanel.tsx`, `ChatPanel.tsx`, `SoundsPanel.tsx`, `AudioPanel.tsx`, `AlertsPanel.tsx` | The five tabs |
| `client.ts` | The phone's socket: pairing, token in `localStorage`, reconnect, commands |
| `ui.tsx`, `icons.tsx`, `spring.ts`, `util.ts`, `wake.ts` | Circle, slider, sheet; icons; spring; colours; Wake Lock |
| `deck.css`, `game.css`, `media.css` | Phone page styles: the shell and small tabs, the Game tab and map, video and Moments. Built on `ui/` (tokens, kit, frame) |
| `PairPanel.tsx`, `pair.css` | **PC side:** QR, code, connected phone, Disconnect. Self-contained. |
| `PairTray.tsx` | A ready-made tray for it: `openPairTray()` |

Outside this folder: `lib/phone/deck-host.ts` and `lib/phone/deck-protocol.ts` (the PC end, no UI), and three small hooks in `lib/call/session.ts`
(`sendDeck`, `setDeckHandler`, plus the master volume factor in the playback gain). Servers: `server/deck.go`, `cloud/src/core/deck.rs`.

## Adding the PairPanel to the redesign as a tray step

`PairPanel` renders only content (title, QR, phone rows). It is built from the kit and the tokens
(`ui/kit.css`, `ui/tokens.css`), with its few own styles in `pair.css` (prefix `dk-pair`). It does not draw a scrim, a close button of its own (pass `onClose` to get one) or any
global style, and it asks the server for a code while mounted and lets it expire when unmounted.

1. Make the step lazy and render it where the tray puts its steps (for example next to the Invite step):

```tsx
const PairPanel = lazy(() => import('@/deck/PairPanel').then((m) => ({ default: m.PairPanel })))

{step === 'phone' && (
  <Suspense fallback={null}>
    <PairPanel />
  </Suspense>
)}
```

2. Add the entry that opens it, with the same tile row as the other steps, in the room's tray (or the settings tray):

```tsx
<button type="button" className="row" onClick={() => setStep('phone')}>
  <Smartphone /> Phone deck
</button>
```

3. Nothing else: no provider, no store to register. `PairPanel` reads `deckStore` from `lib/phone/deck-host.ts` itself, which is already
   loaded by `lib/call/session.ts`. To open the existing ready-made tray instead of a step, call
   `import('@/deck/PairTray').then((m) => m.openPairTray())` (this is what the current room header button does).

The only place the present UI knows about the deck is one button in `components/RoomHeader.tsx` (`Smartphone`, calls
`openPairTray`); remove it when the step above exists.

## Running it

```sh
cd web && pnpm dev            # /d/<space>/<code> is rewritten to deck.html by a small plugin in vite.config.ts
node e2e/deck.mjs             # BASE_URL=... SHOTS=/tmp/callout-shots/deck for phone screenshots
```

The Go server serves `/d/*` from `deck.html` (`server/web.go`), the Worker from the `/deck` asset (`cloud/src/lib.rs`).
The page sets `referrer: no-referrer` and removes the used code from the address bar as soon as it is paired.
