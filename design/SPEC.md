# Callout design v2: in the spirit of Family

The client asked for Benji Taylor's style, and for something close to the look and feel of his Family app. This replaces SPEC-old.md. Study first: ../fam/overview.png (every screen), ../fam/s-02.png, s-04.png, s36.png (flows), morph.png (how a tray changes content), and the mp4s beside them (extract frames with ffmpeg when unsure).
Take the principles, proportions and motion. Do NOT copy Family's logo, its square flower mark, its font, its icons or wallet content. Callout must be its own product.

## What makes it feel like Family
1. Plain ground, vivid objects. The page is pure black or white with black/white type. Strong colour lives only INSIDE small solid objects: a room card, a person's circle, one main button. Never in text backgrounds, bars, glows or gradients across the page.
2. One tray system. Nearly every action opens the same floating tray. Moving to the next step changes its content and its height; it never opens a second one or slides to a new page.
3. Things travel. The room card you tap on Home becomes the header of the room. A thing that stays on screen is never drawn twice.
4. One thing per tray: a title, one purpose, one main button.
5. Delight grows as use falls: nothing playful on mute; something lovely when creating a room or showing the QR code.

## Tokens
Dark (default): page #000000; tray #1A1A1A; tile #262626; tile pressed #303030; text #FFFFFF; secondary #9A9A9A; hairline rgba(255,255,255,.08).
Light: page #FFFFFF; tray #FFFFFF; tile #F5F5F7; pressed #ECECEF; text #0B0B0B; secondary #77777C (check 4.5:1 on tile, darken if needed); hairline rgba(0,0,0,.06); tray shadow 0 0 0 .5px rgba(0,0,0,.06), 0 12px 40px -8px rgba(0,0,0,.22).
Scrim: black at 60% in dark, 30% in light. No backdrop blur.
Object colours: blue #1E9BFF, green #14B86A, orange #FF8A1F, red #FF3B47, violet #8B4DFF, teal #10B5C4, pink #F03FA8, gold #E9A90C, graphite #2B2B2E (in dark add an inner 1px rgba(255,255,255,.08)). White glyphs and text on them.
Accent for the main button: white fill with black text in dark; black fill with white text in light. Red only for leaving or removing.
Font: Onest, weights 400, 500, 600. Sizes: 12 (tiny helper), 14 (secondary), 16 (rows, buttons), 20 (tray headings), 28 (screen title). Tight tracking: -0.01em at 14-16, -0.02em at 20, -0.03em at 28. Titles 600, rows 500, secondary 400.
Shapes: tray radius 32, 10px from screen edges on phone, padding 24; tiles 18; room card 24; buttons are full pills 48 high; close button a 30px circle in tile colour. Corners look like iOS smooth corners: use `corner-shape: squircle` as progressive enhancement.
Rows in trays: 52px tiles, icon 20px, 8px gap. Icons: one filled, rounded family for glyphs on colour; 1.75 stroke outline for rows.

## Motion (measured from Family's videos)
- Tray resize: critically damped spring, stiffness 380, damping 39, mass 1 (90% at 200ms, settled by 350ms, no bounce). Animate the tray's real top edge; content is never stretched.
- Tray open: stiffness 1300, damping 72, from fully below the edge, settled in about 200ms; scrim fades with it. Close: 140ms, accelerating down (the one allowed ease-in, because it is leaving the screen).
- Content change inside a tray: old and new crossfade over each other for 200ms while the height moves, new content rising from .96 scale to 1, old going 1 to 1.02; title crossfades in place; the close button stays still and its X turns into a back arrow by moving the same two strokes.
- All springs retarget from their current position and velocity when interrupted. Write one small spring helper on rAF.
- Button labels morph: shared letters stay and slide, the rest fade (Copy link to Copied, Continue to Confirm). Numbers roll by digit.
- Press: tiles darken and scale .98, buttons and circles .96, 120ms.
- Keyboard actions (M, D) change instantly, no motion.
- Reduced motion: crossfades only.

## Screens
**Home** (column 440 wide, centred; phone full width, 20 side padding)
Top: your circle (28px) and name on the left, opens the profile tray; settings icon on the right. Then "Rooms" at 28/600 with a "+" at the right. Two-column grid of room cards (height 116, radius 24, solid colour): white glyph top left, small circles of who is inside top right (overlapped, max 3), name 16/600 and "3 talking" / "Empty" 14 at 70% white at the bottom left. Last tile, in tile colour: "Join with a link". Below, "People" : a row of circles 56px with names: friends who are online first.
Content: rooms "Evening squad" (violet, 3 inside), "Duo" (graphite, empty), "Friday five" (orange, empty). People Gʻayrat, Дмитрий, Oʻtkir, Malika, Sanjar.

