# Signaling protocol

JSON messages over the WebSocket at `/ws`. Types live in
[`server/protocol.go`](../server/protocol.go) and
[`web/src/lib/protocol.ts`](../web/src/lib/protocol.ts); change both together.

## Browser to server

| Message | Meaning |
|---|---|
| `{t:'join', space, name, password, muted, deafened, channel?, ptt?, away?, color?, glyph?}` | Enter a space. `channel` defaults to `lobby`. `color` is the colour the person would like; they get it when nobody in the space has it, else the lowest free one. `glyph` is the look they picked: one of `bolt moon flame leaf star crown ghost wave`, anything else is ignored. |
| `{t:'move', channel}` | Switch channel. |
| `{t:'create_channel', name}` | Create a channel and move into it. If the name exists, just move there. "Team 1" becomes `team-1` (the id is the name as a lower-case slug). |
| `{t:'signal', to, data}` | Pass WebRTC data to one person in the same channel. |
| `{t:'state', muted, deafened, ptt?, away?}` | Update what others see about me. |
| `{t:'chat', text}` | Send a text message to the whole space (all channels). Cut to 500 characters. |
| `{t:'sound', sound}` | Play a soundboard clip for everyone in my channel. Only the clip's id travels. |
| `{t:'ping'}` | Measure the round trip. |

## Server to browser

| Message | Meaning |
|---|---|
| `{t:'welcome', id, space, channel, locked, channels, iceServers, chat}` | The join worked. `chat` holds up to 50 recent messages, oldest first. |
| `{t:'space', channels}` | Full list of channels and people, sent whenever anything changes. |
| `{t:'moved', channel}` | Sent only to the person who moved. |
| `{t:'signal', from, data}` | WebRTC data from another person. The server passes `data` on unchanged. Besides WebRTC data it can carry the seat finder's row for friends in the same club: `{seat: {<id>: {db, fit, peak, secs, lagMs}}, gen: -1}` (`seats.ts`). |
| `{t:'chat', id, from, name, text, at}` | A text message, the sender's own included. `id` grows by one per space, `at` is unix ms. |
| `{t:'sound', from, sound}` | Play this clip now (sent to the sender too). |
| `{t:'error', code}` | `bad_request`, `bad_password`, `space_full`, `channel_full`, `already_joined` `too_many_channels` or `slow_down`. A phone can also get `deck_expired`, `deck_invalid` or `deck_full`. |
| `{t:'pong'}` | Reply to `ping`. |

`channels` is a list of `{id, name, peers}`, and each peer is
`{id, name, muted, deafened, ptt, away, color, glyph?}`. `glyph` is there only when the person chose one, wherever `color` is.

## Rules

- A new space starts with one channel, `lobby`. Every other channel is made by somebody with `create_channel`, so a room with one channel shows no channel control. A client that asks for a channel that does not exist (an old `team-1`, say) lands in the lobby.
- Limits: 10 people per channel, 40 per space, 12 channels per space, 24 characters per name.
- The first person to join sets the space's password, which may be empty.
- A made channel stays while its space has anybody in it, even when the channel itself is empty. When the space empties, they all go with it. Two cases keep a room from filling up with channels nobody uses:
  at the limit of 12 channels, a new name first drops the channels that are empty at that moment (never the lobby), and only then refuses with `too_many_channels`;
  a squad room, which is permanent, keeps its chat when it empties but only its lobby (so its made channels do not pile up). Squad rooms made before this change keep the channels they already had until they empty once.
- `color` indexes the teammate colors in [`shared/tokens.json`](../shared/tokens.json) (wrap around with modulo). It stays the same until the person leaves.
- Chat: bursts of 6, then one message a second. Soundboard: bursts of 3, then one every 2 s. Beyond that the sender gets `slow_down`.
- Soundboard: the ids, names and order are in [`shared/sounds/sounds.json`](../shared/sounds/sounds.json) (`ding` Nice, `airhorn` Horn, `rimshot` Drum roll, `boing` Ace, `sad-trombone`, `crickets` Clock, `fanfare` Cheer, `buzzer` Nope). The web app, the phone page and the desktop app all read that file. Unknown ids are ignored.
- Whoever enters a channel sends the offers. On a move, the mover closes its old connections first.

## Accounts, saved data and who is in a room (HTTP, Cloudflare Worker only)

All under `/api`, JSON in and out, errors `{"error": code}`. Every route that changes something checks `Origin` (403 `bad_origin`). The Go server has none of these:
`GET /api/config` is a 404 there, which is how the web app knows to hide accounts. The session is the cookie `callout_sid` (HttpOnly, SameSite=Lax, Secure over https).

| Route | Body, answer |
|---|---|
| `GET /config` | `{providers: {google, telegram, passkey, steam, test, password}}`; `password` is `true` on every Worker |
| `POST /auth/password/signup` | `{username, password, name?, keep}` gives `{user: {id, name, username}}` and a session. `400 bad_username`, `400 weak_password`, `409 username_taken`, `429 slow_down` |
| `POST /auth/password/login` | `{username, password, keep}` gives the same. `401 wrong_login` for a wrong password **and** for a name that does not exist (same body, about the same time), `429 slow_down` |
| `POST /auth/password/change` | `{password, current?, username?}` gives `{ok: true}` and signs every other device out (its account socket gets `signed_out`). A kept device (`keep: true`) may leave out `current`; a club session must send it (`400 current_required`, `401 wrong_login`). An account that has no password yet (it came from a provider) must also send `username` and must be on a kept device (`403 personal_device_only`). `400 bad_username`, `400 weak_password`, `409 username_taken` |
| `GET /me` | `{user: {id, name, invisible, hasFriendCode, color, glyph, username}, device}`; `username` is `null` without a password |
| `GET /data` | `{data: {rooms, places, prefs}, here}`; each value is `{v, at}` or `null`. `here` is an opaque id of the current network |
| `PUT /data/:key` | `{v, base}` (a client `at` is ignored) gives `{ok: true, at}`. `409 {error: "stale", v, at}` when the stored `at` is not `base` (`v` and `at` are `null` if nothing is stored). `404` for a key other than `rooms`, `places`, `prefs`; `400` unless `v` is an object or array; `413 too_big` over 12 kB of JSON; `429` for more than a burst of 20 writes |
| `GET /peek?rooms=a,b` | `{rooms: {a: {n, people: [{name, color, glyph?}], locked}}}` for up to 8 rooms and 8 people each. A room with a password gives `{n, locked: true}` and no people. A squad room (`sq-…`) is answered for its members only and left out otherwise. Public; an address may ask about 2 times a second (burst of 60) |

