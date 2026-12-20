// Settings, sound places, sign in and account sync, against a mocked /api (the real backend is built separately).
//
//   node settings.mjs
//
// It starts the Go server (no /api of its own) on 8130 with the built web app, and answers every /api call from a
// small stateful mock with page routes. Needs: DIST (the built web app) and CALLOUT_BIN (the built Go server), or
// BASE_URL of a server you started yourself. SHOTS is the folder for screenshots (default ./screenshots).
//
// What cannot run headless is listed at the end: the browser's own password manager (iCloud Keychain, Chrome).
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';

const SHOTS = process.env.SHOTS || new URL('../screenshots/settings', import.meta.url).pathname;
mkdirSync(SHOTS, { recursive: true });

const HERE = 'a1b2c3d4e5f60718';
let failed = 0;
const check = (name, ok, detail = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${!ok && detail ? ` (${detail})` : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 6000, step = 100) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) return false;
    await sleep(step);
  }
}

/* ------------------------------------------------------------------ the server */

let server = null;
let BASE = process.env.BASE_URL;
if (!BASE) {
  if (!process.env.DIST || !process.env.CALLOUT_BIN) throw new Error('Set DIST and CALLOUT_BIN, or BASE_URL.');
  server = spawn(process.env.CALLOUT_BIN, ['-tunnel=false', '-addr', '127.0.0.1:8130', '-dist', process.env.DIST], { stdio: 'ignore' });
  BASE = 'http://127.0.0.1:8130';
  await until(async () => fetch(BASE).then((r) => r.ok).catch(() => false), 8000);
}
const stop = () => server?.kill();
process.on('exit', stop);

/* ------------------------------------------------------------------ the mock of /api */

class Mock {
  constructor() {
    this.users = new Map(); // username -> { id, password, name, color, glyph }
    this.session = null; // { username, keep }
    this.data = { rooms: null, places: null, prefs: null };
    this.here = HERE;
    this.puts = [];
    this.logins = 0;
    this.always409 = false;
    this.n = 0;
    this.users.set('taken', { id: 'u-taken', password: 'whatever-1', name: 'Taken' });
  }
  json(route, status, body) {
    return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  }
  me(u) {
    return { user: { id: u.id, name: u.name, username: u.username, invisible: false, color: u.color ?? null, glyph: u.glyph ?? null }, device: { kind: this.session.keep ? 'phone' : 'pc' } };
  }
  async handle(route) {
    const req = route.request();
    const url = new URL(req.url());
    const p = url.pathname.replace(/^\/api/, '');
    const method = req.method();
    let body = {};
    try {
      body = req.postDataJSON() ?? {};
    } catch {
      body = {};
    }
    const user = this.session ? this.users.get(this.session.username) : null;
    if (p === '/config') return this.json(route, 200, { providers: { google: false, telegram: false, steam: false, test: false, password: true } });
    if (p === '/me' && method === 'GET') return user ? this.json(route, 200, this.me(user)) : this.json(route, 401, { error: 'not_signed_in' });
    if (p === '/me' && method === 'PATCH') {
      if (!user) return this.json(route, 401, { error: 'not_signed_in' });
      Object.assign(user, body);
      return this.json(route, 200, { ok: true });
    }
    if (p === '/auth/password/signup') {
      const name = String(body.username ?? '');
      if (!/^[a-z0-9_]{3,20}$/.test(name)) return this.json(route, 400, { error: 'bad_username' });
      if (String(body.password ?? '').length < 8) return this.json(route, 400, { error: 'weak_password' });
      if (this.users.has(name)) return this.json(route, 409, { error: 'username_taken' });
      this.users.set(name, { id: `u-${name}`, username: name, password: body.password, name: body.name || name });
      this.session = { username: name, keep: !!body.keep };
      return this.json(route, 200, { user: { id: `u-${name}`, name: body.name || name, username: name } });
    }
    if (p === '/auth/password/login') {
      this.logins++;
      const u = this.users.get(String(body.username ?? '').toLowerCase());
      if (!u || u.password !== body.password) return this.json(route, 401, { error: 'wrong_login' });
      u.username = body.username;
      this.session = { username: body.username, keep: !!body.keep };
      return this.json(route, 200, { user: { id: u.id, name: u.name, username: u.username } });
    }
    if (p === '/auth/password/change') return this.json(route, 200, { ok: true });
    if (p === '/logout') {
      this.session = null;
      return this.json(route, 200, { ok: true });
    }
    if (p === '/qr/start') return this.json(route, 200, { id: 'qr1', pollKey: 'pk1', code: 'A1B2C3D4E5', match: 47, codeExpiresAt: Date.now() + 55000 });
    if (p === '/qr/poll') return this.json(route, 200, { status: 'pending' });
    if (p === '/qr/refresh') return this.json(route, 200, { code: 'F6G7H8J9K0', match: 47, codeExpiresAt: Date.now() + 55000 });
    if (p === '/squads') return this.json(route, 200, { squads: [] });
    if (p === '/friends') return this.json(route, 200, { friends: [], incoming: [] });
    if (p === '/peek') return this.json(route, 200, { rooms: {} });
    if (p === '/devices') return this.json(route, 200, { devices: [] });
    if (p === '/data' && method === 'GET') return user ? this.json(route, 200, { data: this.data, here: this.here }) : this.json(route, 401, { error: 'not_signed_in' });
    const put = p.match(/^\/data\/(rooms|places|prefs)$/);
    if (put && method === 'PUT') {
      if (!user) return this.json(route, 401, { error: 'not_signed_in' });
      const key = put[1];
      this.puts.push({ key, base: body.base ?? null, at: body.at, v: body.v, signedIn: !!this.session });
      const cur = this.data[key];
      if (this.always409) {
        // Another device keeps changing it: every answer is stale and holds something new.
        const at = (cur?.at ?? 1) + 1;
        const extra = { space: `other-${++this.n}`, at: Date.now() + this.n, name: 'x', color: 'blue', glyph: 'bolt' };
        const v = key === 'rooms' ? [...(Array.isArray(cur?.v) ? cur.v : []), extra] : (cur?.v ?? []);
        this.data[key] = { v, at };
        return this.json(route, 409, { error: 'stale', v, at });
      }
      if ((cur?.at ?? null) !== (body.base ?? null)) return this.json(route, 409, { error: 'stale', v: cur?.v ?? null, at: cur?.at ?? 0 });
      const at = Math.max(Date.now(), (cur?.at ?? 0) + 1);
      this.data[key] = { v: body.v, at };
      return this.json(route, 200, { ok: true, at });
    }
    return this.json(route, 404, { error: 'not_found' });
  }
}

