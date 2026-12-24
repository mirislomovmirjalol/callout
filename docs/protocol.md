# Signaling protocol

JSON messages over the WebSocket at `/ws`. Types live in
[`server/protocol.go`](../server/protocol.go) and
[`web/src/lib/call/protocol.ts`](../web/src/lib/call/protocol.ts); change both together.

## Browser to server

| Message | Meaning |
|---|---|
| `{t:'join', space, name, password, muted, deafened, channel?, ptt?, away?, color?, glyph?}` | Enter a space. `channel` defaults to `lobby`. `color` is the colour the person would like; they get it when nobody in the space has it, else the lowest free one. `glyph` is the look they picked: one of `bolt moon flame leaf star crown ghost wave`, anything else is ignored. |
| `{t:'move', channel}` | Switch channel. |
| `{t:'create_channel', name}` | Create a channel and move into it. If the name exists, just move there. "Team 1" becomes `team-1` (the id is the name as a lower-case slug). |
| `{t:'signal', to, data}` | Pass WebRTC data to one person in the same channel. |
| `{t:'state', muted, deafened, ptt?, away?}` | Update what others see about me. |
| `{t:'chat', text, cid?, kind?, d?}` | Send a message to the whole space (all channels). `text` is cut to 500 characters. `cid` (1 to 36 of `A-Z a-z 0-9 -`) is the sender's own id for it. `kind` and `d` make it a chat tool, see [Chat tools](#chat-tools). |
| `{t:'vote', d:{poll, option}}` | Vote in the poll with chat id `poll`: `option` 0 (eco) or 1 (force). |
| `{t:'sound', sound}` | Play a soundboard clip for everyone in my channel. Only the clip's id travels. |
| `{t:'ping'}` | Measure the round trip. |

## Server to browser

| Message | Meaning |
|---|---|
| `{t:'welcome', id, space, channel, locked, channels, iceServers, chat}` | The join worked. `chat` holds up to 50 recent messages, oldest first. |
| `{t:'space', channels}` | Full list of channels and people, sent whenever anything changes. |
| `{t:'moved', channel}` | Sent only to the person who moved. |
| `{t:'signal', from, data}` | WebRTC data from another person. The server passes `data` on unchanged. Besides WebRTC data it can carry the seat finder's row for friends in the same club: `{seat: {<id>: {db, fit, peak, secs, lagMs}}, gen: -1}` (`seats.ts`). |
| `{t:'chat', id, from, name, text, at, cid?, kind?, d?}` | A message, the sender's own included. `id` grows by one per space, `at` is unix ms. `cid` is the sender's, unchanged. |
| `{t:'poll', id, votes, left}` | The votes of poll `id` after a change: `votes` is `[eco, force]`, each a list of `{id, name, color}`; `left` is ms until it closes. |
| `{t:'sound', from, sound}` | Play this clip now (sent to the sender too). |
| `{t:'error', code}` | `bad_request`, `bad_password`, `space_full`, `channel_full`, `already_joined` `too_many_channels` or `slow_down`. A refused `chat` that had a `cid` gets it back: `{t:'error', code, cid}`. A phone can also get `deck_expired`, `deck_invalid` or `deck_full`. |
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

## Chat tools

Both servers (`server/chat.go`, `cloud/src/core.rs`) keep these in the chat history like any message, so a late joiner sees them as lines. They check the kind and the payload and never pick a result: the sender does.

| `kind` | Sent `d` | Stored and relayed `d` |
|---|---|---|
| `word` | `{word, to}`: `word` is `ns nt gg wp ty clutch`, `to` a person's id in the space | `{word, to, toName, toColor}` |
| `pick` | `{to}`: the person the sender picked | `{to, toName, toColor}` |
| `coin` | `{side}`: `CT` or `T` | the same |
| `replay` | `{secs}`: 1 to 10 | the same |
| `poll` | nothing | `{votes: [[], []], until, left}` |

- **Plain text.** Every one of them also has a readable `text` ("to Malika: ns"), in the sender's language. A client that has not reloaded, the phone deck and the desktop app show that line.
- **Sending once.** The server echoes `cid`. A `chat` whose `cid` and name are already in the history is answered to the sender only, with the stored message, so a retry never makes a second one. A client that sends no `cid` works as before.
- **Polls.** One open poll per space (`slow_down` otherwise), 15 s long. `until` is the server's clock; clients use `left` (ms left when the frame was sent) and close it themselves. A vote up to 1.5 s late still counts. One vote per person, and it can be changed.
- **Limits.** Chat tools and votes use the chat's allowance (bursts of 6, then one a second).
- **Old history.** `cid`, `kind` and `d` may be missing on any line.

