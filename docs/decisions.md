# Decisions

What we chose, why, and what it costs us. If you want to change one of these, check first
whether its reason still holds.

## Product

### Run in the browser

- **Why:** club PCs do not let you install programs, and a link is the easiest way to invite someone.
- **Cost:** slightly more delay than a native app, and no push-to-talk inside a game without a helper.
- **Instead of:** a desktop app. It could be faster, but would not run where we need it.

### Accounts are optional, and only on the Cloudflare Worker

- **Why:** a link and a nickname are enough for a night, so guests always join with just a name. An account adds what a link cannot: squads that stay (with members and chat), friends and who is online, and signing a club PC in by scanning a QR with your phone.
- **Cost:** a D1 database and an extra surface to secure. The Go server has none of it; the web app hides every account control when `/api/config` is missing. Without an account nothing proves who someone is, and volume settings are tied to the nickname. See `cloud/README.md`.

### Voice activation by default, push-to-talk optional

- **Why:** voice activation works on any PC. Push-to-talk in a game needs the helper, which a club may block.
- **Cost:** the gate has to be set well, which is why Club check is part of the first setup.

### Show the delay and the route

- **Why:** "it feels slow" cannot be fixed, but "58 ms in the buffer" can. A screenshot of these numbers is how we found our biggest delay problem.
- **Cost:** it is an estimate. It cannot include the other person's microphone and processing.

### The overlay is a browser window, not part of the game

- **Why:** drawing inside the game means injecting code into it, which is an anti-cheat risk. A browser cannot do it anyway.
- **Cost:** CS2 must run in Fullscreen Windowed mode, and it needs Chrome or Edge on a computer.

## Network

### Voice goes directly between players

- **Why:** it is the shortest path, and the host does not need a fast connection or a rented server.
- **Cost:** you send your voice once to each person in the channel. That is fine for 10 people but not for 50, which is why channels are limited to 10.
- **Instead of:** a central voice server, which would add a stop on the way and need good hosting.

### The host's own computer is the server

- **Why:** we had no rented server. Since no voice passes through it, an ordinary computer is enough.
- **Cost:** it must stay on, or nobody new can join.

### A Cloudflare tunnel provides the link

- **Why:** browsers allow the microphone only on secure (HTTPS) pages. The tunnel gives us that for free, without router setup.
- **Cost:** the free address changes on every restart.

### The person who enters a channel starts the connections

- **Why:** if both sides could start, they might call each other at the same moment and clash. One clear rule avoids that.

## Sound

### AI noise filter (RNNoise) by default