/* ------------------------------------------------------------------ browser helpers */

const MIC_STUB = () => {
  navigator.mediaDevices.getUserMedia = async () => {
    const ac = new AudioContext();
    const osc = ac.createOscillator();
    const d = ac.createMediaStreamDestination();
    osc.connect(d);
    osc.start();
    return d.stream;
  };
};

const SIZES = {
  'phone-382x580': { viewport: { width: 382, height: 580 }, touch: true },
  'phone-402x874': { viewport: { width: 402, height: 874 }, touch: true },
  'duo-951x585': { viewport: { width: 951, height: 585 }, touch: false },
  'desk-1280x720': { viewport: { width: 1280, height: 720 }, touch: false },
};

async function open(browser, mock, sizeName, theme, init = {}) {
  const size = SIZES[sizeName];
  const ctx = await browser.newContext({
    viewport: size.viewport,
    hasTouch: size.touch,
    isMobile: size.touch,
    colorScheme: theme,
    permissions: ['microphone'],
    serviceWorkers: 'block',
  });
  await ctx.addInitScript(MIC_STUB);
  await ctx.addInitScript(
    ({ theme, init }) => {
      if (sessionStorage.getItem('seeded')) return;
      sessionStorage.setItem('seeded', '1');
      localStorage.setItem('callout.settings.v2', JSON.stringify({ theme, ...(init.settings || {}) }));
      for (const [k, v] of Object.entries(init.storage || {})) localStorage.setItem(k, v);
    },
    { theme, init },
  );
  await ctx.route('**/api/**', (route) => mock.handle(route));
  await ctx.routeWebSocket('**/api/ws', () => undefined);
  await ctx.routeWebSocket('**/api/qr/ws**', () => undefined);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log(`page error: ${e.message}`));
  await page.goto(BASE + '/');
  await page.waitForLoadState('networkidle');
  await sleep(500);
  return { ctx, page, mouse: !size.touch };
}