- `username`: 3 to 20 of `a-z 0-9 _`, stored lower case, case does not matter. `password`: 8 to 128 characters, not the username, not one repeated character, not one of the commonest. `keep: true` is a kept device (a year, sliding), `false` the 12-hour club session.
- Passwords are stored as argon2id (m=19456, t=2, p=1, random 16-byte salt) in `identities.data` with `provider = 'password'`. They are hashed and checked inside one Durable Object per username, not in the request. Wrong guesses are counted per name (8, then one more every 2 minutes, kept in that object's storage) and per address (30 at once, then one every 4 s); signing up is limited to 10 per address and 200 for everybody, then one per 30 s / 15 s.
- `data`: `rooms` and `places` are arrays whose items have `id` (rooms: `space`), `at` and, when deleted, `gone: true`; the client merges them item by item. The server stores one JSON document per key and only compares `base` with the stored `at` in one statement (`at` is the server clock in ms and always moves forward).
- `here` is the first 16 hex characters of SHA-256 over the user id and the network (the whole IPv4 address, or the /48 of an IPv6 address). It is computed per request, never logged and never stored.
- `peek` asks each room's Durable Object, which answers from its open sockets. It writes nothing and does not read storage for an empty room.

## Phone deck

A phone next to the monitor can show and control one PC client. The voice stays on the PC; the
phone never joins WebRTC. The server only pairs and relays, and phones are not room members: nobody
else sees them and they are not in any `space` snapshot. The Go server (`server/deck.go`) and the
Worker (`cloud/src/core/deck.rs`) behave the same way.

Pairing takes two steps, so a photographed or leaked QR code is worth little:

1. The PC sends `{t:'deck_open'}` (after `join`). The server answers `{t:'deck_ready', code, ttl}`.
   The `code` is 8 characters from `23456789abcdefghjkmnpqrstuvwxyz` (about 40 random bits), valid for `ttl`
   seconds (120) and usable once. A new `deck_open` replaces the old code. A PC may ask 5 times at once, then once a second.
2. The PC shows a QR code for `https://<host>/d/<space>/<code>`. The page opens `/ws?space=<space>&pair=<code>`.
   The server burns the code, makes a token (128 random bits, base64url, 22 characters) and sends
   `{t:'deck_hello', id, space, token}`. The phone keeps the token (`localStorage`), takes the code out of the address bar,
   and from then on reconnects with `/ws?space=<space>&deck=<token>`: no code needed. That `deck_hello` has no `token` field.
3. A phone that fails gets `{t:'error', code}` and the socket closes: `deck_expired` (code unknown, used, too old or from another
   space, all the same answer), `deck_invalid` (unknown or revoked token, or its PC is gone), `deck_full` (a PC has two phones; the code is not burned) or `slow_down`.
4. Guessing: every pairing attempt in a space, right or wrong, takes one of 8 slots that refill one per 3 seconds. With no slot
   left the answer is `slow_down` without looking at the code, so a throttled space does not even confirm a right guess. Token attempts are not limited (128 bits).
5. A token lives while the PC socket lives. `{t:'deck_close'}` (the PC's Disconnect) revokes every token and the pending code. A PC that
   leaves or drops does the same. Each paired phone gets `{t:'deck_bye', reason}` (`disconnected`, `pc_left`, or `replaced` when the same token is
   opened again) and is closed. The newest socket of a token wins.

| Direction | Message |
|---|---|
| PC to server | `{t:'deck_open'}`, `{t:'deck_close'}` |
| server to PC | `{t:'deck_ready', code, ttl}`, `{t:'deck_joined', phone, count}`, `{t:'deck_left', phone, count}` (`count` = phones connected now) |
| PC to phones | `{t:'deck_state', s}` full snapshot on change, `{t:'deck_levels', l, n}` speaking levels (small numeric array, at most 15 per second, the server drops anything above ~20 per second), `{t:'deck_chat', ...}` chat history. Relayed as sent. With `to: <phone id>` only that phone gets it (used to answer `deck_joined`). |
| phone to server | `{t:'deck_cmd', action, args}`, `{t:'ping'}` |
| server to PC | `{t:'deck_cmd', from, action, args}` |
| server to phone | `{t:'deck_hello', id, space, token?}` once paired, `{t:'deck_bye', reason}`, `{t:'pong'}` |

`action` is `[a-z][a-z0-9_]{0,31}`, `args` is any JSON up to 2 KB. A phone may send 10 commands at once, then 5 a second;
more gets `slow_down`. The server does not look inside `deck_state` or `args`: the PC decides what a command means
(`deck_host.ts`: `sync`, `mute`, `deafen`, `move`, `volume`, `local_mute`, `sound`, `chat`, `setting`). Anything else on a phone socket is ignored.
Every command goes through the same functions the PC's own buttons use, and nothing here touches the voice path.

The push-to-talk helper has its own small protocol, described in [its README](../ptt-helper/README.md).
