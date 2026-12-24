# One room

Callout is used by one crew, in one room, with one or two channels. This release is built around that. It keeps the
look, colours, type and motion of [SPEC.md](SPEC.md) (Benji Taylor's style: plain ground, vivid objects, one tray,
things travel) and replaces its **Screens** section. Where the two differ, this file wins.

The main problem has not changed, and wins every argument: your voice reaches your teammates fast, only your voice is
heard, nothing is installed. Nothing here may add delay to the voice path.

## Principles
1. **One tap to talk.** Open the app, tap your room, you are in. Everything else is second.
2. **Show a thing only when it exists.** One channel: no channel control. One room: no room list. No friends: no row.
3. **Your things follow you.** Rooms, sound places, name and look come with your account to any club PC.
4. **Fit the space, not the device.** Layout comes from width, height and input, never from a device name.

## Layout modes
`lib/app/layout.ts` is the one source. It sets `data-layout` and `data-input` on `<html>`, before first paint by a small inline
script in index.html and then on every resize. CSS selects on those attributes. No other width media queries for layout, no
`innerWidth >= 900` checks in components: use `useLayout()` / `layout()`.

| `data-layout` | When | Where you meet it |
|---|---|---|
| `side` | height < 480 and width >= 480 | phone on its side, closed iPhone Duo on its side (594x368) |
| `compact` | width < 600 | iPhones, closed Duo (382x580), Duo split view (385x571) |
| `wide` | width >= 900 | open Duo (951x585), iPad on its side, laptops, monitors |
| `regular` | the rest | open Duo turned upright (669x867), iPad upright |

`data-input` is `mouse` when `(hover: hover) and (pointer: fine)`, else `touch`. Popovers, hover labels and key hints need
`mouse`. While a text field has focus and only the height shrank (a keyboard), keep the mode you had.

Safe areas: `:root { --safe-t: env(safe-area-inset-top, 0px); --safe-r: ...; --safe-b: ...; --safe-l: ... }`. Every element at
an edge uses `max(its own margin, var(--safe-x))` for **each side on its own**: on the Duo they are not symmetric. Tests fake
insets by overriding these variables. Use `100dvh`/the fixed `#app`, never `100vh`. The page itself never scrolls or
rubber-bands; only lists do.

Opening or closing the Duo is just a resize: the call, the tray, scroll positions and typed text must survive it, and nothing
may jump. Switch layout without animation, keep React trees mounted across modes where it holds state (chat draft, people).

Fold: in `wide` under 1100 px the two panes are equal and the gutter is centred, so the crease falls in the gutter. As
progressive enhancement only: `@media (horizontal-viewport-segments: 2)` puts a centred tray in the right segment, and
`@media (vertical-viewport-segments: 2)` keeps people in the top segment and the controls in the bottom one.

## Screens

### Home
Two blocks: **A** the room, **B** the rest. `compact` and `regular` stack them in one column (compact: full width with 20 px
sides; regular: 560 px, centred). `side` and `wide` put them side by side, equal widths, 32 px gutter (wide: at most 1040 px in total, vertically centred).

Top bar (above both): your circle (32) and your name, editable in place; on the right a quiet "Sign in" pill when signed out and
accounts exist, then the settings button. When signed in the circle opens Account.

**A, the room card.** Your last room, as one large solid card in its colour, radius 32. Height: compact `clamp(190px, 36dvh, 300px)`,
regular 300, wide and side fill the pane (wide at most 460). Glyph 32 top left. People inside now, top right, as 36 px overlapped circles (max 4,
then "+2"). Bottom left: name 28/600 and one line of status 16 at 72% white: "Gʻayrat and Malika are in", "4 people are in",
"Nobody is in yet". Bottom right: a white pill, 48 high, "Join". The whole card is one button; the pill is its visual. The
card travels into the room header exactly as today (`captureCard`, `flyIn`, `flyOut`, `.rcard`, `data-space` keep working).

**B.** In this order, each only when it has something to show:
- Other rooms: rows 64 high in tile colour, a 40 px rounded square in the room's colour with its glyph, name 16/500, status 14. Tap joins. Hover shows a remove button; on touch, hold to remove. Squads are rooms like any other, their row or card opens settings from the same spot.
- People: friends who are online, as 56 px circles in one scrolling row. Hidden when nobody is online.
- Two quiet pills side by side: "New room", "Join with a link".
- iPhone Safari, not yet on the Home Screen: one quiet dismissable row "Put Callout on your Home Screen" that opens a tray with the two steps (Share, then Add to Home Screen), drawn, not described at length.

**First visit** (no rooms): block A is your own circle, 112 px, with a name field under it (20/600, centred, placeholder "Your name");
B is the main button "Start a room", the quiet button "I have a link", and a text button "Sign in" if accounts exist. Vertically centred, no card, no slogans.

Live status comes from `GET /api/peek` (below), polled every 12 s while Home is visible and at once on focus. Without that API (the Go server) the line shows when you were last there.

