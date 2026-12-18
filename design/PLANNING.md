# Planning

Plans are yours. A room only shows one.

## Decisions

1. **Plans belong to a person.** "My plans" are my plans for every map. They live on this device and, signed in,
   follow me to any club PC (account sync key `plans`, up to 96 kB, merged plan by plan, newest wins, deletions
   remembered). Rooms no longer store plans.
2. **A room holds only what is on screen.** "Show to team" sends the whole plan (roles, buys, nades, drawings) to the
   room. The server checks it (size, ids, points), keeps the last one and relays it, so teammates, their phones, their
   overlays and late joiners all see it. Editing a plan that is on screen updates it everywhere without popping up again.
   Anyone can "Stop showing".
3. **Keep a teammate's plan.** On a shown plan that is not mine: "Save to my plans" keeps a copy (from the phone too:
   its PC keeps it).
4. **Old room plans.** If a room still has plans from before, the Plans page offers "Add to mine" once per map: the
   plans and their drawings are copied. The room keeps its copy, so everyone can do the same.
5. **A plan is a short story per role.** Each role: colour, name, buys, nades in order (each can have a landing spot on
   the radar), and its own drawing: paths (arrows) and spots, per floor. All inside the plan, a few kB.
6. **"Your job" first.** When a plan is shown, everyone sees their own role first: big colour and name, then 2 to 5
   lines in order: buy (with the total), nades with icons and where, "follow your arrow", "hold your spot". On the
   radar my drawing is bright, the others faded. Same on the PC (a sheet over any page, and the Plans page), the PC
   overlay (20 s), and the phone (Game tab and Plan tab).
7. **Who plays what, without asking.** People in the room fill the roles by themselves, in a fixed order every screen
   agrees on. Anyone taps a role to look at it, and taps again (or "Play this role") to take it. Picks are kept by the
   room for the shown plan.
8. **Show in one tap** from every list: Plans page, the room's sheet, the phone's Plan tab and Game tab. With CS2
   connected the map is the game's.
9. **The builder** opens from anywhere (`openPlanBuilder`): full screen on a phone, a large window on a desktop, loaded
   only when first opened.
   - Start: map (current or last), side, and a starter: A execute, B execute, Mid control, Rush A, Rush B, Default,
     Save (T); Default, Retake A, Retake B, Save (CT); or Blank. One tap and the plan has roles, buys and nades.
   - Then the radar: pick a role, pick a tool: Path (drag draws an arrow), Smoke, Flash, Molotov, HE (tap where it
     lands), Spot, Erase, Undo. A starter's nades have a "+" pin: tap it, tap the map, and the nade has its spot.
   - Desktop keys: 1 to 6 roles, P path, S F M H grenades, O spot, E erase, Ctrl/Cmd+Z undo, Esc close.
   - Every change saves by itself. Delete shows an undo toast instead of "tap again".
   - The name comes from the starter and is edited in place.
10. **Walk through.** On any plan, the radar can draw every role's paths by itself, one role after another, to explain
    in freeze time.
11. **Plans are made on the PC.** The phone deck shows its PC's plans for the map, shows them to the team, takes roles
    and keeps copies, but does not edit.

## Limits
20 plans per map, 6 roles, 12 nades and 10 buys per role, 10 marks per role, 48 points per path, 16 kB per shown plan.