**Room**. Tapping a card makes that same card grow and travel to the top of the column (440 wide, 148 high), the rest of Home fades away, people's small circles fly out of the card into place. On the card: glyph, name 20/600, channel "Lobby" with a small chevron (opens the Channels tray), "Invite" pill in white at 20% at the top right, and THE VOICE LINE: one smooth white 2px line across the lower third, drawn like Family's price chart, live from everybody's voices, scrolling left, flat when quiet. This is Callout's signature; give it care (rounded, smooth curves, 24 points a second, fades out at its left end).
Below: people as circles 84px in a centred wrapping grid, 32 gaps, name 16/500 underneath, quiet status 14 under that only when it matters (Muted, Weak connection). Speaking: a ring in the person's own colour, 3px thick with a 3px gap, whose gap breathes 3 to 5px with loudness, opacity 120ms in, 300ms out. Not speaking: no ring, full colour circle. Muted: small 24px badge on the circle's lower right with a mic-off glyph. You are last, labelled "You".
Click a circle: the Person tray.
Circles carry a white glyph chosen by the person (bolt, moon, flame, leaf, star, crown, ghost, wave), never initials or emoji.

**Dock**: centred at the bottom, a pill in tray colour with 48px circular buttons: mic, deafen, sounds, chat (count badge), leave (red glyph; opens a small confirm tray only if you are the host). Mic muted: the button fills red with a white slashed glyph, instantly. Hover shows label and key. Trays rise from above the dock, centred in the column, 400 wide on desktop.

**Trays** (all the same component): 
- Person: big circle 72, name, "On your network, 41 ms"; volume slider as a thick 44px pill slider with the percent rolling; tiles "Mute for me", "Mute their sounds".
- Sounds: 8 tiles in 2 columns (Nice, Horn, Drum roll, Ace, Sad trombone, Clock, Cheer, Nope) each with a small coloured round icon and its key number. Playing one ripples once from the tile.
- Chat: on desktop it sits as a tray at the right edge with no scrim, so the room stays usable (room column shifts left with the resize spring); on phone a bottom tray. Messages: 24px circle, name 14/600, text 16; grouped; input is a 48px pill tile with a send button that appears when there is text.
- Invite: QR code in rounded dots in the room's colour on white, the link, main button "Copy link". Tapping the QR sends a ripple through its dots. A real scannable QR for https://example.com/r/evening-squad.
- New room: step 1 name (input), step 2 pick glyph and colour on a large live card preview, then "Create": the card lifts out of the tray, flips once and lands as the room header.
- Settings: tiles Microphone, Noise, Talk with, Headphones, Notices, Overlay, Shortcuts, Appearance; each opens its own step in the same tray, with the back arrow. Microphone shows a live level and device list; Noise is three choices with one line of explanation each; Appearance switches theme with a soft crossfade.
- Channels: Lobby 4, Team 1 2, Team 2, AFK, New channel.
- Notices (joined, left, message) are small black pills (white in dark) dropping from the top, 14/500 with the person's 20px circle, 3s.

**Overlay**: a full-page CSS/SVG game scene (dusty street, doorway, crosshair, HUD; believable, not coloured rectangles). Top left: only people talking now, as a 28px circle with its ring and the name 14/600 white on a black pill at 55%, no blur. Notices under them in the same pill. Nothing when quiet.

**Phone, 390**: same, dock inside the safe area, trays 10px from the edges, draggable down to close with velocity, rubber-band upward.

## Prototype behaviour
Simulated voices with real speech rhythm, people take turns and sometimes overlap. After 12s "Malika joined" and their circle arrives. Keys M, D, C, 1-8, Esc. Hashes for screenshots: #home #room #chat #settings #person #sounds #invite #newroom #overlay with ?theme=light|dark and ?still=1 (Gʻayrat loud, Дмитрий soft). A tiny 12px switcher bottom left (Home, Room, Overlay, Theme), hidden when still=1 and under 640px. Real buttons, labels, focus rings, focus trapped in trays, 44px targets on touch.

## Never
Gradients, glow, blur panels, outlined boxes, uppercase labels, badge rows, emoji, initials, sparkles, dashboards, three panes, marketing copy, em dashes or middle dots in copy.