### Invite link (`/r/<room>` before joining)
Same two blocks. A is the room card with who is inside. B is the name field (only when you have no name; otherwise "Joining as Jalol" with a quiet "Change") and
the main button "Join". If the room needs a password the field appears after the server says so. The password-setting link, the microphone row and the app links go away. Errors stay as they are, in plain words.

### Room
A grid, not absolute layers: the dock has its own track, so it can never cover people.
- `compact`, `regular`: header / people (takes what is left) / dock.
- `wide`: the same on the left; the side panel on the right. Under 1100 px wide: equal panes. From 1100: the panel is 360.
- `side`: header as a tall card on the leading edge (200 to 260 wide, full height) / people / dock as a vertical column on the trailing edge.

**Header** 128 high (96 when the window is under 620 high, 148 in regular and wide): glyph, name, voice line, "Invite". One channel: the sub line is "3 here", a button that opens Channels. Two or more: the channels are pills on the card, in every layout, and one tap moves you.

**People** are sized to fit. Given the box and the count, pick the columns and the largest circle so that every row fits with its name; rows stay balanced (4 is 2 and 2). Limits: 56 at least; at most 132 compact, 150 side, 168 regular and wide. Only if 56 does not fit does the people area scroll. The gap scales with the circle (about a third, 16 to 48).

**Alone**: under your circle, "Just you for now" and the button "Invite friends".

**Dock**: mic, deafen, sounds, chat, settings, leave. 48 px buttons (44 when the dock would not fit), mic first. There is no rail any more: settings live here, rooms live on Home.

**Side panel** (`wide`): one card with a two-way switch, Chat and Sounds. Open by default, and **it can always be closed**, at every width (today the desktop chat cannot: that is a bug to fix): its close button, the dock button of the tab that is showing, and Escape while the focus is inside. Closed or open is remembered, and when closed the room takes the whole width. The dock's chat and sounds buttons switch it; in the other layouts they open trays. Same keys as today (C, S, T, Enter).

Screen stays awake during a call on touch devices (Screen Wake Lock, re-acquired on return).

### Trays
- The header (title and close) is 68 px and fixed. Content starts below it and **never touches the title**: at least 14 px between the title's line and anything that scrolls, at every scroll position. Content fades out over the top 16 px when scrolled and over the bottom 24 px while there is more (mask on the scroller). At the end of the content there are 24 px, plus the safe area where the tray sits at the edge.
- `touch`: a sheet at the bottom, `min(460px, 100% - 20px)` wide, centred, drag down to close (from anywhere when the content is at its top; content that scrolls must still scroll with native momentum). `side`: the same, up to 8 px from the top edge.
- `mouse`: centred card above the dock, 420 wide; the person tray is a popover beside its circle. A tray or popover is always fully on screen, 16 px from every edge, and re-fits when the window changes.
- Max height is what is visible, keyboard included.

### New room
One step: live card preview on top, name field filled with "<Name>'s room", glyphs and colours, "Create". The room id is the name as a slug plus a random end that starts with a digit (`evening-squad-7kx3`), so nobody lands in a stranger's room by using the same name. `spaceTitle` hides that end. Signed in: one toggle, "Members only" ("Only people you invite. Keeps its chat."), which makes it a squad.

### Settings
Six rows at most, then details one level down:
1. **Account** (or "Sign in").
2. **Sound**, value is the current place.
3. **Alerts**: sound cues, voice assistant.
4. **Phone remote** (`mouse` only).
5. **Appearance**: System, Light, Dark as a switch in the row itself.
6. **More**: Shortcuts, Overlay, Voice positions, Voice lab, Vibration, Desktop app.

**Sound**, top to bottom: places as tiles (below); "Check my mic"; Microphone and Headphones rows showing the chosen device; Talk with (Voice, Push to talk, Open mic) as a switch, with the push-to-talk key under it when chosen; "Fine-tune" for noise, gate, mic volume and the rest.

### Sound places
A place is a saved set of sound settings with a name: "Home", "Arena club". Ready-made ones to start from: **Quiet room** (AI noise filter, gate -50), **Loud club** (Max filter, gate -38), **Least delay** (browser filter, instant gate). Tap a tile to use it. "Save this place" keeps the current settings under a name; after a change the current place offers "Update". Hold or the small menu: rename, delete.
- The mic check ends with "Save this place" and a name field, so the good result is kept.
- Signed in, places are on the account. The server tells the page an opaque id of the current network (`here`); a place remembers it. Next time you sign in at that club, its settings are applied and a notice says "Sound set for Arena club".
- The "Loud room?" nudge shows only while there is no place for where you are, and once dismissed it stays away.

