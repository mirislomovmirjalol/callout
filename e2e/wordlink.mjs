// Word names for rooms e2e (against the Go server, which has the same /api/name as the Worker).
//
//   BASE_URL=http://127.0.0.1:8330 node wordlink.mjs
//
// One person starts a room and reads its word name from the invite card. A second person types those words on Home
// (spaces and capitals as people type them) and lands in the same room; the short link `/<name>` opens it too; a name
// nobody has says so; a reserved name is never a room name; the old `/r/<id>` link still works.
import { chromium } from 'playwright';

const BASE_URL = (process.env.BASE_URL || 'http://127.0.0.1:8080').replace(/\/$/, '');
let failed = 0;
function check(name, ok, detail = '') {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  (' + detail + ')' : ''}`);
  return ok;
}

const MIC_STUB = () => {
  navigator.mediaDevices.getUserMedia = async () => {
    const ac = new AudioContext();
    const osc = ac.createOscillator();
    const g = ac.createGain();
    g.gain.value = 0.1;
    const d = ac.createMediaStreamDestination();
    osc.connect(g).connect(d);
    osc.start();
    return d.stream;
  };
};

const browser = await chromium.launch({ headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
async function person(label) {
  const ctx = await browser.newContext({ permissions: ['microphone'], viewport: { width: 1400, height: 900 } });
  await ctx.addInitScript(MIC_STUB);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log(`[${label}] page error: ${e.message}`));
  return page;
}

try {
  // ---- Anna starts a room and reads its name from the invite card.
  const anna = await person('Anna');
  await anna.goto(`${BASE_URL}/`, { waitUntil: 'domcontentloaded' });
  await anna.locator('#me-name').fill('Anna');
  await anna.getByRole('button', { name: /start a room/i }).click();
  await anna.waitForURL(/\/r\//, { timeout: 15_000 });
  const roomId = new URL(anna.url()).pathname.replace('/r/', '');
  await anna.waitForFunction(() => window.__callout?.channels().length > 0, null, { timeout: 15_000 }).catch(() => undefined);
  await anna.getByRole('button', { name: /qr code/i }).first().click();
  const nameEl = anna.locator('.iv-w');
  await nameEl.waitFor({ state: 'visible', timeout: 10_000 });
  const spoken = (await nameEl.textContent()).trim();
  const name = spoken.replace(/ /g, '-');
  check('the room has a word name made of letters', /^[a-z]+( [a-z]+)*$/.test(spoken), spoken);
  check("the name is the room's own name (Anna's room)", name === 'annas-room', name);
  // The invite shows the short link as the host in small type over the word.
  const shortLink = (await anna.locator('.iv-host').textContent()).trim() + name;
  check('the invite shows the short link', shortLink === `${new URL(BASE_URL).host}/${name}`, shortLink);

  // ---- Ben types the words on Home.
  const ben = await person('Ben');
  await ben.goto(`${BASE_URL}/`, { waitUntil: 'domcontentloaded' });
  await ben.locator('#me-name').fill('Ben');
  const field = ben.getByPlaceholder(/room name or link/i).first();
  if (!(await field.isVisible().catch(() => false))) await ben.getByRole('button', { name: /join a room/i }).first().click();
  await field.waitFor({ state: 'visible', timeout: 10_000 });
  await field.fill(spoken.toUpperCase());
  await field.press('Enter');
  await ben.waitForURL((u) => u.pathname === `/r/${roomId}`, { timeout: 10_000 }).catch(() => undefined);
  check('typed words ("ANNAS ROOM") open the same room', new URL(ben.url()).pathname === `/r/${roomId}`, new URL(ben.url()).pathname);

  // ---- The short link and a name nobody has.
  const cleo = await person('Cleo');
  await cleo.goto(`${BASE_URL}/${name}`, { waitUntil: 'domcontentloaded' });
  await cleo.waitForURL((u) => u.pathname === `/r/${roomId}`, { timeout: 10_000 }).catch(() => undefined);
  check('the short link /<name> opens the room', new URL(cleo.url()).pathname === `/r/${roomId}`, cleo.url());
  await cleo.goto(`${BASE_URL}/nobody-has-this`, { waitUntil: 'domcontentloaded' });
  check('a name nobody has says so', await cleo.getByText(/no room with that name/i).first().waitFor({ state: 'visible', timeout: 10_000 }).then(() => true, () => false));
  await cleo.goto(`${BASE_URL}/download`, { waitUntil: 'domcontentloaded' });
  // A server whose build has the download folder (the helper .exe) redirects /download to /download/; both are the page.
  check('a reserved name is still its page', ['/download', '/download/'].includes(new URL(cleo.url()).pathname) && !(await cleo.getByText(/no room with that name/i).count()), new URL(cleo.url()).pathname);

  // ---- The API, both ways.
  const api = (method, path, body) =>
    fetch(`${BASE_URL}/api${path}`, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }).then(async (r) => [r.status, await r.json()]);
  const [s1, b1] = await api('GET', `/name/${name}`);
  check('GET /api/name/:name answers the room', s1 === 200 && b1.room === roomId, JSON.stringify(b1));
  const [s2, b2] = await api('PUT', '/name', { room: 'other-2abc', name });
  check('a name a room owns is taken', s2 === 409 && b2.error === 'taken', JSON.stringify(b2));
  const [s3, b3] = await api('POST', '/name', { room: 'other-2abc', want: [name, 'mirage-fox'] });
  check('another room asking for it gets the next easy name', s3 === 200 && b3.name === 'mirage-fox', JSON.stringify(b3));
  const [s4] = await api('PUT', '/name', { room: 'other-2abc', name: 'download' });
  check('a reserved name is refused', s4 === 400);

  // ---- Anna changes the name in the invite card.
  await anna.getByRole('button', { name: /change the word/i }).click();
  const edit = anna.getByRole('textbox', { name: /room name/i }).last();
  await edit.fill('Mirage Fox');
  check('the editor says a taken name is not available', await anna.getByText(/not available/i).waitFor({ state: 'visible', timeout: 5000 }).then(() => true, () => false));
  await edit.fill('Billz Club');
  check('the editor says a free name is free', await anna.getByText(/is free/i).waitFor({ state: 'visible', timeout: 5000 }).then(() => true, () => false));
  await anna.getByRole('button', { name: /^save$/i }).click();
  await anna.locator('.iv-w', { hasText: /billz club/i }).waitFor({ state: 'visible', timeout: 5000 }).catch(() => undefined);
  const [s5, b5] = await api('GET', '/name/billz-club');
  check('the new name works and the old one is free', s5 === 200 && b5.room === roomId && (await api('GET', `/name/${name}`))[0] === 404);

  // ---- The old link still opens the room.
  const dan = await person('Dan');
  await dan.goto(`${BASE_URL}/r/${roomId}`, { waitUntil: 'domcontentloaded' });
  check('the old /r/<id> link still works', await dan.getByRole('button', { name: /^join$/i }).first().waitFor({ state: 'visible', timeout: 10_000 }).then(() => true, () => false));
} finally {
  await browser.close();
}
console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
