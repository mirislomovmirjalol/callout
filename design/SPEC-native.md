# Callout, native design (v3)

A new look, built from scratch on what the app does today. No feature is lost. How you reach things did change: see
"0. Flow", which wins over anything below it. It should feel like an app on every screen: a
phone app on phones, a tablet app on tablets and the open iPhone Duo, a desktop app on computers.

References: Benji Taylor's Family app (colour lives inside objects on a plain ground, big rounded tiles, solid pills,
sliding tabs, trays that change height), Emil Kowalski's motion rules, the drawer at drawer.skywt.net (a tray floating
8 px from the edges, its bottom corners following the screen's).

## 0. Flow: fewer clicks, fewer words

The user's rule: "Minimal design, showing instantly what is needed with less clicks is much more important than full
filling designs."

- **One bar everywhere** (`components/shell/AppBar.tsx`): the places (Room or Home, Moments, Plans) and, in a call, the
  chat and the mic. Same spot on every page. Nothing has to be left to reach the rest. `<html data-bar>` and
  `--page-b` tell a page where its content ends. No page has its own switch between places.
- **Expanding tabs** (`Tabs expand`): icons only, the active one opens to show its name. Use it wherever tabs with words
  do not fit (phones, the Duo, the deck).
- **Text.** A screen shows: a title or a label, a value, a button. One short line (under about 8 words) only when the
  screen makes no sense without it. Everything else goes behind `<Info text="...">`, the small (i). `ToggleRow hint=` is
  already an (i); `status=` is the visible line for what is happening right now. Never two sentences on a screen.
  Errors and steps the person must do stay visible, short.
- **Nothing is cut off.** A label wraps, shrinks its neighbour, or becomes an icon with an accessible name. An ellipsis
  is only for names and links people typed. Check English, Russian and Uzbek.
