/**
 * Styles that Tailwind utilities can't express: the overlay palette, the speaking flip and the level-driven
 * transforms. Rendered inside the HUD root so the same markup works in the PiP document and in a plain page.
 * Only transform and opacity animate (plus a 160 ms colour flip). Reduced motion is honoured below.
 */
export const OVERLAY_CSS = `
.hud-root {
  --live-bg: var(--foreground);
  --live-fg: var(--background);
  /* Delay tones for a row that is flipped (speaking): they must read on the flipped surface. */
  --ok-alt: #4cc38a;
  --warn-alt: #e5a93d;
  --bad-alt: #ff6b70;
  font-family: "Inter Tight Variable", ui-sans-serif, system-ui, sans-serif;
  -webkit-font-smoothing: antialiased;
  user-select: none;
  cursor: default;
}
.hud-root.dark {
  --ok-alt: #1f8a50;
  --warn-alt: #9a6508;
  --bad-alt: #d23a40;
}
/* Stealth: near-black, dimmed chrome and muted tones; only the speaker lights up. */
.hud-root.stealth {
  --background: #0c0c0b;
  --foreground: #bdbbb5;
  --card: #141413;
  --muted-foreground: #6d6b66;
  --border: #1f1f1d;
  --avatar: #1d1d1b;
  --avatar-foreground: #8c8a85;
  --ok: #3f9d70;
  --warn: #b48a3a;
  --bad: #c9474c;
  --live-bg: #ecebe6;
  --live-fg: #0c0c0b;
  color-scheme: dark;
}

.hud-row {
  position: relative;
  transition: background-color 160ms ease-out, color 160ms ease-out;
}
.hud-row[data-state="live"] {
  background: var(--live-bg);
  color: var(--live-fg);
  --ok: var(--ok-alt);
  --warn: var(--warn-alt);
  --bad: var(--bad-alt);
}
.hud-row[data-state="recent"] { animation: hud-recent 3.4s ease-out both; }
@keyframes hud-recent {
  from { background: color-mix(in oklab, var(--foreground) 16%, transparent); }
  to { background: transparent; }
}
.hud-row[data-state="live"] .hud-avatar { background: var(--live-fg); color: var(--live-bg); }
.hud-halo { opacity: 0; transform: scale(1); transition: opacity 160ms ease-out, transform 70ms linear; }
.hud-row[data-state="live"] .hud-halo { opacity: 0.55; transform: scale(calc(1 + var(--lvl, 0) * 0.2)); }
.hud-lvl {
  position: absolute; left: 0.75rem; right: 0.75rem; bottom: 0; height: 2px; border-radius: 2px;
  background: currentColor; opacity: 0; transform-origin: left center; transform: scaleX(0);
  transition: opacity 160ms ease-out, transform 70ms linear;
}
.hud-row[data-state="live"] .hud-lvl { opacity: 0.5; transform: scaleX(var(--lvl, 0)); }

.hud-yield, .hud-ticker { transition: opacity 200ms ease-out; }
.hud-scroll { scrollbar-width: none; }
.hud-scroll::-webkit-scrollbar { display: none; }
.hud-pulse { animation: hud-pulse 1.1s ease-in-out infinite alternate; }
@keyframes hud-pulse { from { opacity: 0.35; } to { opacity: 1; } }

@media (prefers-reduced-motion: reduce) {
  .hud-row, .hud-halo, .hud-lvl, .hud-yield, .hud-ticker { transition-duration: 0ms !important; }
  .hud-row[data-state="recent"] { animation: none; }
  .hud-pulse { animation: none; }
}
`
