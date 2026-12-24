// Callout shell screens: every screen, in every size, theme, input and safe area, with geometry asserted and PNGs saved.
//
//   BASE_URL=http://127.0.0.1:8120 node screens.mjs                 everything, chromium and webkit
//   node screens.mjs --quick                                         fewer sizes, chromium only
//   node screens.mjs --browsers=chromium --only=room                 pick browsers / scenario names
//
// What runs (design/SPEC-one-room.md, "Done means"):
//   Home (first visit, one room, three rooms with people through a mocked /api/peek), the invite page,
//   a room with 1, 3 and 8 people (raw WebSocket joins keep the others in), chat with messages,
//   every tray (settings and each of its steps, sounds, chat, invite, channels, new channel, new room, join,
//   person), each at the top, the middle and the end of its content.
//   13 viewports x light/dark x touch/mouse x 3 safe-area sets (touch).
// Asserted in every state: no horizontal scroll; every interactive thing inside the viewport and the safe area and not cut off;
//   no person touching the dock or the header; trays fully visible with 16 px (touch 8 px) margins; at least 14 px between a tray's
//   title and its scrolling content at every scroll position; 24 px at the end of the content; touch targets at least 44 px
//   (hit areas drawn with ::before count). Then resize continuity: 382x580 to 951x585 and back, nothing lost.
// PNGs go to e2e/screenshots/ (scr-*.png) and contact sheets to e2e/screenshots/sheet-*.png.
import { chromium, webkit } from 'playwright';
import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BASE_URL = (process.env.BASE_URL || 'http://127.0.0.1:8120').replace(/\/$/, '');
const WS_URL = BASE_URL.replace(/^http/, 'ws') + '/ws';
const DIR = process.env.SHOTS_DIR || path.join(path.dirname(fileURLToPath(import.meta.url)), 'screenshots');
const args = new Map(process.argv.slice(2).map((a) => a.replace(/^--/, '').split('=')).map(([k, v]) => [k, v ?? true]));
const QUICK = args.has('quick');
const ONLY = args.get('only') ? String(args.get('only')).split(',') : null;
const BROWSERS = (args.get('browsers') ? String(args.get('browsers')).split(',') : QUICK ? ['chromium'] : ['chromium', 'webkit']);
const SHOTS = !args.has('no-shots');
const THEMES = args.get('themes') ? String(args.get('themes')).split(',') : ['dark', 'light'];
const INPUTS = args.get('inputs') ? String(args.get('inputs')).split(',') : ['touch', 'mouse'];
const tag = randomBytes(3).toString('hex');

const VIEWPORTS = [
  [375, 667], [402, 874], [440, 956], [874, 402], [382, 580], [594, 368], [669, 867],
  [951, 585], [385, 571], [820, 1180], [1180, 820], [1280, 720], [1728, 1000],
];
const QUICK_VIEWPORTS = [[402, 874], [874, 402], [382, 580], [594, 368], [951, 585], [1280, 720]];
const VP_ARG = args.get('vps') ? String(args.get('vps')).split(',').map((v) => v.split('x').map(Number)) : null;
const INSETS = { none: [0, 0, 0, 0], iphone: [62, 0, 34, 0], landscape: [0, 62, 21, 62], duo: [0, 84, 20, 0] };
// A safe area only exists where the device has it: the notch in portrait, the sides in landscape, the hinge side on the Duo.
const INSET_SIZES = {
  iphone: [[375, 667], [402, 874], [440, 956], [382, 580], [385, 571]],
  landscape: [[874, 402], [594, 368], [951, 585]],
  duo: [[382, 580], [594, 368], [669, 867], [385, 571], [951, 585]],
};
const PHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';

// The sizes where every step of Settings and every small tray is toured; elsewhere the main trays only.
const DEEP = [[402, 874], [874, 402], [382, 580], [594, 368], [951, 585], [820, 1180], [1280, 720], [1728, 1000]];