## Accounts, saved data and who is in a room (HTTP, Cloudflare Worker only)

All under `/api`, JSON in and out, errors `{"error": code}`. Every route that changes something checks `Origin` (403 `bad_origin`). The Go server has none of these except the room names (next section):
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

## Room names (word links)

A room can be said aloud and typed by a word instead of a code: `billz`, `squad-of-tash`. Its short link is `https://<host>/billz`;
the page looks the name up and replaces itself with `/r/<id>`. Old `/r/<id>` links, saved rooms, squad (`/q`, `/s`, `/f`) and friend
links keep working, and so do the old six-digit codes (`POST /api/code`, `GET /api/code/:code`, Worker only; the app no longer shows them
but the join field still reads them). **Both servers** answer these routes with the same bodies (the Worker in `cloud/src/api/names.rs`
on D1, the Go server in `server/roomnames.go` in memory):

| Route | Body, answer |
|---|---|
| `POST /api/name` | `{room, want: [name, …]}` gives `{name}`. A room that has a name keeps it and it is extended 24 hours. A room with none gets the first free name of `want` (at most 8 are tried). `409 taken` when all are taken, `400 bad_name` when none is a valid name, `400 bad_request` for a bad room (squad `sq-…` and solo rooms get no name) |
| `PUT /api/name` | `{room, name}` gives `{name}`: the room takes this name and gives up its old one. `409 taken`, `400 bad_name` |
| `GET /api/name/:name` | `{room}`, or `404 not_found` for a name nobody has (or one that expired) |

- **A name** is lower case letters and single hyphens, 3 to 30 characters, **no digits**, not reserved. Digits stay for room ids (`billz-7kxm`) and the old codes, so what a person types is never two things at once. The app turns what people type ("Squad of Tash", "Билз") into a name with `slugify` (Cyrillic becomes Uzbek Latin).
- **Which name a room gets.** The app asks with `want`: the room's own name ("squad-of-tash-7kxm" is `squad-of-tash`); then that name with a CS2 word (`squad-of-tash-smoke`); then two easy words (`flash-wolf`, `mirage-fox`, `awp-eagle`) from short lists of map names, CS2 words and animals. The servers know none of these lists; they only check the shape and claim the first free one.
- **Who owns a name.** The room, while it is in use, and for 24 hours after. The app asks again when somebody arrives and every 3 hours while somebody is in the room; every ask extends the name to 24 hours from then. A name that was not asked for in 24 hours is free for anybody. A name changes hands only that way: nobody can take a name that a room still owns.
- **What a name does not protect.** A plain room has no host or account, and its id is the only key. Anybody who knows a room's id can change its name (`PUT`); that is a nuisance, not a way in, because a room with a password still asks for it. And anybody who guesses a name reaches the room's page, as with a code: a room that must stay closed needs its password (set it when joining, send it separately; the invite card says so). Lookups are limited per visitor (burst of 20, then one every 2 s, the same bucket as code lookups, so mixing digits and words gains nothing); a club shares one address, so the burst is generous.
- **Reserved names.** `/<name>` is a path on the site, so a name can never be a page or a file: `download`, `moments`, `deck`, `deck-tab`, `d`, `r`, `q`, `s`, `f`, `j`, `api`, `assets`, `worklets`, `fonts`, `icons`, `radar`, `splash`, `sw`, `manifest`, `favicon`, `og`, `healthz`, `index`, `live`, `settings`, `plans`, `clips`, `ws`, and a few words kept for later (`admin`, `app`, `help`, `home`, `join`, `login`, `new`, `privacy`, `room`, `terms`). The list is in three files that a test (`web/tests/names.test.ts`) keeps equal: `web/src/lib/room/names-core.ts`, `cloud/src/api/names.rs`, `server/roomnames.go`. The same test fails when a new file appears in `web/public` or a new top-level page without a reserved name. The short link needs no server routing: both servers already send any unknown path to the web app, which does the lookup.
- **Why `/<name>` and not `/j/<name>`.** It is shorter to say and to type, names have no digits or dots so they cannot be files, and the web app already owns every other path. If a path is ever added, it goes on the reserved list first.
- The QR code and the share button use `/r/<id>` (it never changes); the name is for saying and typing. D1: `room_names (name PK, room UNIQUE, expires_at)`, migration `0007_room_names.sql`; expired rows are removed on every write.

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