- **One tap goals**: record (Home, Moments, the bar), the phone and the overlay (the bar's phone button), noise filter +
  gate + meter (the bar's noise button: the Sound page, no sub-pages needed), chat from any page, a plan on
  everybody's screen (the deck's Game tab), a new room (Home; its link is the first button in it).
- **Words**: every new string goes through `t()` with `lib/i18n/ru.ts` and `lib/i18n/uz.ts` entries. When a text moves
  behind an (i), keep its exact English so its translations keep working.

## 1. Look

- **Plain ground, loud objects.** The page is black (white in light). Colour lives in objects: rooms, people, the icon
  squares of rows, the active tab. Never tint the page.
- **Shapes.** Tiles and fields `--r-md` (18), cards `--r-lg` (24), trays and big cards `--r-xl` (32), pills `--r-full`.
  A shape inside another is concentric (inner radius = outer radius - padding).
- **Rows** are tiles (`.ui-row`, 56 high) on the tray or page, 8 px apart. Long lists on a page may join into a
  `.ui-group`. Icons in rows sit in coloured squares (`<Sq>` / `tint=` on `Row`), iOS Settings style. Use the vivid
  colours: `--blue --indigo --violet --pink --red --orange --gold --green --teal --graphite`.
- **Buttons.** One main button per view: `Btn` (white pill in dark, black in light), 52 high, full width in trays.
  Secondary: `tone="quiet"` (tile). Destructive: `tone="danger"` (solid red) or `"danger-quiet"`.
- **Your colour.** `--accent` is the user's own colour (set by lib/app/device.ts from their look). Switches, slider fills,
  focus rings and ticks wear it. Rooms and people keep their own colours.
- **Type.** Onest. Sizes from tokens only: `--t-xs 12, --t-sm 13, --t-md 15, --t-body 16, --t-lg 17, --t-title 20,
  --t-h2 24, --t-h1 32, --t-hero 44` with matching `--lh-*` and `--track-*`. Weights 400/500/600 (700 for big numbers).
  Secondary text `--fg-2`, tertiary `--fg-3`. Numbers that change use `.ui-num` (tabular).
- **Light and dark** both, from the same tokens (`:root.light` switches them). Never hard-code `#fff`/`#000` for
  surfaces or text; on vivid objects use `--on-color`.

## 2. Files

| What | Where |
| --- | --- |
| Tokens (colours, type, radii, spacing, shadows, easings, springs, safe areas) | `web/src/ui/tokens.css` |
| Page behaviour (no page scroll, no callouts, focus rings, Safari bar tints) | `web/src/ui/base.css` |
| Frame: padding per edge, top bar, phone tab bar, iPhone Duo rail, fold | `web/src/ui/frame.css` |
| Kit styles (buttons, rows, switch, tabs, slider, fields, chips, tips...) | `web/src/ui/kit.css` |
| Kit components | `web/src/ui/kit.tsx` (also re-exported by `components/tray/ui.tsx`) |
| Sliding tabs / segments | `web/src/ui/Tabs.tsx` |
| The tray | `components/tray/TrayHost.tsx` + `web/src/ui/tray.css` |
| Device facts (Home Screen app, Duo rail, screen radius, fold, accent) | `web/src/lib/app/device.ts` |
| Old styles, to be deleted at the end | `web/src/design/*.css`, `components/features.css`, `components/tactics/tactics.css`, `deck/deck.css` |

Each area writes **its own CSS file** under `web/src/ui/screens/` with **its own class prefix** (below) and imports it
from the component that needs it (CSS is bundled per chunk, so a lazy page brings its own styles). A component used
in several places (PersonCircle, RoomCard) imports its own CSS.

## 3. Kit (use it, don't restyle it)

```tsx
import { Btn, IconButton, Row, ToggleRow, ChoiceList, Segment, PillSlider, TextField, Section, Note, Sq, Tabs, Roll, MorphLabel } from '@/ui/kit'
```

- `Btn label tone? small? size? inline? icon? color?` full-width pill; `small`/`inline` make it fit its label.
- `IconButton icon label tone=tile|plain|surface|glass|primary size=sm|md|lg tip? kbd?` 44 hit area; `tip` shows the
  label on hover (mouse only) with an optional shortcut key.
- `Row icon? tint? label hint? value? chevron? tone="danger"?` a tile that opens something.
- `ToggleRow icon? tint? label hint? on onChange` a switch row (iOS switch in your accent).
- `ChoiceList choices value onChange label` rows with a tick. `Segment label value options onChange` sliding segment.
- `Tabs items value onChange label variant=seg|bar orient=h|v size block stacked role` the Family sliding tabs: two
  layers, the top one clipped to the active tab, so the text colour changes at the pill's edge. `variant="bar"` is the
  phone tab bar; `orient="v"` stacks it for the Duo rail. Badges via `items[i].badge`.
- `PillSlider` (thick pill, label in two layers), `TextField label invalid? pill?`, `Section label`, `Note tone? small?`,
  `Sq icon color size`, `Roll value` (rolling digits).
- Plain classes for markup: `.ui-stack` (8 px column), `.ui-section`, `.ui-label`, `.ui-note`, `.ui-group`,
  `.ui-card` (`data-tone=tile|color` + `--c`), `.ui-chip` (`aria-pressed` = on), `.ui-count`, `.ui-dot` (`data-pulse`),
  `.ui-kbd`, `.ui-divider`, `.ui-spin`, `.ui-skel`, `.ui-empty` (glyph square, one sentence, one action), `.ui-h1/.ui-h2/.ui-h3`,
  `.ui-rise` (arrive: rise 8 px + fade), `.ui-fade`, `.ui-scroll` (a list that scrolls), `.ui-noscrollbar`, `.ui-text`
  (selectable text), `.ui-only-mouse / .ui-only-touch / .ui-only-rail / .ui-no-rail`.

## 4. Frame and every screen

- `<html>` attributes you can style from: `data-layout = compact | regular | wide | side` (lib/app/layout.ts: compact
  under 600 wide; side = height under 480 and width 480+, a phone on its side; wide 900+; regular between),
  `data-input = mouse | touch`, `data-standalone` (Home Screen / installed app), `data-rail = right | left` (iPhone Duo
  rail we own), `data-posture=folded`, `data-segments = h2 | v2` (fold), `data-typing` (a text field is focused on a
  touch screen), `.light` / `.dark`.
- **Safe areas, each side on its own**: `--safe-t/-r/-b/-l`. Page padding: `--pad-t/-r/-b/-l` (gutter, safe area, the
  Duo rail and the desktop title bar strip already combined) or `.ui-pad` / `.ui-pad-x`. Never `env()` directly.
- **No page scroll.** `#app` is fixed; a page is `.view` (absolute, fills `#shift`) and only lists inside scroll.
- **Phone** (compact, touch): content in one column, main actions at the bottom within thumb reach, floating tab bar
  (`.ui-tabbar` + `Tabs variant="bar"`), `--tabbar-h` is what it takes. Sheets from the bottom.
- **Phone on its side** (side): two columns, nothing tall; trays keep 8 px from the top.
- **Tablet / open Duo** (regular, wide): two panes where it helps (`.ui-split`), wider gutters, the tray is a centred
  sheet (touch) or card (mouse).
- **Desktop** (mouse): denser, hover states (mouse only, `:root[data-input=mouse]`), tooltips with shortcuts, no
  hand cursor on controls, a title-bar strip when installed with Window Controls Overlay (`.ui-drag`,
  `--titlebar-h`). Content has a max width and sits centred; nothing stretches across a 1728 px screen.
- **Keyboard**: the page already uses `interactive-widget=resizes-content` (the layout shrinks when the keyboard
  opens, so a fixed bottom bar sits on top of it). iPhone Safari ignores it and only shrinks the visual viewport:
  lib/app/keyboard.ts sets `--kb` (covered px) and `--vvh` (visible height); the tray already lifts by `--kb`. Bottom bars
  hide under `data-typing`. Use `dvh`/`--vvh`, never `100vh`. Inputs are 16 px or more (no zoom).

### iPhone Duo

- Closed (cover display): portrait 382×580 in Safari, 466×678 as a Home Screen app; on its side 594×368 (side layout).
  Open (inner display): 669×867 portrait (regular), 951×585 landscape (wide). Split view 385×571.
- **The right-hand control rail.** In Safari, the rail holds Safari's own buttons and sits outside the page: we never
  place anything there and `data-rail` is never set. Only when added to the Home Screen does the page get it: the
  rail is the right safe-area inset (84 pt; left 0, bottom ~20-34), and `<html data-rail=right>` with `--rail-w`.
- In the rail, follow Apple's order: the top ~174 pt are the camera and the status glyphs, and a Live Activity
  stretches the Dynamic Island and pushes the glyphs (Wi-Fi, signal, battery) further down. No web API reports where
  they end, so **`--rail-reserve` keeps the top clear** (`clamp(176px, 252px, 44dvh)`); `.ui-rail` already pads by it.
  Under it: navigation (back, close) at the top of our part, the main controls at the bottom of the rail, the tab bar
  as vertical tabs (`Tabs orient="v"`) or icon buttons. If they don't fit (the closed Duo on its side), the rest goes
  into a "More" button that opens the tray.
- When the rail is ours, the phone tab bar and bottom docks move into it: use `.ui-only-rail` / `.ui-no-rail`, or
  read `useRail()` from lib/app/device.ts. Content padding already clears the rail (`--pad-r`).
- A fold (`data-segments=h2`): two panes, one per side; `.ui-split` puts the crease in the gap. `v2`: people above
  the fold, controls below (`.ui-fold-top` / `.ui-fold-bottom`).

## 5. Motion (Emil Kowalski)

- Only animate what helps: arrivals, departures, state changes the eye must follow, and press feedback. Frequent
  keyboard actions change instantly (`:root[data-kb]` already kills transitions).
- `transform` and `opacity` (and `clip-path`) only. Never `height/width/top/left` animations, except the tray's own
  height spring (already done).
- Curves: `--ease-out` for arrivals and hover, `--ease-in-out` for moves across the screen, `--ease-drawer` for
  panels, `--ease-in` only for leaving. Durations: press 120, fast 160, base 220, slow 320 ms. Springs as CSS easings:
  `var(--spring-snap) var(--spring-snap-d)` (UI moves), `--spring-soft`, `--spring-pop` (a small overshoot: ticks,
  badges, a new item), `--spring-sheet`. Prefer transitions over keyframes so a change midway is interrupted smoothly.
- Press: `scale(.97)` on `:active` (buttons), `.985` (rows), `.94` (icon buttons). Hover only on mouse.
- Never from `scale(0)`: start at `.9`-`.98` plus opacity. Popovers and menus scale from their trigger
  (`transform-origin`). Exits are faster and quieter than entries.
- Lists: new items `.ui-rise`; stagger at most 30-40 ms per item, first screen only.
- `prefers-reduced-motion`: keep opacity changes, drop movement.

## 6. DOM contract (logic reads these: keep the class names/attributes on the same elements)

`.view`, `#shift .view`, `[data-space]`, `.pg-room .rcard.hdr`, `.rcard`, `.l-home`, `.l-room`, `.who`, `.vline`,
`.btn-like`, `.hdr`, `.narrow`, `.fly`, `.person`, `.pc`, `.nm`, `.sub`, `[data-self]`, `[data-p]`, `.leaving`,
`[data-tray-inert]`, `.dockwrap`, `.dockwrap .dock`, `.dockwrap .dbtn`, `.tray.show`, `.room[data-panel=open] .room-main`,
`.hfade`, `[data-x]`, `[role=radio]`, inside the tray `.pane`, `.t-head`, `.close`, `[data-nodrag]`, the deck's
`#deck`. Before renaming any class, grep for it in `.ts`/`.tsx` (`querySelector`, `closest`, `classList`, tests in
`*.test.ts`) and keep it if anything reads it. You may add classes next to it.

## 7. Rules for agents

- No feature may be lost, but its entry may move and its text may shrink (section 0). Keep handlers, effects, aria and
  test ids. Accessible names of buttons stay in English as they are unless the spec says otherwise (the e2e scripts use
  them). Don't change logic in `lib/` beyond what your brief asks.
- Only edit files you own. If you need a change elsewhere, work around it and say so in the report. Others work in the
  same checkout: never revert or reformat their files, no git commands.
- Check with `cd web && npx tsc -p tsconfig.app.json --noEmit` (fix errors in your files). Don't run `vite build`, dev
  servers, Playwright or tests.
- Write early. Final report: short, files changed, strings added, anything undone.