// Which states get PNGs (the rest are asserted only).
const SHOT_PLAN = [
  { input: 'touch', theme: 'dark', inset: 'none', vps: [[375, 667], [402, 874], [874, 402], [382, 580], [594, 368], [820, 1180]] },
  { input: 'touch', theme: 'dark', inset: 'iphone', vps: [[402, 874], [440, 956]] },
  { input: 'touch', theme: 'dark', inset: 'landscape', vps: [[874, 402]] },
  { input: 'touch', theme: 'dark', inset: 'duo', vps: [[382, 580], [669, 867]] },
  { input: 'touch', theme: 'light', inset: 'none', vps: [[402, 874], [874, 402]] },
  { input: 'mouse', theme: 'dark', inset: 'none', vps: [[951, 585], [1280, 720], [1728, 1000]] },
  { input: 'mouse', theme: 'light', inset: 'none', vps: [[1280, 720]] },
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const failures = [];
let checks = 0;
function fail(where, what) {
  failures.push(`${where}: ${what}`);
}
function note(msg) {
  console.log(msg);
}

// ---------------------------------------------------------------- the others in a room: raw WebSocket joins

const NAMES = ['Aziza', 'Bekzod', 'Gʻayrat', 'Malika', 'Sardor', 'Dilnoza', 'Timur', 'Nodira'];
class Bot {
  constructor(space, name, color) {
    this.space = space;
    this.name = name;
    this.color = color;
    this.ws = new WebSocket(`${WS_URL}?space=${encodeURIComponent(space)}`);
    this.ready = new Promise((resolve) => {
      this.ws.addEventListener('open', () => {
        this.send({ t: 'join', space, name, password: '', muted: false, deafened: false, color });
        this.timer = setInterval(() => this.send({ t: 'ping' }), 10_000);
      });
      this.ws.addEventListener('message', (e) => {
        try {
          if (JSON.parse(String(e.data)).t === 'welcome') resolve();
        } catch { /* ignore */ }
      });
      setTimeout(resolve, 4000);
    });
  }
  send(m) {
    if (this.ws.readyState === 1) this.ws.send(JSON.stringify(m));
  }
  close() {
    clearInterval(this.timer);
    this.ws.close();
  }
}
const bots = [];
async function people(space, n, chat = false) {
  const made = Array.from({ length: n }, (_, i) => new Bot(space, NAMES[i % NAMES.length], (i * 2 + 1) % 9));
  bots.push(...made);
  await Promise.all(made.map((b) => b.ready));
  if (chat) {
    const says = ['Ready when you are', 'Who has the smoke on B?', 'Gʻayrat, push mid with me', 'Nice one!', 'Eco round, save everything'];
    for (let i = 0; i < says.length; i++) made[i % made.length].send({ t: 'chat', text: says[i] });
    await sleep(300);
  }
}

// ---------------------------------------------------------------- contexts and pages

const PEEK = (rooms) => ({
  rooms: Object.fromEntries(rooms.map((r, i) => [r, i === 0 ? { n: 2, locked: false, people: [{ name: 'Gʻayrat', color: 3 }, { name: 'Malika', color: 5 }] } : i === 1 ? { n: 0, locked: false, people: [] } : { n: 6, locked: false, people: [1, 2, 4, 6, 7, 0].map((c, k) => ({ name: NAMES[k], color: c })) }])),
});
const RECENT = (names) => names.map((space, i) => ({ space, at: Date.now() - (i + 1) * 3_600_000, name: 'Jalol', color: ['violet', 'orange', 'teal'][i % 3], glyph: ['moon', 'flame', 'bolt'][i % 3] }));

async function makePage(ctx, { theme, nick = 'Jalol', recent = [], url, oneChannel = false }) {
  const page = await ctx.newPage();
  if (oneChannel) {
    // New rooms start with one channel (the backend change): fold the server's channel list into one for this page.
    await page.routeWebSocket(/\/ws(\?|$)/, (ws) => {
      const server = ws.connectToServer();
      ws.onMessage((m) => server.send(m));
      server.onMessage((m) => {
        try {
          const j = JSON.parse(String(m));
          if ((j.t === 'welcome' || j.t === 'space') && Array.isArray(j.channels) && j.channels.length) {
            const one = { ...j.channels[0], members: j.channels.flatMap((c) => c.members) };
            j.channels = [one];
            if (j.t === 'welcome') j.channel = one.id;
            return ws.send(JSON.stringify(j));
          }
        } catch { /* not JSON */ }
        ws.send(m);
      });
    });
  }
  await page.addInitScript(
    ({ theme, nick, recent }) => {
      localStorage.setItem('callout.settings.v2', JSON.stringify(nick ? { theme, nickname: nick } : { theme }));
      localStorage.setItem('callout.recent.v1', JSON.stringify(recent));
      navigator.mediaDevices.getUserMedia = async () => new AudioContext().createMediaStreamDestination().stream;
    },
    { theme, nick, recent },
  );
  await page.route('**/api/peek*', (route) => {
    const rooms = (new URL(route.request().url()).searchParams.get('rooms') || '').split(',').filter(Boolean);
    route.fulfill({ json: PEEK(rooms) });
  });
  page.on('pageerror', (e) => fail(`page error at ${page.url()}`, e.message));
  await page.goto(BASE_URL + url, { waitUntil: 'domcontentloaded' });
  return page;
}

// ---------------------------------------------------------------- measuring (runs in the page)

/** Returns a list of problems. `want` says what is expected on screen right now. */
function measure(want) {
  const out = [];
  const W = innerWidth;
  const H = innerHeight;
  const root = document.documentElement;
  const probe = document.createElement('div');
  probe.style.cssText = 'position:fixed;visibility:hidden;pointer-events:none;padding:var(--safe-t) var(--safe-r) var(--safe-b) var(--safe-l)';
  root.appendChild(probe);
  const ps = getComputedStyle(probe);
  const safe = { t: parseFloat(ps.paddingTop) || 0, r: parseFloat(ps.paddingRight) || 0, b: parseFloat(ps.paddingBottom) || 0, l: parseFloat(ps.paddingLeft) || 0 };
  probe.remove();
  const eps = 0.6;
  const touch = root.dataset.input === 'touch';
  const R = (el) => el.getBoundingClientRect();
  const name = (el) => `${el.tagName.toLowerCase()}${el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : ''}${el.getAttribute('aria-label') ? `[${el.getAttribute('aria-label').slice(0, 24)}]` : el.textContent ? `"${el.textContent.trim().slice(0, 20)}"` : ''}`;
  const hidden = (el) => !!el.closest('[aria-hidden="true"], [hidden], .sr, .prev, .fly');
  const shown = (el) => {
    const r = R(el);
    if (r.width < 1 || r.height < 1) return false;
    for (let n = el; n && n !== root; n = n.parentElement) {
      const s = getComputedStyle(n);
      if (s.display === 'none' || s.visibility === 'hidden' || +s.opacity === 0) return false;
    }
    return true;
  };

  if (root.scrollWidth > W + 0.5 || document.body.scrollWidth > W + 0.5) out.push(`horizontal scroll: page ${Math.max(root.scrollWidth, document.body.scrollWidth)} > ${W}`);
  document.querySelectorAll('.view, .room, .stage, .people-area').forEach((v) => {
    if (shown(v) && v.scrollWidth > v.clientWidth + 1 && getComputedStyle(v).overflowX !== 'auto') out.push(`horizontal overflow in ${name(v)}: ${v.scrollWidth} > ${v.clientWidth}`);
  });

  // The clip of an element: the viewport, narrowed by every ancestor that clips. `axis` says whether a clip can be scrolled away.
  const clipOf = (el) => {
    let box = { l: 0, t: 0, r: W, b: H };
    const scroll = { x: false, y: false };
    for (let n = el.parentElement; n && n !== root; n = n.parentElement) {
      const s = getComputedStyle(n);
      const ox = s.overflowX !== 'visible';
      const oy = s.overflowY !== 'visible';
      if (!ox && !oy) continue;
      if (/\btray\b/.test(n.className) === false && n.classList.contains('rcard') && s.contain.includes('paint') === false) continue;
      const r = R(n);
      const nb = { l: ox ? r.left : -Infinity, r: ox ? r.right : Infinity, t: oy ? r.top : -Infinity, b: oy ? r.bottom : Infinity };
      box = { l: Math.max(box.l, nb.l), r: Math.min(box.r, nb.r), t: Math.max(box.t, nb.t), b: Math.min(box.b, nb.b) };
      if (ox && n.scrollWidth > n.clientWidth + 1 && /auto|scroll/.test(s.overflowX)) scroll.x = true;
      if (oy && n.scrollHeight > n.clientHeight + 1 && /auto|scroll/.test(s.overflowY)) scroll.y = true;
    }
    return { box, scroll };
  };

  const SEL = 'button, a[href], input:not([type=hidden]), select, textarea, [role=button], [role=radio], [role=tab], [role=switch], summary, [tabindex]:not([tabindex="-1"])';
  const seen = new Set();
  document.querySelectorAll(SEL).forEach((el) => {
    if (seen.has(el) || hidden(el) || !shown(el)) return;
    seen.add(el);
    const r = R(el);
    const { box, scroll } = clipOf(el);
    const vis = { l: Math.max(r.left, box.l), r: Math.min(r.right, box.r), t: Math.max(r.top, box.t), b: Math.min(r.bottom, box.b) };
    if (vis.r - vis.l < 1 || vis.b - vis.t < 1) return; // scrolled out of its container: reachable by scrolling
    const cutX = vis.r - vis.l < r.width - eps;
    const cutY = vis.b - vis.t < r.height - eps;
    if (cutX && !scroll.x) out.push(`cut off sideways: ${name(el)}`);
    if (cutY && !scroll.y) out.push(`cut off vertically: ${name(el)}`);
    if (!cutX && r.left < safe.l - eps) out.push(`inside the left inset: ${name(el)} (${r.left.toFixed(1)} < ${safe.l})`);
    if (!cutX && r.right > W - safe.r + eps) out.push(`inside the right inset: ${name(el)} (${r.right.toFixed(1)} > ${W - safe.r})`);
    if (!scroll.y && r.top < safe.t - eps) out.push(`inside the top inset: ${name(el)} (${r.top.toFixed(1)} < ${safe.t})`);
    if (!scroll.y && r.bottom > H - safe.b + eps) out.push(`inside the bottom inset: ${name(el)} (${r.bottom.toFixed(1)} > ${H - safe.b})`);
    if (touch && !el.closest('.rcard.fly')) {
      let w = r.width;
      let h = r.height;
      const field = el.matches('input, textarea') ? el.closest('.field, .chat-in') : null;
      if (field) {
        const fr = R(field);
        w = fr.width;
        h = fr.height;
      } else {
        const ps = getComputedStyle(el, '::before');
        if (ps.content !== 'none' && ps.position === 'absolute') {
          const l = Math.min(r.left, r.left + parseFloat(ps.left || 0));
          const t = Math.min(r.top, r.top + parseFloat(ps.top || 0));
          const rr = Math.max(r.right, r.left + parseFloat(ps.left || 0) + parseFloat(ps.width || 0));
          const bb = Math.max(r.bottom, r.top + parseFloat(ps.top || 0) + parseFloat(ps.height || 0));
          w = rr - l;
          h = bb - t;
        }
      }
      if (w < 44 - eps || h < 44 - eps) out.push(`touch target ${w.toFixed(0)}x${h.toFixed(0)} < 44: ${name(el)}`);
    }
  });

  // People never touch the dock or the header.
  const area = document.querySelector('.people-area');
  if (area && shown(area)) {
    const ar = R(area);
    const others = [...document.querySelectorAll('.dock, .hdr, .nudge, .ptt-chip')].filter(shown);
    document.querySelectorAll('.person').forEach((p) => {
      const r = R(p);
      const vis = { l: Math.max(r.left, ar.left), r: Math.min(r.right, ar.right), t: Math.max(r.top, ar.top), b: Math.min(r.bottom, ar.bottom) };
      if (vis.r <= vis.l || vis.b <= vis.t) return;
      for (const o of others) {
        const q = R(o);
        if (vis.l < q.right - 0.5 && vis.r > q.left + 0.5 && vis.t < q.bottom - 0.5 && vis.b > q.top + 0.5) out.push(`${name(p)} overlaps ${name(o)}`);
      }
    });
    // Everybody fits unless the area scrolls (only when 56 px does not fit).
    const n = document.querySelectorAll('.person:not(.leaving)').length;
    const ppl = document.querySelector('.people');
    if (ppl && area.scrollHeight > area.clientHeight + 2) {
      const size = parseFloat(getComputedStyle(ppl).getPropertyValue('--ps')) || 0;
      if (size > 57) out.push(`people area scrolls although the circles are ${size}px (${n} people)`);
    }
  }

  // Layout and dock are where the spec puts them.
  const dock = document.querySelector('.dock');
  if (dock && shown(dock)) {
    const r = R(dock);
    if (r.left < safe.l - eps || r.right > W - safe.r + eps || r.top < safe.t - eps || r.bottom > H - safe.b + eps) out.push(`dock outside the safe area ${JSON.stringify(r)}`);
  }

  // Trays.
  const trays = [...document.querySelectorAll('.tray.show')].filter(shown);
  if (want.tray && trays.length === 0) out.push('a tray was expected, none is on screen');
  for (const t of trays) {
    const r = R(t);
    const mouse = !touch;
    const m = mouse ? 16 : 8;
    const lim = { l: Math.max(m, safe.l), r: W - Math.max(m, safe.r), t: Math.max(m, safe.t), b: H - Math.max(m, safe.b) };
    if (r.left < lim.l - eps || r.right > lim.r + eps || r.top < lim.t - eps || r.bottom > lim.b + eps) {
      out.push(`tray not fully visible with ${m}px margins: ${[r.left, r.top, r.right, r.bottom].map((v) => v.toFixed(1))} in ${JSON.stringify(lim)}`);
    }
    const panes = [...t.querySelectorAll('.pane')];
    const pane = panes[panes.length - 1];
    const title = t.querySelector('.t-title');
    if (pane && title && title.textContent.trim()) {
      const gap = R(pane).top - R(title).bottom;
      if (gap < 14 - eps) out.push(`gap between title and content ${gap.toFixed(1)} < 14 (scrollTop ${Math.round(pane.scrollTop)})`);
      // The content below the title never rises above the pane.
      const first = [...pane.querySelectorAll('*')].find((e) => shown(e) && R(e).height > 0);
      if (first && R(first).top < R(pane).top - 0.5 && pane.scrollTop < 1) out.push('content starts above its pane');
    }
    if (pane) {
      const atEnd = pane.scrollHeight - pane.scrollTop - pane.clientHeight < 2;
      if (atEnd && pane.scrollHeight > pane.clientHeight + 2) {
        let bottom = -Infinity;
        pane.querySelectorAll('*').forEach((e) => {
          if (getComputedStyle(e).position === 'absolute' && !e.closest('.rcard')) return;
          if (shown(e)) bottom = Math.max(bottom, R(e).bottom);
        });
        const space = R(pane).bottom - bottom;
        if (space < 24 - 1.5) out.push(`only ${space.toFixed(1)}px after the end of the content, wanted 24`);
      }
    }
  }
  if (want.noTray && trays.length) out.push('a tray is open that should be closed');
  return out;
}

async function check(page, where, want = {}) {
  checks++;
  let problems;
  try {
    problems = await page.evaluate(measure, want);
  } catch (e) {
    problems = [`measure failed: ${e.message}`];
  }
  const seen = new Set();
  for (const p of problems) {
    if (seen.has(p)) continue;
    seen.add(p);
    fail(where, p);
  }
}

// ---------------------------------------------------------------- driving

const settled = async (page, ms = 160) => {
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  await sleep(ms);
};

async function resize(pages, [w, h], inset) {
  await Promise.all(
    pages.map(async (p) => {
      await p.setViewportSize({ width: w, height: h });
      await p.evaluate(([t, r, b, l]) => {
        const s = document.documentElement.style;
        s.setProperty('--safe-t', t + 'px');
        s.setProperty('--safe-r', r + 'px');
        s.setProperty('--safe-b', b + 'px');
        s.setProperty('--safe-l', l + 'px');
        window.dispatchEvent(new Event('resize'));
      }, inset);
    }),
  );
  await sleep(220);
}

async function closeTrays(page) {
  for (let i = 0; i < 4; i++) {
    const open = await page.locator('.tray.show').count();
    if (!open) return;
    await page.keyboard.press('Escape');
    await sleep(200);
  }
  if (await page.locator('.tray.show').count()) {
    await page.locator('.tray.show .close').first().click({ timeout: 1500 }).catch(() => undefined);
    await sleep(300);
  }
}

async function trayReady(page) {
  try {
    await page.locator('.tray.show').last().waitFor({ state: 'visible', timeout: 4000 });
  } catch {
    return false;
  }
  // Wait until it stops moving.
  let last = '';
  for (let i = 0; i < 20; i++) {
    const now = await page.evaluate(() => {
      const t = document.querySelector('.tray.show');
      if (!t) return '';
      const r = t.getBoundingClientRect();
      return [r.left, r.top, r.width, r.height].map((v) => v.toFixed(1)).join();
    });
    if (now && now === last) return true;
    last = now;
    await sleep(70);
  }
  return true;
}

/** Opens a tray with `open`, checks it at the top, the middle and the end, and saves PNGs when `shot` is given. */
async function tour(page, where, open, shot) {
  try {
    await closeTrays(page);
    await open();
  } catch (e) {
    return fail(where, `could not open: ${e.message.split('\n')[0]}`);
  }
  if (!(await trayReady(page))) return fail(where, 'the tray did not open');
  await check(page, `${where} top`, { tray: true });
  if (shot) await shot(`${where.split(' ').pop()}-top`);
  const scroll = await page.evaluate(() => {
    const panes = [...document.querySelectorAll('.tray.show .pane')];
    const p = panes[panes.length - 1];
    return p ? { max: p.scrollHeight - p.clientHeight } : { max: 0 };
  });
  if (scroll.max > 4) {
    for (const [label, f] of [['middle', 0.5], ['end', 1]]) {
      await page.evaluate((f) => {
        const panes = [...document.querySelectorAll('.tray.show .pane')];
        const p = panes[panes.length - 1];
        p.scrollTop = (p.scrollHeight - p.clientHeight) * f;
        p.dispatchEvent(new Event('scroll'));
      }, f);
      await sleep(120);
      await check(page, `${where} ${label}`, { tray: true });
      if (shot) await shot(`${where.split(' ').pop()}-${label}`);
    }
  }
}

// ---------------------------------------------------------------- one browser, one input, one theme

async function runConfig(browserType, input, theme, plan) {
  const touch = input === 'touch';
  const label = `${browserType.name()}/${input}/${theme}`;
  const browser = await browserType.launch(browserType === chromium ? { args: ['--autoplay-policy=no-user-gesture-required'] } : {});
  const ctx = await browser.newContext({
    viewport: { width: 402, height: 874 },
    hasTouch: touch,
    isMobile: touch,
    deviceScaleFactor: 2,
    colorScheme: theme,
    permissions: browserType === chromium ? ['microphone'] : [],
    reducedMotion: 'reduce',
    ...(touch ? { userAgent: PHONE_UA } : {}),
  });
  const key = `${tag}-${browserType.name()[0]}${input[0]}${theme[0]}`;
  const rooms = { r1: `scr-${key}-a`, r3: `scr-${key}-b`, r8: `scr-${key}-c`, inv: `scr-${key}-d-9x4k` };
  await people(rooms.r3, 2, true);
  await people(rooms.r8, 7);
  await people(rooms.inv, 2);
  const homes = RECENT([`evening-squad-7kx3`, `friday-five`, `lan-night-2abc`]);
  const pages = {
    first: await makePage(ctx, { theme, nick: '', url: '/' }),
    one: await makePage(ctx, { theme, recent: homes.slice(0, 1), url: '/' }),
    three: await makePage(ctx, { theme, recent: homes, url: '/' }),
    invite: await makePage(ctx, { theme, url: `/r/${rooms.inv}` }),
  };
  const roomPages = {};
  for (const [k, room] of [['r1', rooms.r1], ['r3', rooms.r3], ['r8', rooms.r8]]) {
    const page = await makePage(ctx, { theme, url: `/r/${room}`, oneChannel: k === 'r1' });
    await page.getByRole('button', { name: /^join$/i }).first().click({ timeout: 10_000 });
    await page.locator('.pg-room').waitFor({ timeout: 15_000 });
    roomPages[k] = page;
  }
  // The chat messages and the other people take a moment to arrive.
  await sleep(1200);
  const all = [...Object.values(pages), ...Object.values(roomPages)];
  const first = pages.first;

  for (const [insetName, vps] of plan) {
    const inset = INSETS[insetName];
    for (const vp of vps) {
      const where = `${label} ${vp.join('x')} ${insetName}`;
      const shoot = SHOTS && SHOT_PLAN.some((s) => s.input === input && s.theme === theme && s.inset === insetName && s.vps.some((v) => v[0] === vp[0] && v[1] === vp[1]));
      const snap = (page, name) => page.screenshot({ path: path.join(DIR, `scr-${vp.join('x')}-${theme}-${input}-${insetName}-${name}.png`) }).catch(() => undefined);
      await resize(all, vp, inset);
      const on = (n) => !ONLY || ONLY.includes(n);
      const deep = insetName === 'none' && DEEP.some((v) => v[0] === vp[0] && v[1] === vp[1]);
      const trays = theme === 'dark' || shoot;

      if (on('home')) {
        await check(pages.first, `${where} home first`, { noTray: true });
        await check(pages.one, `${where} home one`, { noTray: true });
        await check(pages.three, `${where} home three`, { noTray: true });
        if (shoot) for (const [n, p] of [['home-first', pages.first], ['home-one', pages.one], ['home-three', pages.three]]) await snap(p, n);
        // The trays of Home.
        const sh = shoot ? (n) => snap(pages.three, `home-${n}`) : null;
        await tour(pages.three, `${where} newroom`, () => pages.three.getByRole('button', { name: /^new room$/i }).first().click(), sh);
        await tour(pages.three, `${where} join`, () => pages.three.getByRole('button', { name: /^join with a link$/i }).first().click(), sh);
        if (touch) await tour(pages.three, `${where} homescreen`, () => pages.three.getByRole('button', { name: /home screen/i }).first().click(), sh);
        await tour(pages.three, `${where} settings-home`, () => pages.three.getByRole('button', { name: /^settings$/i }).first().click(), sh);
        if (deep) await tour(first, `${where} start`, () => first.getByRole('button', { name: /^settings$/i }).first().click(), shoot ? (n) => snap(first, `first-${n}`) : null);
        await closeTrays(pages.three);
        await closeTrays(first);
      }
      if (on('invite')) {
        await check(pages.invite, `${where} invite`, { noTray: true });
        if (shoot) await snap(pages.invite, 'invite');
      }
      if (on('room')) {
        for (const k of ['r1', 'r3', 'r8']) {
          await closeTrays(roomPages[k]);
          await check(roomPages[k], `${where} room ${k.slice(1)}`, { noTray: true });
          if (shoot) await snap(roomPages[k], `room-${k.slice(1)}`);
        }
      }
      if (on('trays') && trays) {
        const p = roomPages.r3;
        const sh = shoot ? (n) => snap(p, `tray-${n}`) : null;
        const dock = (name) => () => p.locator('.dock').getByRole('button', { name }).first().click();
        await tour(p, `${where} sounds`, dock(/^sounds/i), sh);
        await tour(p, `${where} chat`, dock(/^chat/i), sh);
        await tour(p, `${where} settings`, dock(/^settings$/i), sh);
        await tour(p, `${where} invite-tray`, () => p.getByRole('button', { name: /^invite$/i }).first().click(), sh);
        await tour(p, `${where} person`, () => p.locator('.person:not([data-self])').first().click(), sh);
        if (deep) await tour(p, `${where} you`, () => p.locator('.person[data-self]').first().click(), sh);
        // The + sits in the header once a room has a second channel.
        if (await p.getByRole('button', { name: /^new channel$/i }).count()) await tour(p, `${where} newchannel`, () => p.getByRole('button', { name: /^new channel$/i }).first().click(), sh);
        // One channel: the sub line is a button that opens Channels.
        const one = roomPages.r1;
        await tour(one, `${where} channels`, () => one.locator('.hdr .chan').first().click(), shoot ? (n) => snap(one, `tray-${n}`) : null);
        // Every step of Settings.
        await closeTrays(p);
        await dock(/^settings$/i)();
        if (deep && (await trayReady(p))) {
          const rows = await p.locator('.tray.show .pane button.ui-row').count();
          for (let i = 0; i < Math.min(rows, 16); i++) {
            const row = p.locator('.tray.show .pane button.ui-row').nth(i);
            const text = ((await row.textContent().catch(() => '')) || `row${i}`).trim().split(/\s+/)[0].toLowerCase().replace(/[^a-z0-9]/g, '') || `row${i}`;
            await tour(p, `${where} settings-${i}-${text}`, async () => {
              if (i > 0 || !(await p.locator('.tray.show .pane button.ui-row').nth(i).isVisible())) {
                // Back to the list first.
                await closeTrays(p);
                await dock(/^settings$/i)();
                await trayReady(p);
              }
              await p.locator('.tray.show .pane button.ui-row').nth(i).click();
            }, sh);
          }
        }
        await closeTrays(p);
      }
    }
  }

  // Resize continuity: a draft in chat and an open tray survive 382x580 -> 951x585 -> 382x580.
  if (!ONLY || ONLY.includes('resize')) {
    if (!QUICK || input === 'touch') {
      const p = roomPages.r3;
      const where = `${label} resize`;
      await resize([p], [382, 580], INSETS.none);
      await closeTrays(p);
      await p.locator('.dock').getByRole('button', { name: /^chat/i }).first().click();
      await trayReady(p);
      const field = () => p.locator('#chat-input').last();
      await field().fill('half a message');
      const messagesBefore = await p.locator('.chat .msg, .chat [data-msg], .chat li').count();
      await resize([p], [951, 585], INSETS.none);
      await sleep(500);
      const value = await field().inputValue().catch(() => null);
      if (value !== 'half a message') fail(where, `draft lost on the way to 951x585: ${JSON.stringify(value)}`);
      if (await p.locator('.tray.show').count()) fail(where, 'the chat tray should have moved into the side panel');
      if (!(await p.locator('.rm-panel').count())) fail(where, 'no side panel at 951x585');
      await check(p, `${where} 951x585`, { noTray: true });
      await field().fill('half a message, and more');
      await resize([p], [382, 580], INSETS.none);
      await sleep(400);
      await p.locator('.dock').getByRole('button', { name: /^chat/i }).first().click();
      await trayReady(p);
      const back = await field().inputValue().catch(() => null);
      if (back !== 'half a message, and more') fail(where, `draft lost on the way back: ${JSON.stringify(back)}`);
      const messagesAfter = await p.locator('.chat .msg, .chat [data-msg], .chat li').count();
      if (messagesAfter < messagesBefore) fail(where, `messages lost: ${messagesBefore} -> ${messagesAfter}`);
      await check(p, `${where} 382x580 chat`, { tray: true });
      await closeTrays(p);
      // An open Settings tray re-fits through the resize.
      await p.locator('.dock').getByRole('button', { name: /^settings$/i }).first().click();
      await trayReady(p);
      for (const vp of [[951, 585], [382, 580], [594, 368], [382, 580]]) {
        await resize([p], vp, INSETS.none);
        await sleep(450);
        await check(p, `${where} settings open at ${vp.join('x')}`, { tray: true });
      }
      await closeTrays(p);
    }
  }

  await ctx.close();
  await browser.close();
}

// ---------------------------------------------------------------- contact sheets

async function sheets() {
  const files = (await readdir(DIR)).filter((f) => /^scr-.*\.png$/.test(f)).sort();
  if (!files.length) return;
  const groups = new Map();
  for (const f of files) {
    const m = /^scr-(\d+x\d+)-(\w+)-(\w+)-(\w+)-/.exec(f);
    const g = m ? `${m[1]}-${m[2]}-${m[3]}-${m[4]}` : 'other';
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(f);
  }
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 2400, height: 1000 } });
  let n = 0;
  for (const [g, list] of groups) {
    for (let i = 0; i < list.length; i += 12) {
      const chunk = list.slice(i, i + 12);
      const html = `<body style="margin:0;background:#222;font:12px system-ui;color:#ccc"><div style="display:flex;flex-wrap:wrap;gap:12px;padding:12px">${chunk
        .map((f) => `<figure style="margin:0"><img src="file://${path.join(DIR, f)}" style="height:560px;display:block"/><figcaption>${f.replace(/^scr-|\.png$/g, '')}</figcaption></figure>`)
        .join('')}</div></body>`;
      await page.setContent(html);
      await page.waitForFunction(() => [...document.images].every((im) => im.complete));
      await page.screenshot({ path: path.join(DIR, `sheet-${g}-${String(i / 12 + 1)}.png`), fullPage: true });
      n++;
    }
  }
  await browser.close();
  note(`${n} contact sheets in ${DIR}`);
}