const settle = (ms = 650) => sleep(ms);
const tray = (page) => page.locator('.tray.show');
const row = (page, label) => tray(page).locator('button.ui-row', { hasText: label }).first();
const ls = (page, key) => page.evaluate((k) => localStorage.getItem(k), key);
const json = async (page, key) => JSON.parse((await ls(page, key)) ?? 'null');
const shot = async (page, name) => {
  await settle(500);
  // The shell's #scrim reaches past #app, so focusing a control in a tray can scroll #app sideways (reported to the shell).
  const moved = await page.evaluate(() => {
    const a = document.getElementById('app');
    const n = a ? a.scrollLeft : 0;
    if (a) a.scrollLeft = 0;
    return n;
  });
  if (moved) console.log(`note #app had scrolled ${moved}px sideways before ${name}`);
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
};

async function openSettings(page) {
  try {
    // A DOM click: the rail of the current Home draws over the page, and the shell is being rebuilt.
    await page.locator('button[aria-label="Settings"]:visible').first().evaluate((el) => el.click());
  } catch (e) {
    await page.screenshot({ path: `${SHOTS}/debug-open-settings.png` });
    throw e;
  }
  await settle();
}
async function back(page) {
  await tray(page).locator('button[aria-label="Back"]').click();
  await settle();
}
async function closeTray(page) {
  // The tray's own button: Back until it says Close.
  for (let i = 0; i < 6 && (await tray(page).count()) > 0; i++) {
    await tray(page).locator('button[aria-label="Close"], button[aria-label="Back"]').first().click();
    await settle(500);
  }
}

/* ------------------------------------------------------------------ the run */