- **Why:** it runs on the player's own device and adds about 19 ms. The stronger option, Max (GTCRN), adds about 32 ms.
- **Cost:** 19 ms is still a lot. Browser and Off add no delay of ours, so players can choose those.
- **May change:** one test showed Max removing far more keyboard noise. See [problem 6](problems.md#6-noise-filters-sound-the-same).

### Our own voice gate

- **Why:** callouts are short, like "flash!", so the first syllable must not be cut. The gate looks 5 ms ahead and opens in about 2 ms. It runs on the browser's audio thread, so it keeps working when the tab is in the background.
- **Cost:** 5 ms of delay. "Instant gate" in settings removes it, but may clip the start of a word.

### Browser automatic gain off, our own mic volume on

- **Why:** the browser raises every voice it hears, including your neighbors'. Ours learns only from your speech while the gate is open.
- **Cost:** it needs a few seconds of speech to settle.

### Volume above 100% uses a slower path

- **Why:** the browser's direct playback cannot go above 100%. Only boosted people pay the extra delay, not everyone.
- **Cost:** boosting adds delay, and the app says so. It is better if the quiet person raises their mic volume.

### Voice positions are off by default

- **Why:** in real matches, voices coming from several sides were hard to follow (2026-12-24). Everybody in the middle is easier, and it is also about 16 ms faster.
- **Cost:** you tell voices apart by sound and by the circles only. The switch is in Settings, What I hear.

### Voice positions: a simple head model, not the browser's HRTF

- **Why:** a friend's voice should come from where they sit. The near ear gets the voice untouched. The far ear gets it up to 0.6 ms later, darker (up to -10 dB above 1.6 kHz) and a little quieter (up to -4 dB), like behind a real head. It adds nothing to the near ear and costs about 1% of one CPU core for 9 voices. The browser's HRTF panner added about 6 ms to both ears.
- **Cost:** a placed voice plays through Web Audio, which Chrome feeds about 16 ms later than its direct playback (8–22 ms over 6 headless runs). A voice in the exact middle stays direct.

### The fast lane inside a local network

- **Why:** on a LAN the network takes under 1 ms, but Chrome's receive buffer keeps 20-37 ms and cannot be told to keep less. So the voice also goes as plain sound in 5 ms packets, and our own buffer keeps about 7 ms. Mic to sound card, median of 4 headless Chrome runs on a Mac (2026-12-25, `LANE=0` against `LANE=1` in `e2e/bench/latency.mjs`): 111 to 78 ms with default settings, 84 to 53 ms with no filter and the instant gate, and the same gain with the CPU overloaded.
- **Safe by design:** the normal path keeps running underneath. The lane is heard only after 2 clean seconds and only when this PC's own numbers say it is at least 5 ms faster. With 25 ms of network jitter it stays off.
- **Cost:** about 0.8 Mbit/s to each friend, and about 15 % more of one core in a call of 5 (32 to 47 % on an M-series Mac). Chrome and Edge only, both sides need it.
- **Not known yet:** real Windows PCs. Web Audio's output can be slower there than Chrome's direct one, and with 10 ms audio blocks a prototype gained only a few ms.
- **Instead of:** TailRTC. It is a WebRTC sender in C for a remote desktop program: it cannot receive audio, has no jitter buffer or echo canceller, would have to be installed, and is AGPL.

### The same club is the same network

- **Why:** WebRTC already knows when two PCs reach each other inside one local network (`stats.ts`). No server change and no location data. Without a seat order the row goes by name, the same on every PC, so if Bobur hears me on his left, I hear him on my right.
- **Cost:** a club network that keeps PCs apart looks like "not in the club". Sound cannot tell left from right, so the row may be mirrored: one tap ("Flip sides", or the side of one friend) turns it round, remembered by name.

### Seats from sound

- **Why:** with 3 or more friends in a club, each mic hears its neighbours a little before their voice arrives over the network, and the nearer the seat, the louder. Each PC measures its row, shares it with the club, and every PC solves the same order. It listens to copies of the audio, so it adds no delay, and it answers only when it is sure.
- **Cost:** it needs a few minutes of normal talking. In a simulated club (`web/scripts/seat-bench.mjs`) the settings were chosen on runs 1–16 and then checked on runs 25–32, which had not been looked at: no wrong order in 480 checks, and after 4 minutes it knew the row in 6–8 of 8 runs in every case (3 or 5 friends; a calm club, a loud club, a loud club with quiet talkers). It fits how loudly each person talks: without that, a quiet talker next to a loud one gave wrong orders. A real club has not been measured yet; the browser's echo canceller on the mic is the biggest unknown.

## Code

### Go for the server

- **Why:** it compiles to one file for Mac and Windows, with the web app inside it. Hosting means running that file.
- **Instead of:** Rust, which would take longer for no real gain here, and Zig, which had no usable WebRTC library when we compared them.

### Nothing is stored on the server

- **Why:** spaces are temporary, so there is no database to run and no personal data to protect. The server does print nicknames and space names in its log.
- **Cost:** restarting the server clears custom channels and passwords.

### Call state lives outside React

- **Why:** mic levels change many times a second. Keeping them in small stores lets a meter move without redrawing the page.
- **Cost:** you need to know the stores. Start with `session.ts` and `session-state.ts`.

### Tests use real browsers

- **Why:** most failures happen between browsers, where unit tests cannot see them. The tests open several headless browsers and check that audio arrives.
- **Cost:** they use a generated tone on one computer, so real microphones, Windows audio and separate networks still need testing by hand.
