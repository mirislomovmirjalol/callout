# Architecture

`AGENTS.md` says where to find things. This page says how they work together.

| Folder | What it is | Runs on |
|---|---|---|
| `web/` | The app: captures, cleans up, sends and plays voice. React code, built with Preact. | Every player's browser |
| `web/fx/` | Voice changer and Replay audio in Rust, compiled to `web/public/worklets/fx.wasm` | The audio thread |
| `cloud/` | The live server: signaling, accounts, squads. Rust on a Cloudflare Worker. | Cloudflare |
| `server/` | The same signaling in Go, without accounts. One program that also serves the web app. | A host's computer, tests |
| `ptt-helper/` | Watches the push-to-talk key while a game has focus (Go) | A player's Windows PC |
| `desktop/` | Native app (Rust). Parked: it works, but gets no new features. | Windows, macOS |
| `shared/` | Design tokens and soundboard clips used by web and desktop | |
| `design/` | How screens look and behave | |

```
 browser A  <======= voice (WebRTC, peer to peer) =======>  browser B
     |                                                          |
     +---- WebSocket /ws ------> server <------- /ws -----------+
                        (who is here, offers, ICE, chat)
```

The server never carries voice, so its location does not affect delay. If two networks
cannot reach each other directly, a TURN relay carries the voice (see the README).

## Words used in the code

- **Space**: what `/r/<name>` opens, called a room on screen. Up to 40 people.
- **Channel**: a group inside a space. Up to 10 people, who all hear each other. People in different channels are not connected.
- **Mesh**: every person in a channel has one direct connection to every other person.
- **Gate**: decides from moment to moment whether your mic is sent.
- **Mic doctor**: the mic check. It listens for up to 5 seconds and picks the filter and gate. **Mic watch** keeps looking during the call.
- **Place**: sound settings remembered for one network, for example a club.
- **Voice positions / seats**: friends placed left or right by where they sit. Off by default.
- **Tray**: the one floating panel (sheet, popover or window) that every action opens.
- **Deck**: the phone page that controls and shows a PC's call.
- **Moments**: saved clips.

## Web app (`web/src/`)

| Folder | Job |
|---|---|
| `pages/` | Home, Lobby (join screen), Room, Moments and smaller pages |
| `components/room/`, `settings/`, `tray/`, `account/`, `tactics/`, `fun/`, `shell/` | UI by feature |
| `ui/` | Shared controls (`kit.tsx`), tokens, and one CSS file per screen in `ui/screens/` |
| `deck/` | The phone page, a separate entry (`web/deck.html`) with its own [README](../web/src/deck/README.md) |
| `overlay/` | Small floating window that shows who is talking |
| `hooks/` | React hooks |
| `lib/call/` | The call: session, signaling, mesh, peers, delay numbers |
| `lib/audio/` | Mic chain, playback, mic check, noise, positions, sounds, Replay |
| `lib/room/` | Names and links, chat, who is in a room, colours |
| `lib/clips/`, `lib/game/`, `lib/phone/`, `lib/account/`, `lib/i18n/` | Recording, CS2, the PC side of the deck, accounts, texts |
| `lib/app/` | Everything general: settings, stores, router, layout, motion, updates |

Read these first:

1. `lib/call/session.ts` runs the call: joining, moving, muting and reacting to the server. `session-state.ts` holds its types, stores and pure helpers.
2. `lib/call/signaling.ts` is the WebSocket with reconnect; `protocol.ts` has the message types.
3. `lib/call/mesh.ts` keeps one `peer.ts` link per person.
4. `lib/audio/audio.ts` builds the mic chain; `playback.ts` plays the other people.
5. `lib/app/settings.ts` is saved in the browser. `session.ts` listens to it and applies changes to the live call.

State lives in small stores (`lib/app/store.ts`) outside React. Mic level has its own store, so a
moving meter does not re-render the page.

### What loads when

Home must open fast, so the call code (`session.ts` and what it imports) is a separate download that `lib/call/join.ts` starts when the
page is idle. Do not import `session.ts` from Home or the shell. `vite.config.ts` decides what goes in the first files.

### What happens to your voice

```
mic -> noise suppression -> voice filter -> gate -> makeup gain -> limiter -> WebRTC
       (RNNoise / GTCRN)                  (gate.js)
```

A friend's voice plays through a plain `<audio>` element, the fastest way. It takes the slower Web Audio path only when it is boosted
above 100 % or placed left or right.

Two PCs on one local network also send the voice as plain sound, over a data channel of the same connection (`lib/call/lane.ts`). It skips
Opus and Chrome's receive buffer. The normal path keeps running and takes over when the lane is not clean or not faster.

Every step adds delay, so measure before adding buffering. `stats.ts` estimates the delay for
each person and the app shows it.

### Who calls whom

The person entering a channel sends offers to everyone already there. People who stay never
start, so two browsers cannot call each other at the same time.

## Servers

Messages: [protocol.md](protocol.md). Both servers follow the same rules.

- **`cloud/`**: `src/core.rs` holds the rules (pure, unit-tested), `src/space.rs` is one Durable Object per space, `src/api/` is the HTTP API,
  `src/hub.rs` the live side of accounts. More in [cloud/README.md](../cloud/README.md).
- **`server/`**: `hub.go` handles messages, `space.go` holds spaces and channels, `client.go` is one socket, `chat.go` chat and sounds,
  `deck.go` the phone deck, `roomnames.go` word links, `web.go` the embedded web app. One mutex, `hub.mu`, guards all spaces. It is never held
  during network I/O: messages go into a queue per client, and a client that cannot keep up is disconnected.

## Build of the Go program

`make build` runs three steps, in this order:

1. `ptt-helper/` becomes `callout-ptt.exe`, copied to `web/public/download/`.
2. `web/` is built into `server/dist/`.
3. `server/` embeds `server/dist/` and becomes a single binary, `./callout`.

`server/dist/.gitkeep` lets the server compile before the web app is built. Vite empties that
folder on every build and restores the file from `web/public/.gitkeep`, so keep both.
