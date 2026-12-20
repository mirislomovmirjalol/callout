// Screenshots of the room v2 prototype, straight from file:// (no server, no build).
//   node design/prototype-room/shots.mjs            all shots
//   node design/prototype-room/shots.mjs room chat  only these screens
// Uses Playwright from e2e/node_modules (cd e2e && pnpm install). Every shot also checks the layout:
// nothing off screen, no person under the header, the dock or the mic check card, nobody cut off, the dock above
// the home bar, and the Onest font loaded. It exits with 1 if a check fails.
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const require = createRequire(new URL('../../e2e/package.json', import.meta.url));
const { chromium } = require('playwright');
const APP = new URL('./app.html', import.meta.url).href;
const OUT = fileURLToPath(new URL('./shots/', import.meta.url));

const SIZES = [
  { id: '382x580', w: 382, h: 580 }, //        closed Duo
  { id: '393x852', w: 393, h: 852, extra: 'inset=iphone' }, // iPhone 15, from the Home Screen
  { id: '594x368', w: 594, h: 368 }, //        a phone on its side
  { id: '669x867', w: 669, h: 867 }, //        open Duo
  { id: '951x585', w: 951, h: 585 }, //        open Duo on its side
  { id: '1440x900', w: 1440, h: 900, mouse: true }, // a club PC
];
// Every main screen at every size.
const MAIN = [
  ['room', 's=room&unread=2'],
  ['chat', 's=chat'],
  ['sounds', 's=sounds'],
  ['invite', 's=invite'],
  ['check', 's=room&check=listen'],
  ['positions', 's=positions'],
  ['settings', 's=settings'],
  ['tools', 's=tools'],
];
// More states, on the phone and the computer.
const EXTRA = [
  ['alone', 's=room&n=1'],
  ['two', 's=room&n=2'],
  ['muted', 's=room&muted=1&talk='],
  ['ptt', 's=room&ptt=1&held=1&talk='],
  ['peek', 's=room&peek=1&unread=1&panel=none'],
  ['person', 's=person&p=gayrat'],
  ['words', 's=room&words=gayrat'],
  ['react', 's=room&react=gayrat:ns:malika'],
  ['pick', 's=room&pick=1'],
  ['check-done', 's=room&check=done'],
  ['checkstep', 's=checkstep'],
  ['checkstep-done', 's=checkstep&checkstep=done'],
  ['search', 's=search&q=loud'],
  ['voice', 's=group&g=voice'],
  ['delay', 's=group&g=delay'],
  ['positions-two', 's=positions&n=2'],
  ['positions-found', 's=positions&seats=found'],
  ['light', 's=room&theme=light'],
  ['light-settings', 's=settings&theme=light'],
  ['home', 's=home'],
];
const only = process.argv.slice(2);
const jobs = [];
for (const s of SIZES) for (const [name, hash] of MAIN) jobs.push({ s, name, hash });
for (const s of SIZES.filter((x) => x.id === '393x852' || x.id === '1440x900')) for (const [name, hash] of EXTRA) jobs.push({ s, name, hash });

function check() {
  const vw = innerWidth, vh = innerHeight, bad = [];
  const r = (n) => n.getBoundingClientRect();
  const shown = (n) => n && n.getClientRects().length > 0 && getComputedStyle(n).visibility !== 'hidden';
  const meet = (a, b) => !(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top);
  const box = (b) => JSON.stringify([b.left, b.top, b.right, b.bottom].map(Math.round));
  if (document.documentElement.scrollWidth > vw + 0.5) bad.push('the page scrolls sideways');
  for (const sel of ['.hdr', '.dock', '.tray.show', '.check:not([hidden])', '.panel', '.words', '.home-card']) {
    const n = document.querySelector(sel);
    if (!shown(n)) continue;
    const b = r(n);
    if (b.left < -0.5 || b.top < -0.5 || b.right > vw + 0.5 || b.bottom > vh + 0.5) bad.push(`${sel} is off screen ${box(b)}`);
  }
  const area = document.querySelector('.people-area');
  for (const p of document.querySelectorAll('.person:not([data-leaving])')) {
    const c = r(p.querySelector('.pc')), nm = r(p.querySelector('.nm'));
    for (const sel of ['.hdr', '.dock', '.check:not([hidden])', '.alone']) {
      const n = document.querySelector(sel);
      if (shown(n) && (meet(c, r(n)) || meet(nm, r(n)))) bad.push(`${p.dataset.p} touches ${sel}`);
    }
    if (area) {
      const a = r(area);
      if (c.top < a.top - 0.5 || nm.bottom > a.bottom + 0.5 || c.left < a.left - 0.5 || c.right > a.right + 0.5) bad.push(`${p.dataset.p} is cut off by the people area`);
    }
  }
  const dock = document.querySelector('.dock');
  const safeB = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--safe-b')) || 0;
  if (shown(dock) && !document.querySelector('.tray.show') && r(dock).bottom > vh - safeB + 0.5) bad.push('the dock is under the home bar');
  if (!document.fonts.check('16px Onest')) bad.push('Onest did not load');
  return bad;
}

mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch();
let failed = 0, n = 0;
for (const { s, name, hash } of jobs) {
  if (only.length && !only.includes(name)) continue;
  const ctx = await browser.newContext({ viewport: { width: s.w, height: s.h }, deviceScaleFactor: 1, hasTouch: !s.mouse });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${APP}#still=1&input=${s.mouse ? 'mouse' : 'touch'}&${hash}${s.extra ? '&' + s.extra : ''}`);
  await page.waitForSelector('html[data-ready]', { timeout: 8000 });
  await page.waitForTimeout(150);
  const bad = [...errors, ...(await page.evaluate(check))];
  await page.screenshot({ path: `${OUT}${s.id}-${name}.png` });
  await ctx.close();
  n++;
  if (bad.length) { failed++; console.log(`FAIL ${s.id}-${name}: ${bad.join('; ')}`); }
  else console.log(`ok   ${s.id}-${name}`);
}
await browser.close();
console.log(`${n} shots, ${failed} with problems`);
process.exit(failed ? 1 : 0);
