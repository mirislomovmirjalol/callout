// Room v2 in the real app: screenshots and layout checks at the six sizes the redesign was drawn for
// (design/SPEC-room-v2.md; the same checks as design/prototype-room/shots.mjs).
//
//   ./scripts/e2e.sh room-shots                 builds and serves the app, sets BASE_URL
//   BASE_URL=http://127.0.0.1:8102 node room-shots.mjs
//   SHOTS_DIR=/some/folder ...                  where the shots go (default: a temp folder, printed at the end)
//
// One room, filled the way people arrive: you alone, then two, then five, on a phone (touch, the five phone and Duo
// sizes); then a club PC (mouse, 1440x900) joins as five people leave down to one. Each shot checks: nothing off
// screen and no sideways scroll, nobody under the room card, the dock, the mic check card or the alone block, nobody
// cut off by the people area, the dock above the home bar and with its five buttons, the panel beside the room and
// never over it, the card, the stage, the dock and everybody at rest (fully shown, nothing left moved), and the Onest
// font loaded. Also shot: the invite tray (alone), the chat peek, push to talk's Hold button (its hover label on the
// PC), muted, and a leave and rejoin with motion on (the card flies to Home and back, people and the dock rise in).
import { chromium } from 'playwright';
import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const BASE_URL = (process.env.BASE_URL || 'http://127.0.0.1:8080').replace(/\/$/, '');
const OUT = process.env.SHOTS_DIR || path.join(os.tmpdir(), 'callout-room-shots');
const space = `shots-${randomBytes(3).toString('hex')}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const PHONE = [
  { id: '382x580', w: 382, h: 580 }, // closed Duo
  { id: '393x852', w: 393, h: 852, inset: [59, 34] }, // iPhone 15 from the Home Screen: top and bottom safe areas
  { id: '594x368', w: 594, h: 368 }, // a phone on its side
  { id: '669x867', w: 669, h: 867 }, // open Duo
  { id: '951x585', w: 951, h: 585 }, // open Duo on its side
];
const PC = { id: '1440x900', w: 1440, h: 900 }; // a club PC

const MIC_STUB = (level) => {
  // A generated mic (Chromium's fake capture device hangs on some macOS setups): a tone far below speech, so nobody
  // talks and no "Your mic is silent" warning takes room; one person gets a loud one and shows the talking ring.
  navigator.mediaDevices.getUserMedia = async () => {
    const ac = new AudioContext();
    const osc = ac.createOscillator();
    osc.frequency.value = 220;
    const g = ac.createGain();
    g.gain.value = level;
    const d = ac.createMediaStreamDestination();
    osc.connect(g).connect(d);
    osc.start();
    return d.stream;
  };
};

/** Runs in the page: the layout problems on screen now, as short sentences. */
function problems() {
  const vw = innerWidth, vh = innerHeight, bad = [];
  const r = (n) => n.getBoundingClientRect();
  const shown = (n) => n && n.getClientRects().length > 0 && getComputedStyle(n).visibility !== 'hidden';
  const meet = (a, b) => !(a.right <= b.left + 0.5 || b.right <= a.left + 0.5 || a.bottom <= b.top + 0.5 || b.bottom <= a.top + 0.5);
  const box = (b) => JSON.stringify([b.left, b.top, b.right, b.bottom].map(Math.round));
  const tray = document.querySelector('.tray.show');
  if (document.documentElement.scrollWidth > vw + 0.5) bad.push('the page scrolls sideways');
  for (const sel of ['.rcard.hdr', '.rm-dock .dock', '.tray.show', '.rm-check', '.rm-panel', '.rc-peek']) {
    const n = document.querySelector(sel);
    if (!shown(n)) continue;
    const b = r(n);
    if (b.left < -0.5 || b.top < -0.5 || b.right > vw + 0.5 || b.bottom > vh + 0.5) bad.push(`${sel} is off screen ${box(b)}`);
  }
  const area = document.querySelector('.people-area');
  for (const p of document.querySelectorAll('.person:not(.leaving)')) {
    const c = r(p.querySelector('.pc')), nm = r(p.querySelector('.nm'));
    for (const sel of ['.rcard.hdr', '.rm-dock .dock', '.rm-check', '.rm-alone']) {
      const n = document.querySelector(sel);
      if (shown(n) && (meet(c, r(n)) || meet(nm, r(n)))) bad.push(`${p.dataset.p ?? 'you'} touches ${sel}`);
    }
    if (area && !area.hasAttribute('data-scroll')) {
      const a = r(area);
      if (c.top < a.top - 0.5 || nm.bottom > a.bottom + 0.5 || c.left < a.left - 0.5 || c.right > a.right + 0.5) bad.push(`${p.dataset.p ?? 'you'} is cut off by the people area`);
    }
  }
  const alone = document.querySelector('.rm-alone');
  if (shown(alone) && area) {
    const a = r(area), b = r(alone);
    if (b.top < a.top - 0.5 || b.bottom > a.bottom + 0.5 || b.left < a.left - 0.5 || b.right > a.right + 0.5) bad.push('the alone block is cut off');
  }
  const dock = document.querySelector('.rm-dock .dock');
  const check = document.querySelector('.rm-check');
  if (shown(dock)) {
    const safeB = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--safe-b')) || 0;
    if (!tray && r(dock).bottom > vh - safeB + 0.5) bad.push('the dock is under the home bar');
    const n = dock.querySelectorAll('.dbtn').length;
    if (n !== 5) bad.push(`the dock has ${n} buttons, not 5`);
    if (shown(check) && meet(r(check), r(dock))) bad.push('the mic check card covers the dock');
  }
  const panel = document.querySelector('.rm-panel');
  const main = document.querySelector('.room-main');
  if (shown(panel) && main && meet(r(panel), r(main))) bad.push('the panel is over the room');
  // At rest after joining, leaving or a resize: a part that a motion left hidden, see-through or moved fails here.
  if (!tray) {
    for (const sel of ['.rcard.hdr', '.rm-dock .dock', '.stage']) {
      const n = document.querySelector(sel);
      if (!n) bad.push(`${sel} is missing`);
      else if (!shown(n) || parseFloat(getComputedStyle(n).opacity) < 0.999 || n.style.opacity || n.style.transform || n.style.visibility) bad.push(`${sel} did not come to rest (opacity ${getComputedStyle(n).opacity})`);
    }
    for (const p of document.querySelectorAll('.person:not(.leaving)')) {
      if (parseFloat(getComputedStyle(p).opacity) < 0.999 || p.style.opacity || p.style.transform) bad.push(`${p.dataset.p ?? 'you'} did not come to rest`);
    }
  }
  if (!document.fonts.check('16px Onest')) bad.push('Onest did not load');
  return bad;
}

async function open(browser, name, { viewer = false, touch = false, level = 0.002 } = {}) {
  const ctx = await browser.newContext({
    permissions: ['microphone'],
    viewport: viewer ? { width: 393, height: 852 } : { width: 420, height: 760 },
    deviceScaleFactor: viewer ? 2 : 1,
    hasTouch: touch,
    isMobile: touch,
    // Entrances become 200 ms cross-fades, so a shot never lands mid-flight.
    reducedMotion: 'reduce',
  });
  await ctx.addInitScript(MIC_STUB, level);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${BASE_URL}/r/${space}`, { waitUntil: 'domcontentloaded' });
  const field = page.getByPlaceholder(/name/i).first();
  await page.getByRole('button', { name: /^join$/i }).first().waitFor({ timeout: 15_000 });
  if (await field.count()) await field.fill(name);
  await page.getByRole('button', { name: /^join$/i }).first().click();
  await page.waitForFunction(() => window.__callout?.channels().length > 0, null, { timeout: 15_000 });
  return { name, page, ctx, errors };
}