// ---------------------------------------------------------------- main

await mkdir(DIR, { recursive: true });
for (const f of await readdir(DIR)) if (/^(scr|sheet)-.*\.png$/.test(f)) await import('node:fs/promises').then((m) => m.rm(path.join(DIR, f)));
try {
  const r = await fetch(BASE_URL + '/');
  if (!r.ok) throw new Error(String(r.status));
} catch (e) {
  console.error(`Cannot reach Callout at ${BASE_URL} (${e.message}).`);
  process.exit(2);
}

const started = Date.now();
const vps = VP_ARG ?? (QUICK ? QUICK_VIEWPORTS : VIEWPORTS);
for (const bname of BROWSERS) {
  const type = bname === 'webkit' ? webkit : chromium;
  // WebKit gets the sizes that matter on iPhone and a desktop.
  const wkVps = [[402, 874], [874, 402], [382, 580], [951, 585], [1280, 720]];
  const use = VP_ARG ?? (bname === 'webkit' ? wkVps : vps);
  for (const theme of THEMES) {
    for (const input of INPUTS) {
      const has = (v, list) => list.some((x) => x[0] === v[0] && x[1] === v[1]);
      const plan = input === 'touch'
        ? [['none', use], ...['iphone', 'landscape', 'duo'].map((n) => [n, use.filter((v) => has(v, INSET_SIZES[n]))])]
        : [['none', use]];
      const t0 = Date.now();
      try {
        await runConfig(type, input, theme, plan);
      } catch (e) {
        fail(`${bname}/${input}/${theme}`, `run aborted: ${e.stack?.split('\n').slice(0, 3).join(' | ')}`);
      }
      note(`${bname}/${input}/${theme}: ${((Date.now() - t0) / 1000).toFixed(0)}s, ${failures.length} problems so far`);
    }
  }
}
bots.forEach((b) => b.close());
if (SHOTS) await sheets();

const dedupe = new Map();
for (const f of failures) {
  const [where, ...rest] = f.split(': ');
  const what = rest.join(': ').replace(/-?\d+(\.\d+)?/g, '#');
  const k = what;
  if (!dedupe.has(k)) dedupe.set(k, { example: f, count: 0, wheres: new Set() });
  const d = dedupe.get(k);
  d.count++;
  d.wheres.add(where.replace(/^\S+ /, '').split(' ').slice(0, 3).join(' '));
}
await writeFile(path.join(DIR, 'screens-report.txt'), failures.join('\n') + '\n');
console.log(`\n${checks} states checked in ${((Date.now() - started) / 1000).toFixed(0)}s.`);
if (failures.length) {
  console.log(`${failures.length} problems in ${dedupe.size} kinds (full list: e2e/screenshots/screens-report.txt):`);
  for (const d of [...dedupe.values()].sort((a, b) => b.count - a.count).slice(0, 40)) console.log(`  x${d.count}  ${d.example}`);
  process.exit(1);
}
console.log('All geometry assertions hold.');
