# Room v2: room, chat, voice and settings

This file replaces these parts of [SPEC-one-room.md](SPEC-one-room.md): **Room**, **Trays**, **Settings**, and the mic check
inside **Sound places**. Everything else there stays: layout modes, Home, sign in, the server and fun audio. The look stays as
in [SPEC.md](SPEC.md) (plain ground, vivid objects, Onest, one tray). Where this file and those differ, this file wins.

The old rule still wins every argument: your voice reaches your team fast and nothing may add delay to the voice path. The one
exception asked for here is Voice positions (about 15 ms). The owner decides that one (see Open questions).

- **Prototype:** open `design/prototype-room/index.html` straight from the disk. It needs no server and no build. Pick a screen, the number of people, a state and a size.
  `app.html#s=settings&n=5&inset=iphone` opens one screen on its own, at the size of the browser window (`inset=iphone` adds the iPhone's notch and home bar). The address keys are listed at the top of `js/app.js`.
- **Screenshots:** `design/prototype-room/shots/<size>-<screen>.png`. The app as it is today: `shots/before/before-<size>-<screen>.png`.
  To take them again run `node design/prototype-room/shots.mjs` (it uses Playwright from `e2e/`, so run `cd e2e && pnpm install` once first).
  The script also checks that nothing overlaps or is cut off.

## What changes and why

| Today | Room v2 | Why |
|---|---|---|
| Settings go 4 levels deep (Sound, More sound settings, Mic volume) | 2 levels at most. Search sits on top | People could not find things |
| "More" holds Voice positions, Recording, CS2, Voice lab and Vibration | "More" is gone. Every row sits in a group named for what you want to do | Nobody looks under "More" |
| Moments and Plans are tabs in the main bar. Record, Phone and CS2 are tiles in the room | All of them move to Settings, Game tools | The room shows only the room |
| The mic check is a page that few people find | After joining on a new network, the room asks for 5 seconds of talk. You get one line of result and an Undo | Clubs are loud, and the right setting matters most |
| Voice positions are off by default and off with 2 people | On by default, also with 2 people. Drag the seats | You can tell who talks |
| The chat waits for the server | Your message shows at once. Quick words, polls, pick a player, coin flip | It feels instant and is more fun |
| The invite is a long link | A word link like `…/r/billz`, with Copy, Share and a QR | You can say it out loud across the club |
| Settings and the "Noise" button sit in the dock | The settings button moves to the room card, next to Invite. The dock has 5 buttons: Deafen, Chat, Mic, Sounds, Leave | The mic sits in the middle, under your thumb |

## Layout per size

The layout rules stay as `lib/app/layout.ts` sets them. The prototype adds two small flags:
- `data-short` when the height is under 620.
- `data-big` when the layout is wide and the width is 1100 or more.

| Size (CSS px) | Layout | Room | Trays |
|---|---|---|---|
| 382×580 closed Duo | compact, short | Card 96 high, then people, then the dock | Bottom sheet, full width minus 20 |
| 393×852 iPhone 15 | compact | Card 128, people, dock. Safe areas 59 top and 34 bottom | Bottom sheet |
| 594×368 phone on its side | side | Card as a 176-wide column on the left, then people, then a vertical dock on the right | Panel from the right edge, full height, up to 420 wide |
| 669×867 open Duo upright | regular | Card 148, people, dock | Bottom sheet, up to 560 wide, centred |
| 951×585 open Duo landscape | wide | Room on the left, Chat/Sounds panel on the right. Two equal panes, so the fold falls in the gap | Centred card |
| 1440×900 computer | wide, big | Room up to 880 wide. Panel 360 wide with a 32 gap | Mouse: a card. Settings: a window (below). A person: a popover beside their circle |

The panel can always be closed: use its close button, the dock button of the tab that is showing, or Esc. When it is closed, the room takes the whole width.

## Room

- **The card** uses the room colour, radius 32. It holds the glyph, the name and "5 here" (tap it to open Channels). On the right are "Invite" and the settings button.
  The voice line runs along the bottom and moves with whoever talks.
  When a message arrives while the chat is closed, a glass pill in the card's lower band shows it for 4 seconds: the sender's circle, name and text. Tap it to open the chat.
  The voice line fades to 22% under the pill.
- **People** fit the space as before (56 to 168, balanced rows, see `lib/room/people-fit.ts`).
  - A talking person gets a ring in their own colour. It shows at once and fades out over 380 ms.
  - The status line ("Muted", "Away") sits under the name.
  - Your own circle is last.
- **Alone:** your circle, "Just you for now. Tell your friends the word:", and the word as a large chip with Copy. Below it is "Show QR code". The invite is the empty state.
- **Two people:** two large circles, side by side.
- **The dock:** Deafen, Chat (with an unread count), **Mic** in the middle, Sounds, Leave. Buttons are 48 px.
  With push to talk, the mic becomes a wide "Hold" button that shows its key (V). It says "Talking" while you hold it.
  With a mouse, hovering a button shows its name and key.
- **Muted:** the mic button turns red and your circle says "Muted". Nothing else moves.
- **A person:** tap a circle. On touch this opens a sheet; with a mouse, a popover beside the circle. It holds:
  - Quick words (see Fun in the chat).
  - Their volume, Mute for me, Mute their sounds, Priority.
  - Their seat, which opens What I hear.
  - Connection details, which open in place.
  Your own circle gives Away instead of the volume.

## Chat

- **Sending is optimistic.** Your bubble appears at once, a little faded and with a small clock beside it. When the server confirms, the bubble turns solid and the clock fades.
  If sending fails, the line under it says "Not sent. Tap to retry", and the draft is never lost.
  Incoming messages slide up 8 px and fade in.
- On wide screens the chat lives in the right panel. On other sizes it is a sheet about 74% of the screen high, with the composer at its bottom.
- The "+" next to the composer opens the fun tools (below). There is no other menu.

## Fun in the chat

Each one is small, quick and optional. None of them touches the voice path.

1. **Quick words:** ns, nt, gg, wp, ty, clutch.
   Hold a person's circle (420 ms), or open their tray, and pick a word. It pops up over their circle for about 2 seconds and lands in the chat as a quiet line: "Malika to Gʻayrat **ns**".
   These are chat reactions, not game pings.
2. **Poll: "Eco or force?"** One tap from "+".
   - It runs for 15 seconds. Votes show as small circles of the people who voted.
   - It closes by itself, and the winning answer stays lit.
3. **Pick a player.** A ring hops between the circles and stops on one person, for example "Who entries?". The result goes to the chat.
4. **Flip a coin:** "CT side" or "T side", as one line in the chat.
5. **Replay moments.** When someone presses Replay:
   - The chat gets "Gʻayrat replayed that 8 s, for everyone", with a small voice line.
   - The room card's voice line draws an echo while it plays.

## Invite

- The tray shows the host in small type, then **the word** large (`billz`), then "Say it out loud. Friends type it on Callout."
- Then come **Copy link** (its label changes to "Copied"), **Share** (the phone's share sheet) and a **QR** in a darker shade of the room colour.
- At the bottom is "Change the word".
- On the phone on its side, the word and the QR sit side by side.
- The word is the room's name as a word. How we keep it unique and hard to guess is an open question.

## Mic check (5 seconds)

- **When:** right after you join, but only when no sound place is saved for this network.
  It shows as a card above the dock: a ring, "Mic check. Talk like in a match:" and **"Rush B, flash long"**, with Skip.
  It does not cover anyone.
- **How:**
  - It starts when you start talking.
  - The ring fills over 5 seconds of talk, and its stroke grows with your level. That ring is the level meter, so there is no second meter.
  - It listens to you and to the room noise. Then it picks the filter, the gate and Only my voice.
- **Result:** one line, for example "Tuned for a loud room: Max filter, Only my voice on". It comes with **Undo**.
  - The card hides after 9 seconds.
  - The result is saved as a place for this network, so it does not ask again.
- **In settings:** "Check my mic" is the first row of Settings ("Tunes you in 5 seconds"). It opens a page with a big ring and the same steps.
  Its result has Undo and Done.
- It replaces the "Loud room?" nudge.

## Voice positions

- **On by default**, also with 2 people. It sits in Settings, What I hear.
- **The seats:** a row of circles from "Left ear" to "Right ear", with you in the middle.
  - Drag anyone, yourself too. A drag follows the finger; it springs back softly past the ends, and a flick throws the circle in the direction of the flick.
  - The arrow keys move a focused seat.
  - One line of text says where people are: "Sardor and Gʻayrat on your left. Malika and Aziza on your right."
- **Flip sides** mirrors the row. **Spread out again** goes back to the automatic spread.
- **Seats found in this club:** when this network has seats saved from your last game, a green banner says so and offers Undo.
- **2 people:** your friend sits on one side. The line says "Works with two people too."

## Settings

**Shape:** 2 levels at most.

- **Level 1** has search on top, then **Check my mic**, then two blocks of groups:
  - My voice, What I hear, Delay, Alerts.
  - Account, App, Game tools.
- **Level 2** is the page of one group.
- Long lists, such as microphones and headphones, open in place and add no level.
- The only third step is Account's own forms (name and look, friends, devices, password). Those are tasks, not settings.

**With a mouse** it is one window, 820 × 620. The groups are on the left and the page is on the right, so you see only one level.
It opens on My voice. Esc first clears the search, then closes the window.

**Search** finds a row by its name or by everyday words in English, Uzbek and Russian. Examples:
- "shovqin" or "шум" finds the Noise filter.
- "ptt" finds the push-to-talk key.
- "lag" finds Delay.

Each result says where it lives ("In My voice"). Enter opens the first one. The page then scrolls to the row and makes it glow softly for 1.6 seconds.

**Groups:**
- **My voice** (place, filter, push to talk, mic):
  - Sound place, as tiles: Quiet room, Loud club, Least delay, Save this place.
  - Talk with: Voice, Push to talk, Open mic.
    - With Voice: "How loud you must be", with a live meter.
    - With Push to talk: Hold key and Helper for Windows.
  - Noise filter: Off, Browser, AI, Max. It shows its own delay ("Adds 32 ms"), with Only my voice right under it.
  - Microphone: device, Automatic mic volume (Boost when that is off), Voice focus, Stop echo, Hear myself.
  - Changing anything by hand makes the place "Custom".
- **What I hear** (positions, headphones):
  - Voice positions and the seats.
  - Volumes: soundboard, and "A friend is too loud or quiet: tap their circle".
  - Headphones.
- **Delay** (what adds delay, how to cut it): what each part costs and the total, for example Max 32 + gate 5 + positions 15 + speakers about 10 = **about 62 ms**.
  Then "Make it faster": Instant gate (about 5 ms faster), Smallest audio buffer, and Use Least delay.
- **Alerts** (cues, voice assistant, vibration):
  - Sound cues, with their volume and try buttons.
  - Voice assistant, which opens in place: language, volume, what it says, Hear it.
  - Vibration.
- **Account** (name, friends, devices, password): Name and look, Friends, Devices, Change password, Appear offline, Sign out, Sign out everywhere.
- **App** (light or dark, language, keys):
  - Appearance and Language.
  - Shortcuts.
  - More ways to use Callout: Phone remote, Overlay, Desktop app.
- **Game tools** (recording, Moments, Plans, CS2):
  - Open: Moments, Plans, Counter-Strike 2, and Highlights from Steam or Faceit (marked "Soon").
  - Recording.

## Every setting: where it is today and where it goes

The level is the screen you reach it on. 1 is the settings list, 2 is a page opened from it, and so on.

| Setting | Today | Lvl | Room v2 | Lvl |
|---|---|---|---|---|
| Sound place (Quiet room, Loud club, Least delay, Save this place) | Sound | 2 | My voice, Sound place | 2 |
| Noise filter | Sound | 2 | My voice, Noise filter, with its delay | 2 |
| Gate ("How loud you must be") | Sound (meter) and its own page | 2–3 | My voice, under Talk with when it is Voice | 2 |
| Talk with | Sound | 2 | My voice | 2 |
| Push to talk key, helper, in-tab key, helper port | Sound, Push to talk | 3 | My voice, under Talk with when it is Push to talk. The port sits inside the helper row | 2 |
| Microphone (device) | Sound, Microphone | 3 | My voice, Microphone, opens in place | 2 |
| Headphones (device) | Sound, Headphones | 3 | What I hear, Headphones, opens in place | 2 |
| Check my mic | Sound, Check my mic, plus the "Loud room?" nudge | 3 | First row of Settings, plus the room after joining | 1 |
| Only my voice | Sound, More sound settings | 3 | My voice, under Noise filter | 2 |
| Mic volume (Auto, Boost) | Sound, More sound settings, Mic volume | 4 | My voice, Microphone | 2 |
| Voice focus | Sound, More sound settings | 3 | My voice, Microphone | 2 |
| Stop echo | Sound, More sound settings | 3 | My voice, Microphone | 2 |
| Delay (what adds it) | Sound, More sound settings, Delay | 4 | Delay | 2 |
| Instant gate | same Delay page | 4 | Delay, Make it faster | 2 |
| Smallest audio buffer | same Delay page | 4 | Delay, Make it faster | 2 |
| Voice lab | More, Voice lab | 3 | My voice, Microphone, Hear myself | 2 |
| Sound cues, cue volume, try Join/Leave/Mute | Alerts | 2 | Alerts | 2 |
| Soundboard volume | Alerts | 2 | What I hear, Volumes, and in Sounds | 2 |
| Voice assistant (language, volume, events, Hear it) | Alerts, Voice assistant | 3 | Alerts, opens in place | 2 |
| Vibration | More | 2 | Alerts | 2 |
| Voice positions (off by default) | More, Voice positions | 3 | What I hear, on by default, with the seats | 2 |
| Your own voice position | your person tray | – | What I hear, drag your seat | 2 |
| Shortcuts | More, Shortcuts | 3 | App, Shortcuts (also the ? key) | 2 |
| Appearance (System, Light, Dark) | Settings list | 1 | App | 2 |
| Language | Settings list | 1 | App | 2 |
| Desktop app | More | 2 | App, More ways to use Callout | 2 |
| Phone remote | Dock "Phone" button (mouse) and the room's Phone tile | 1 | App, More ways to use Callout | 2 |
| Overlay | Phone and overlay, Overlay | 2 | App, More ways to use Callout | 2 |
| Recording (Record, Record every time, Show my death on the phone, Delete clips I didn't keep, Share my view) | More, Recording, plus the room's Record tile and Moments | 3 | Game tools, Recording | 2 |
| Counter-Strike 2 (connect, cfg file) | More, Counter-Strike 2, plus the room's CS2 tile | 3 | Game tools, Counter-Strike 2 | 2 |
| Moments | Tab in the main bar | – | Game tools, Open | 2 |
| Plans | Tab in the main bar | – | Game tools, Open | 2 |
| Highlights from Steam or Faceit | new | – | Game tools, "Soon" | 2 |
| Account: name and look, friends, devices, password, sign out | Account | 2 (forms 3) | Account | 2 (forms 3) |
| Appear offline | Account, Friends | 3 | Account | 2 |
| Sign out everywhere | Account, Devices | 3 | Account | 2 |
| Per person: volume, Mute for me, Mute their sounds, Priority, Connection details, Remove from squad (host) | Person tray | – | Person tray (no change), plus Quick words and their seat | – |
| Your own tray: Away, Microphone | Your person tray | – | Your person tray: Away. The mic lives in My voice | – |
| Sound place: Update, rename, delete | Sound: hold a saved place, or its dots | 2 | My voice, Sound place: the same hold or dots. "Update" shows on the place after a change | 2 |
| Channels: move, create | "3 here" on the room card | – | No change: "5 here" on the room card | – |
| Squad: lock, invite link, make host, remove, leave, delete | The squad's own tray, from Home | – | No change (not drawn) | – |

The prototype does not draw every row: Recording shows only its main switches, and the helper port, place Update, rename and delete, and the squad tray are not drawn. They go where the table says.

## Trays and the settings window

There is one tray with five forms. Each person picks none of them; the screen and the input pick:
- **sheet** on touch.
- **side panel** on a phone on its side.
- **card** with a mouse.
- **window** for settings with a mouse.
- **popover** for a person with a mouse.

What holds for all of them:
- The title row is fixed. Back sits on the left, close on the right.
- Moving between steps crossfades the content while the tray's height springs to fit.
- **Sheet gestures:** drag down to close. A fast flick closes it too, and pulling up past the top meets soft resistance.
- **Focus** stays inside, and Esc closes.
- Opening a tray never moves the room under it.

## Motion

The rules:
- Short, spring-like and interruptible. Only transform and opacity move, except a sheet's height.
- Nothing grows from zero: the smallest start is 0.6.
- Keyboard actions (M, D, the push-to-talk key, C, S, T, ?, Esc) have **no** animation: trays open and close at once and people do not glide.
- Buttons shrink to 0.94–0.98 while pressed (120 ms).
- With reduced motion, everything below becomes a 200 ms crossfade, and the drags still follow the finger.

| Moment | What moves | Values |
|---|---|---|
| Joining | People rise 18 px and grow from 0.9, staggered. The dock rises, the panel slides 16 px in, and the mic check comes last | 420 ms ease-out (`cubic-bezier(.23,1,.32,1)`). Dock 320 ms after 200. Panel 360 after 160. Check 360 after 520 |
| Someone joins | They rise 14 px from 0.92 while the others glide to their new places | Spring k 380, c 39 (Family's resize spring) |
| Someone leaves | They fade and shrink to 0.9 where they sat, and the others close the gap | 200 ms ease-out, then the same spring |
| Someone starts talking | Ring in their colour | On at once, off over 380 ms |
| Tray opens | Sheet slides up from below its own height, and the card scales from 0.96 | Spring k 1300, c 72. Card 220 ms ease-out |
| Tray closes | Sheet slides down, and the card fades to 0.98 | 240 ms `cubic-bezier(.32,.72,0,1)`. Card 140 ms |
| Tray changes step | Old content fades out to 0.98 (or 1.02 going back) while the new content fades in. The height springs | 160 ms out, then 220 ms in after 40 ms |
| Sending a message | Your bubble rises 12 px from 0.96, growing from its corner | 260 ms ease-out |
| A quick word pops | The bubble over the person rises from 0.7 with a small overshoot, then floats away | 620 ms spring (`linear()`), out 200 ms |
| A vote lands | The voter's small circle pops in | 520 ms spring, from 0.6 |
| Switches and tabs | The knob and the tab background slide | 280 ms and 440 ms spring (`linear()`), almost no overshoot |
| Seats | Drag 1:1. A flick is projected forward and lands with a spring | Spring k 420, c 30 |
| Leaving | The card sinks and shrinks to 0.92, and the rest fades | 240 ms `cubic-bezier(.32,.72,0,1)`, rest 160 ms |

## Open questions for the owner

1. **Voice positions on by default adds about 15 ms.** With Loud club that is about 62 ms in all. Is that worth "you can tell who talks"? If not, keep it on only in quiet places.
2. **Word links.** A plain word ("billz", "match") can collide or be guessed. The choice: give each room a random tail when its word is taken (`billz-7`), or only a word for members-only rooms.
   The host name is also long to say out loud. A short domain would help a lot.
3. **Mic check timing.** It runs after joining, on a new network only. Should friends hear you during those 5 seconds (proposed: yes, it is just "Rush B, flash long"), or should the mic wait until it is tuned?
4. **Moments, Plans and CS2 move to Settings, Game tools.** The room gets calmer, but they take one more tap. Fine?
5. **Replay.** The brief says "Replay of the last death", but the shipped Replay is the last 8 seconds of talk. The prototype shows the shipped one. Do we want a death replay too, which needs CS2 connected?

## Not in this change

- Home stays as in SPEC-one-room. The prototype's Home is only a stand-in to show joining.
- Sign in, new room and the server stay too.
- No new sounds or voices: the 8 sounds and 13 voices stay as they are.