/** Waits until `p` sees `n` other people (in the room's people, not just the server list) and the "joined" and
 *  "left" notices are gone, so they are not in the shots. */
async function others(p, n) {
  await p.page.waitForFunction((k) => window.__callout.peers().length === k && document.querySelectorAll('.person:not(.leaving)').length === k + 1, n, { timeout: 20_000 });
  await p.page.waitForFunction(() => !document.querySelector('#notices > *'), null, { timeout: 15_000 }).catch(() => undefined);
  await sleep(300);
}

let failed = 0;
let shots = 0;
async function shoot(p, size, label) {
  const { page } = p;
  await page.evaluate((inset) => {
    const s = document.documentElement.style;
    if (inset) {
      s.setProperty('--safe-t', `${inset[0]}px`);
      s.setProperty('--safe-b', `${inset[1]}px`);
    } else {
      s.removeProperty('--safe-t');
      s.removeProperty('--safe-b');
    }
  }, size.inset ?? null);
  await page.setViewportSize({ width: size.w, height: size.h });
  await page.evaluate(() => document.fonts.ready);
  await sleep(450);
  const id = `${size.id}-${label}`;
  const kind = await page.evaluate(() => `${document.documentElement.dataset.layout}, ${document.documentElement.dataset.input}`);
  const bad = [...p.errors.splice(0), ...(await page.evaluate(problems))];
  await page.screenshot({ path: path.join(OUT, `${id}.png`) });
  shots++;
  if (bad.length) {
    failed++;
    console.log(`FAIL ${id} (${kind}): ${bad.join('; ')}`);
  } else console.log(`ok   ${id} (${kind})`);
}

mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
const crowd = [];
try {
  // ---- a phone: alone, then two, then five
  const phone = await open(browser, 'Timur', { viewer: true, touch: true });
  for (const s of PHONE) await shoot(phone, s, 'one');
  // The invite tray from the alone block, at every size (side puts the word and the QR side by side).
  await phone.page.getByRole('button', { name: /show qr code/i }).click();
  await phone.page.locator('.tray.show .iv').waitFor({ timeout: 10_000 });
  for (const s of PHONE) await shoot(phone, s, 'invite');
  await phone.page.keyboard.press('Escape');
  await phone.page.locator('.tray.show').waitFor({ state: 'detached', timeout: 5000 }).catch(() => undefined);

  crowd.push(await open(browser, 'Gayrat'));
  await others(phone, 1);
  for (const s of PHONE) await shoot(phone, s, 'two');

  crowd.push(await open(browser, 'Malika', { level: 0.3 }));
  for (const n of ['Sardor', 'Aziza']) crowd.push(await open(browser, n));
  await others(phone, 4);
  for (const s of PHONE) await shoot(phone, s, 'five');

  // The chat peek: a message while the chat is closed shows on the room card for 4 s. The last size was wide, with
  // the chat in the panel: wait until the phone has closed it (its effects run a frame later), or the message counts
  // as read.
  await phone.page.setViewportSize({ width: 393, height: 852 });
  await phone.page.waitForFunction(() => !document.querySelector('.rm-panel'), null, { timeout: 5000 });
  await phone.page.evaluate(() => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 250))));
  const words = 'Rotate B, smoke mid';
  const writer = crowd[1].page;
  try {
    // Malika writes. The send button wakes up once her draft has rendered; Enter before that sends nothing.
    await writer.evaluate(() => window.__callout.tray('chat'));
    await writer.locator('#chat-input').fill(words);
    await writer.locator('.rm-chat-form button[type=submit]:not([disabled])').waitFor({ timeout: 5000 });
    await writer.locator('#chat-input').press('Enter');
    await writer.waitForFunction((w) => window.__callout.chat().some((m) => m.text === w), words, { timeout: 5000 });
    await phone.page.locator('.rc-peek:not([data-out])').waitFor({ timeout: 8000 });
    await shoot(phone, PHONE[1], 'peek');
  } catch (e) {
    failed++;
    const got = await phone.page.evaluate(() => window.__callout.chat().map((m) => m.text).join(' | ')).catch(() => '?');
    const sent = await writer.evaluate(() => window.__callout.chat().map((m) => m.text).join(' | ')).catch(() => '?');
    console.log(`FAIL 393x852-peek: the chat peek did not show (phone has: ${got || 'nothing'}; Malika has: ${sent || 'nothing'}; ${e.message.split('\n')[0]})`);
  }
  await phone.page.locator('.rc-peek').waitFor({ state: 'detached', timeout: 8000 }).catch(() => undefined);

  // Push to talk: the mic becomes the wide Hold button (88 high in the upright dock of a phone on its side).
  await phone.page.evaluate(() => window.__callout.patchSettings({ transmitMode: 'ptt' }));
  await phone.page.locator('.rm-dock .rm-hold').waitFor({ timeout: 5000 });
  await shoot(phone, PHONE[1], 'ptt');
  await shoot(phone, PHONE[2], 'ptt');
  await phone.page.evaluate(() => window.__callout.patchSettings({ transmitMode: 'voice' }));
  // Muted: the mic turns red and your circle says so.
  await phone.page.locator('.rm-dock .rm-hold').waitFor({ state: 'detached', timeout: 5000 });
  await phone.page.keyboard.press('m');
  await phone.page.locator('.rm-dock .dbtn.off[data-main]').waitFor({ timeout: 5000 });
  await shoot(phone, PHONE[1], 'muted');
  await phone.page.keyboard.press('m');
  await phone.page.locator('.rm-dock .dbtn.off[data-main]').waitFor({ state: 'detached', timeout: 5000 });

  // Leave and come back with motion on: the header flies to Home's card and back, people and the dock rise in.
  await phone.page.emulateMedia({ reducedMotion: 'no-preference' });
  await phone.page.getByRole('button', { name: 'Leave', exact: true }).click();
  const card = phone.page.locator(`.rcard[data-space="${space}"]`).first();
  await card.waitFor({ timeout: 10_000 });
  await sleep(800);
  await card.click();
  const join = phone.page.getByRole('button', { name: /^join$/i }).first();
  if (await join.isVisible().catch(() => false)) await join.click();
  await phone.page.waitForFunction(() => window.__callout?.channels().length > 0 && document.querySelector('.pg-room .rcard.hdr'), null, { timeout: 15_000 });
  await others(phone, 4);
  await sleep(1200);
  await shoot(phone, PHONE[1], 'rejoin');
  await phone.ctx.close();

  // ---- a club PC: five, then two, then one
  const pc = await open(browser, 'Timur', { viewer: true });
  await others(pc, 4);
  await shoot(pc, PC, 'five');
  // Push to talk on the PC: hovering Hold shows its name and key.
  await pc.page.evaluate(() => window.__callout.patchSettings({ transmitMode: 'ptt' }));
  await pc.page.locator('.rm-dock .rm-hold').hover({ timeout: 5000 });
  await sleep(500);
  await shoot(pc, PC, 'ptt');
  await pc.page.mouse.move(4, 4);
  await pc.page.evaluate(() => window.__callout.patchSettings({ transmitMode: 'voice' }));
  for (const p of crowd.splice(1)) await p.ctx.close();
  await others(pc, 1);
  await shoot(pc, PC, 'two');
  for (const p of crowd.splice(0)) await p.ctx.close();
  await others(pc, 0);
  await shoot(pc, PC, 'one');
  await pc.page.getByRole('button', { name: /show qr code/i }).click();
  await pc.page.locator('.tray.show .iv').waitFor({ timeout: 10_000 });
  await shoot(pc, PC, 'invite');
} catch (e) {
  failed++;
  console.log(`FAIL the run stopped: ${e.message.split('\n')[0]}`);
} finally {
  await browser.close();
}
console.log(`${shots} shots in ${OUT}, ${failed} with problems`);
process.exit(failed ? 1 : 0);