### Sign in
Username and password, and a QR for club PCs. One tray: Username, Password, "Sign in", and "Create an account" below, which swaps the same tray to Create (username, password, "Create account"). With `mouse`: a toggle "Keep me signed in", off, hint "Leave off at a club", and a row "Use my phone instead" that shows the QR. With `touch`: always kept. Under Create: "No email needed. If you forget it, a phone that is signed in can set a new one." Use real form semantics so iCloud Keychain and Chrome save and fill it (`autocomplete="username"`, `current-password`, `new-password`). Other providers show above the fields only when the server has them.
Signing out of a club PC also forgets its rooms, places and name.

**Account**: your circle, name and look; Friends; Devices; Password; Sign out.

## Install to the Home Screen
Standalone must feel like an app: no page bounce, no text selection or callouts on controls, no tap flash, inputs at 16 px or more, launch images for every iPhone (the Duo has two: 466x678 at 3x, and 669x951 at 3x), correct status bar in both themes, safe areas on all four sides, `manifest` id, scope, start_url, background and theme colours. First run inside the Home Screen app may have empty storage: that is the normal first visit, and "Sign in" brings everything back.

## Server contract
All under `/api`, JSON, errors `{"error": code}`, `Origin` checked on every change. Cookie session as today.

```
GET  /config                  providers.password = true
POST /auth/password/signup    { username, password, name?, keep } -> { user: { id, name, username } }
                              400 bad_username | 400 weak_password | 409 username_taken | 429 slow_down
POST /auth/password/login     { username, password, keep } -> same; 401 wrong_login (same answer and similar time for an unknown name)
POST /auth/password/change    { password, current? } -> { ok }; a kept device may omit `current`; signs out every other device
GET  /me                      user also has username (or null)
GET  /data                    { data: { rooms, places, prefs }, here }   each value { v, at } or null
PUT  /data/:key               { v, at, base } -> { ok, at }; 409 { error: "stale", v, at } when the stored `at` is not `base`
GET  /peek?rooms=a,b          { rooms: { a: { n, people: [{ name, color }], locked } } }   max 8 rooms, 8 people each
```
- `username`: 3 to 20 of `a-z 0-9 _`, stored lower case, case does not matter. Separate from the display name. `password`: 8 to 128 characters. `keep: true` is a kept device (a year, sliding), else the 12-hour club session.
- Passwords: argon2id (m=19456, t=2, p=1), 16-byte random salt, PHC string in `identities.data` with `provider = 'password'`. Hashing runs inside the Hub Durable Object, not in the Worker's request, because of its CPU limit. Limits per name and per IP.
- `key` is one of `rooms`, `places`, `prefs`; `v` at most 12 kB. `rooms` and `places` are arrays of items with `id` (rooms: `space`), `at` and, when deleted, `gone: true`; the client merges item by item, newest `at` wins, and drops tombstones after 90 days.
- `here` is the first 16 hex of SHA-256 over the user id and the network (IPv4 address, IPv6 /48). It is never logged or stored by the server on its own.
- `peek`: locked rooms give only `n`. Squad rooms answer only to members. Limited per IP.
- New rooms start with one channel, Lobby, on both servers. Joining may carry `glyph`; members carry it back, so others see the glyph you chose.

## Fun audio (Rust to WebAssembly)
One small Rust crate, `web/fx/`, no_std, no allocation while running, compiled to `web/public/worklets/fx.wasm` (committed, with a build script) and run
inside AudioWorklets. Nothing of it loads until it is used.

**Voice changer.** Off by default and then not in the audio graph at all. Voices: Normal, Deep, High, Giant, Radio, Robot. One worklet after the gate, only on
what you send. Radio and Robot add no delay; the pitch voices add at most 20 ms and the picker says so. It is a row of round
tiles at the top of Sounds ("Your voice"). Others hear it; picking one plays a one-second sample of your own voice back to you only if that is cheap, otherwise Voice lab does it. Leaving the room turns it back to Normal.

**Replay.** Somebody said something worth hearing again: the "Replay" tile, first in Sounds, key R. Everyone in the channel hears the last 8 seconds of *talking*
(silence is skipped, edges are faded) once more. No audio is sent: each browser keeps the last 20 seconds of its own room in memory,
in a ring buffer in the worklet, and the server only relays "replay", with who pressed it, under the soundboard's rate limit. The buffer dies with the call, is never stored or
uploaded, and does not include anyone you muted. The listening tap is beside the playback path, never in it, so voices keep their delay. A notice says "Gʻayrat replayed that". It obeys the sounds volume and "Mute their sounds".

## Out
The rail, the two-step new room, the Rooms grid, setting a password on a room, "Open in app" links on every page (they move to More), Team 1 / Team 2 / AFK made in advance.

## Done means
Every screen checked at: 375x667, 402x874, 440x956, 874x402, 382x580, 594x368, 669x867, 951x585, 385x571, 820x1180, 1180x820, 1280x720, 1728x1000, light and dark, touch and mouse, and with insets of 62/0/34/0, 0/62/21/62 and 0/84/20/0. In each: nothing overlaps the dock, nothing is cut off, every tray is fully visible, the title gap holds while scrolled, touch targets are 44 px.