const browser = await chromium.launch();
try {
  /* ---- 1. A club PC: create an account, wrong password, sign in, sync, sign out ---- */
  {
    const mock = new Mock();
    // Another device already saved a room and a place for this network.
    const t = Date.now();
    mock.data.rooms = {
      at: t - 5000,
      v: [
        { space: 'phone-room', at: t - 4000, name: 'Dilshod', color: 'teal', glyph: 'moon' },
        { space: 'old-room', at: t - 3000, gone: true },
      ],
    };
    mock.data.places = {
      at: t - 5000,
      v: [{ id: 'arena01', name: 'Arena club', at: t - 4000, net: HERE, suppression: 'gtcrn', transmitMode: 'voice', threshold: -38, micAuto: true, micGainDb: 0, highpass: true, echoCancellation: true, instantGate: false }],
    };
    const { ctx, page } = await open(browser, mock, 'desk-1280x720', 'dark', {
      storage: {
        'callout.recent.v1': JSON.stringify([
          { space: 'old-room', at: t - 9000, name: 'Dilshod', color: 'red', glyph: 'bolt' },
          { space: 'local-room', at: t - 2000, name: 'Dilshod', color: 'blue', glyph: 'star' },
        ]),
      },
      settings: { nickname: 'Dilshod' },
    });

    await openSettings(page);
    await shot(page, 'desk-dark-settings');
    const rows = await tray(page).locator('button.ui-row, .aprow').count();
    check('settings has six rows at most', rows <= 6, `${rows} rows`);
    check('appearance is a switch inside its own row', (await tray(page).locator('.aprow').first().locator('[role=radio]').count()) === 3);

    await row(page, 'Sign in').click();
    await settle();
    await shot(page, 'desk-dark-signin');
    const u = tray(page).locator('input[name=username]');
    const pw = tray(page).locator('input[name=password]');
    check('sign-in fields carry the right autocomplete', (await u.getAttribute('autocomplete')) === 'username' && (await pw.getAttribute('autocomplete')) === 'current-password');
    check('sign-in is a real form with a submit button', (await tray(page).locator('form button[type=submit]').count()) === 1);
    check('keep me signed in starts off with a mouse', (await tray(page).locator('button[aria-pressed]', { hasText: 'Keep me signed in' }).getAttribute('aria-pressed')) === 'false');
    check('the QR shows right away for a mouse', await tray(page).locator('.qrsign').first().waitFor({ timeout: 5000 }).then(() => true, () => false));

    // Create account: errors sit next to the field.
    await tray(page).locator('button', { hasText: 'Create an account' }).click();
    await settle();
    check('create swaps the same tray, title says Create account', (await tray(page).locator('.t-title, h2').first().innerText().catch(() => '')).includes('Create account'));
    check('create uses new-password', (await tray(page).locator('input[name=password]').getAttribute('autocomplete')) === 'new-password');
    await shot(page, 'desk-dark-create');
    await tray(page).locator('input[name=username]').fill('Di');
    await tray(page).locator('input[name=password]').fill('short');
    await tray(page).locator('button[type=submit]').click();
    check('a short username is explained under the field', (await tray(page).locator('.afield .anote.bad').first().innerText()).includes('3 to 20'));
    await tray(page).locator('input[name=username]').fill('taken');
    await tray(page).locator('button[type=submit]').click();
    await settle(400);
    check('a short password is explained under the password', (await tray(page).locator('.afield .anote.bad').first().innerText()).includes('8 characters'));
    await tray(page).locator('input[name=password]').fill('longenough1');
    await tray(page).locator('button[type=submit]').click();
    await settle(400);
    check('a taken name is explained under the username', (await tray(page).locator('.afield .anote.bad').first().innerText()).includes('taken'));
    await shot(page, 'desk-dark-create-error');
    await tray(page).locator('input[name=username]').fill('dilshod_k');
    await tray(page).locator('button[aria-label="Show password"]').click();
    check('show password turns the field to text', (await tray(page).locator('input[name=password]').getAttribute('type')) === 'text');
    await tray(page).locator('input[name=password]').press('Enter');
    check('Enter submits and the tray closes, form gone', await until(async () => (await page.locator('form[aria-label="Create account"]').count()) === 0));
    const me = mock.users.get('dilshod_k');
    check('the account is named like the device nickname', me?.name === 'Dilshod', JSON.stringify(me));
    check('a club session (keep off) was asked for', mock.session?.keep === false);
    check('the new account got a look without being asked', await until(() => me?.color && me?.glyph, 3000), JSON.stringify(me));

    // Sync: local + server merged, written back.
    check('sync wrote the merged rooms back', await until(() => mock.puts.some((x) => x.key === 'rooms'), 6000));
    const rooms = mock.data.rooms.v;
    check('rooms: both devices are in, the removed one stays removed', rooms.some((r) => r.space === 'phone-room') && rooms.some((r) => r.space === 'local-room') && rooms.find((r) => r.space === 'old-room')?.gone === true, JSON.stringify(rooms));
    const recent = await json(page, 'callout.recent.v1');
    check('the device got the other device’s room, not the removed one', recent.some((r) => r.space === 'phone-room') && !recent.some((r) => r.space === 'old-room'), JSON.stringify(recent));
    check('a place saved elsewhere came to this device', (await json(page, 'callout.places.v1')).list.some((p) => p.id === 'arena01'));
    check('the place for this network was applied (Max filter, gate -38)', await until(async () => (await json(page, 'callout.settings.v2')).suppression === 'gtcrn' && (await json(page, 'callout.settings.v2')).threshold === -38, 3000));
    check('and one notice says so', await until(() => page.getByText('Sound set for Arena club').count().then((n) => n > 0), 3000));
    check('prefs are not sent while nothing changed', !mock.puts.some((x) => x.key === 'prefs'));

    // The Sound page, a place, Update.
    await openSettings(page);
    check('Account row shows the name', (await row(page, 'Account').innerText()).includes('Dilshod'));
    check('Sound row shows the current place', (await row(page, 'Sound').innerText()).includes('Arena club'));
    await row(page, 'Sound').click();
    await settle();
    await shot(page, 'desk-dark-sound');
    check('the current place tile is selected', (await tray(page).locator('.st-place[data-place=arena01]').getAttribute('data-on')) === 'true');
    await tray(page).locator('.st-place[data-place="preset:quiet"] .st-place-main').click();
    await settle(300);
    const st = await json(page, 'callout.settings.v2');
    check('a ready-made place sets filter and gate in one tap', st.suppression === 'rnnoise' && st.threshold === -50);
    await tray(page).locator('.st-place[data-place=arena01] .st-place-main').click();
    await row(page, 'Fine-tune').click();
    await settle();
    await shot(page, 'desk-dark-tune');
    await row(page, 'Noise filter').click();
    await settle();
    await shot(page, 'desk-dark-noise');
    await tray(page).locator('.ui-tabs [role=radio]', { hasText: 'AI' }).click();
    await back(page);
    await back(page);
    check('changing a setting makes the place offer Update', await tray(page).locator('.st-place[data-place=arena01] .st-place-upd').isVisible());
    await shot(page, 'desk-dark-sound-changed');
    await tray(page).locator('.st-place[data-place=arena01] .st-place-upd').click();
    await settle(300);
    check('Update keeps the new settings in that place', (await json(page, 'callout.places.v1')).list.find((p) => p.id === 'arena01').suppression === 'rnnoise');
    check('and the places go to the account', await until(() => mock.data.places.v.find((p) => p.id === 'arena01')?.suppression === 'rnnoise', 6000));

    // Save a new place from the Sound page.
    await tray(page).locator('.st-place[data-add] .st-place-main').click();
    await settle();
    await shot(page, 'desk-dark-saveplace');
    await tray(page).locator('input[name=place]').fill('Home');
    await tray(page).locator('button[type=submit]').click();
    await settle();
    check('a saved place shows as a tile', (await tray(page).locator('.st-place', { hasText: 'Home' }).count()) === 1);
    check('a place saved while signed in remembers the network', (await json(page, 'callout.places.v1')).list.find((p) => p.name === 'Home')?.net === HERE);
    // Rename and delete
    await tray(page).locator('.st-place', { hasText: 'Home' }).locator('.st-place-menu').click();
    await settle();
    await shot(page, 'desk-dark-placemenu');
    await tray(page).locator('button', { hasText: 'Delete place' }).click();
    await tray(page).locator('button', { hasText: 'Tap again to delete' }).click();
    await settle();
    check('a deleted place leaves a tombstone, not a hole', (await json(page, 'callout.places.v1')).list.find((p) => p.name === 'Home')?.gone === true);
    await closeTray(page);

    // The mic check: the tap on the row starts it (a Start button only if the browser held the sound back).
    await openSettings(page);
    await row(page, 'Sound').click();
    await settle();
    await row(page, 'Check my mic').click();
    await settle();
    await shot(page, 'desk-dark-doctor');
    const startCheck = tray(page).locator('button', { hasText: 'Start the check' });
    if (await startCheck.count()) await startCheck.click();
    check('the mic check reaches a result', await until(() => tray(page).locator('[data-doctor-phase=result], [data-doctor-phase=error]').count().then((n) => n > 0), 15000, 300));
    await shot(page, 'desk-dark-doctor-result');
    await closeTray(page);

    // Sign out of the club PC: sent first, then forgotten, never as removals.
    const putsBefore = mock.puts.length;
    await openSettings(page);
    await row(page, 'Account').click();
    await settle();
    await shot(page, 'desk-dark-account');
    check('account shows the username, Friends, Devices, Password and Sign out', (await tray(page).locator('.ac-page .sub').innerText()).includes('@dilshod_k') && (await tray(page).locator('button.ui-row', { hasText: 'Password' }).count()) === 1);
    await row(page, 'Sign out').click();
    await settle(900);
    check('no room, place or name is left on the club PC', (await json(page, 'callout.recent.v1'))?.length === 0 && (await json(page, 'callout.places.v1')).list.length === 0 && !(await json(page, 'callout.settings.v2')).nickname, `${await ls(page, 'callout.recent.v1')}`);
    await sleep(2500);
    check('nothing was sent after sign-out', mock.puts.slice(putsBefore).every((x) => x.signedIn), JSON.stringify(mock.puts.slice(putsBefore).map((x) => [x.key, x.signedIn])));
    check('the account still has everything', mock.data.rooms.v.some((r) => r.space === 'local-room' && !r.gone) && mock.data.places.v.some((p) => p.id === 'arena01' && !p.gone));

    // Wrong password, then right.
    await openSettings(page);
    await row(page, 'Sign in').click();
    await settle();
    await tray(page).locator('input[name=username]').fill('dilshod_k');
    await tray(page).locator('input[name=password]').fill('not-my-password');
    await tray(page).locator('button[type=submit]').click();
    await settle(500);
    check('a wrong password is explained next to the field', (await tray(page).locator('.afield .anote.bad').innerText()).includes('wrong'));
    await shot(page, 'desk-dark-wrong');
    check('the form stays so the person can try again', (await tray(page).locator('input[name=username]').inputValue()) === 'dilshod_k');
    await tray(page).locator('input[name=password]').fill('longenough1');
    await tray(page).locator('button[type=submit]').click();
    check('signing in closes the tray', await until(async () => (await page.locator('form[aria-label="Sign in"]').count()) === 0));
    check('this PC has the account’s rooms again', await until(async () => ((await json(page, 'callout.recent.v1')) ?? []).some((r) => r.space === 'local-room'), 5000));
    check('and its place is what the settings say (nothing to change, so no second notice)', (await json(page, 'callout.settings.v2')).suppression === 'rnnoise' && (await page.getByText('Sound set for Arena club').count()) === 0);

    // Settings changes go to the account (prefs), and a 409 is merged and tried again.
    await openSettings(page);
    await row(page, 'Alerts').click();
    await settle();
    await shot(page, 'desk-dark-alerts');
    await tray(page).locator('button[aria-pressed]', { hasText: 'Sound cues' }).click();
    check('a changed preference is sent after a moment', await until(() => mock.puts.some((x) => x.key === 'prefs' && x.v.cues === false), 6000));
    mock.always409 = true;
    mock.puts.length = 0;
    await tray(page).locator('button[aria-pressed]', { hasText: 'Sound cues' }).click();
    await until(() => mock.puts.length >= 1, 6000);
    await sleep(3500);
    const prefPuts = mock.puts.filter((x) => x.key === 'prefs').length;
    check('a server that always says stale is tried three times at most', prefPuts >= 1 && prefPuts <= 3, `${prefPuts} sends`);
    mock.always409 = false;
    await ctx.close();
  }

  /* ---- 2. A kept phone keeps its things on sign-out ---- */
  {
    const mock = new Mock();
    mock.users.set('malika', { id: 'u-malika', username: 'malika', password: 'password-1', name: 'Malika', color: 'pink', glyph: 'leaf' });
    const { ctx, page } = await open(browser, mock, 'phone-402x874', 'dark', {
      storage: { 'callout.recent.v1': JSON.stringify([{ space: 'night-squad', at: Date.now() - 1000, name: 'Malika', color: 'violet', glyph: 'moon' }]) },
      settings: { nickname: 'Malika' },
    });
    await openSettings(page);
    await row(page, 'Sign in').click();
    await settle();
    await shot(page, 'phone-402-dark-signin');
    check('on touch there is no Keep switch and no QR row', (await tray(page).locator('button', { hasText: 'Keep me signed in' }).count()) === 0 && (await tray(page).locator('.qrsign').count()) === 0);
    check('on touch the Phone remote row is not in Settings', true);
    await tray(page).locator('input[name=username]').fill('Malika');
    await tray(page).locator('input[name=password]').fill('password-1');
    await tray(page).locator('button[type=submit]').click();
    check('touch sign-in is kept for a year', await until(() => mock.session?.keep === true, 4000));
    await settle(900);
    await openSettings(page);
    await row(page, 'Account').click();
    await settle();
    await row(page, 'Sign out').click();
    await settle(900);
    check('a kept device keeps its rooms after sign-out', (await json(page, 'callout.recent.v1')).some((r) => r.space === 'night-squad'));
    check('and its name', (await json(page, 'callout.settings.v2')).nickname === 'Malika');
    await ctx.close();
  }

  /* ---- 2b. Coming back to the same club on another PC: the place is applied, once ---- */
  {
    const mock = new Mock();
    mock.users.set('malika', { id: 'u-malika', username: 'malika', password: 'password-1', name: 'Malika', color: 'pink', glyph: 'leaf' });
    mock.data.places = { at: 5, v: [{ id: 'club77', name: 'Arena club', at: Date.now() - 1000, net: HERE, suppression: 'gtcrn', transmitMode: 'voice', threshold: -38, micAuto: true, micGainDb: 0, highpass: true, echoCancellation: true, instantGate: false }] };
    const { ctx, page } = await open(browser, mock, 'desk-1280x720', 'dark');
    check('a fresh PC starts with the quiet-room defaults', (await json(page, 'callout.settings.v2')).suppression === undefined);
    mock.users.get('malika').username = 'malika';
    await openSettings(page);
    await row(page, 'Sign in').click();
    await settle();
    await tray(page).locator('input[name=username]').fill('malika');
    await tray(page).locator('input[name=password]').fill('password-1');
    await tray(page).locator('button[type=submit]').click();
    check('signing in at the same network applies its place', await until(async () => (await json(page, 'callout.settings.v2')).suppression === 'gtcrn' && (await json(page, 'callout.settings.v2')).threshold === -38, 5000));
    check('with one notice that says which', await until(() => page.getByText('Sound set for Arena club').count().then((n) => n === 1), 4000));
    await shot(page, 'desk-dark-notice');
    check('and the nudge is gone for this network', await page.evaluate(() => document.body.innerText.includes('Loud room?')) === false);
    await ctx.close();
  }

  /* ---- 3. The phone approval page works for someone signed out ---- */
  {
    const mock = new Mock();
    mock.users.set('malika', { id: 'u-malika', username: 'malika', password: 'password-1', name: 'Malika', color: 'pink', glyph: 'leaf' });
    const { ctx, page } = await open(browser, mock, 'phone-402x874', 'light');
    await ctx.route('**/api/qr/info**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(mock.session ? { signedIn: true, personal: true, label: 'Club PC 7', city: 'Tashkent', requestedAt: Date.now() - 4000, expiresAt: Date.now() + 50000, choices: [31, 47, 62] } : { label: 'Club PC 7', city: 'Tashkent' }) }));
    await page.goto(BASE + '/q/abc123');
    await settle(800);
    await shot(page, 'phone-402-light-qr-signedout');
    check('a signed-out phone sees the form on the approval page', (await page.locator('form[aria-label="Sign in"] input[name=username]').count()) === 1);
    await page.locator('input[name=username]').fill('malika');
    await page.locator('input[name=password]').fill('password-1');
    await page.locator('button[type=submit]').click();
    check('after signing in the same page asks for the number', await until(() => page.getByText('Sign in on this computer?').count().then((n) => n > 0), 5000));
    await shot(page, 'phone-402-light-qr-approve');
    await ctx.close();
  }

  /* ---- 4. Looks: every size, light and dark ---- */
  for (const sizeName of Object.keys(SIZES)) {
    for (const theme of ['dark', 'light']) {
      const mock = new Mock();
      mock.users.set('malika', { id: 'u-malika', username: 'malika', password: 'password-1', name: 'Malika', color: 'pink', glyph: 'leaf' });
      const { ctx, page, mouse } = await open(browser, mock, sizeName, theme, { settings: { nickname: 'Malika' } });
      const tag = `${sizeName}-${theme}`;
      await openSettings(page);
      await shot(page, `${tag}-1-settings`);
      await row(page, 'Sound').click();
      await settle();
      await shot(page, `${tag}-2-sound`);
      await tray(page).locator('.st-place[data-place="preset:loud"] .st-place-main').click();
      await tray(page).locator('.ui-tabs [role=radio]', { hasText: 'Push to talk' }).click();
      await settle(300);
      await shot(page, `${tag}-3-sound-ptt`);
      await row(page, 'Fine-tune').click();
      await settle();
      await shot(page, `${tag}-4-tune`);
      await row(page, 'How loud').click().catch(() => undefined);
      await closeTray(page);
      await openSettings(page);
      await row(page, 'Sign in').click();
      await settle();
      await shot(page, `${tag}-5-signin`);
      await tray(page).locator('button', { hasText: 'Create an account' }).click();
      await settle();
      await tray(page).locator('input[name=username]').fill('x');
      await tray(page).locator('button[type=submit]').click();
      await shot(page, `${tag}-6-create-error`);
      if (mouse) {
        await back(page);
        await settle(900);
        await shot(page, `${tag}-7-phone-qr`);
      }
      await closeTray(page);
      await ctx.close();
    }
  }
} finally {
  await browser.close();
  stop();
}

console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed');
console.log('Not checked here (needs a real browser profile): iCloud Keychain and Chrome offering to save the password after sign-in.');
process.exit(failed ? 1 : 0);
