// Callout chat and soundboard e2e.
//
//   BASE_URL=http://127.0.0.1:8102 node chat.mjs
//
// Two browsers talk both ways; a third joins late and gets the history; chat crosses channels; a soundboard
// clip arrives and plays; "Mute their sounds" silences one person's clips; sending too fast shows a notice.
import { chromium } from 'playwright';
import { randomBytes } from 'node:crypto';
import { makeChannels } from './lib/rooms.mjs';

const BASE_URL = (process.env.BASE_URL || 'http://127.0.0.1:8080').replace(/\/$/, '');
const space = `chat-${randomBytes(3).toString('hex')}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
function check(name, ok, detail = '') {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  (' + detail + ')' : ''}`);
  return ok;
}

const MIC_STUB = () => {
  // Chromium's fake capture device hangs on some macOS setups: feed a generated tone instead.
  navigator.mediaDevices.getUserMedia = async () => {
    const ac = new AudioContext();
    const osc = ac.createOscillator();
    osc.frequency.value = 440;
    const g = ac.createGain();
    g.gain.value = 0.3;
    const d = ac.createMediaStreamDestination();
    osc.connect(g).connect(d);
    osc.start();
    return d.stream;
  };
};

/** Lets the test lose a chat frame on its way out, or hold it back, and pull the socket. */
const NET_STUB = () => {
  const send = WebSocket.prototype.send;
  window.__net = { mode: 'pass', held: [], ws: null };
  WebSocket.prototype.send = function (data) {
    if (this.url.includes('/ws')) window.__net.ws = this;
    if (typeof data === 'string' && data.startsWith('{"t":"chat"')) {
      if (window.__net.mode === 'drop') return;
      if (window.__net.mode === 'hold') return void window.__net.held.push(() => send.call(this, data));
    }
    send.call(this, data);
  };
};

async function until(label, fn, ms = 10_000) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    last = await fn().catch(() => undefined);
    if (last) return last;
    await sleep(100);
  }
  return false;
}

async function openPerson(browser, name) {
  // 1400 px wide: the chat panel is a column next to the roster.
  const ctx = await browser.newContext({ permissions: ['microphone'], viewport: { width: 1400, height: 800 } });
  await ctx.addInitScript(MIC_STUB);
  await ctx.addInitScript(NET_STUB);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log(`[${name}] page error: ${e.message}`));
  await page.goto(`${BASE_URL}/r/${space}`, { waitUntil: 'domcontentloaded' });
  await page.getByPlaceholder(/name/i).first().fill(name);
  await page.getByRole('button', { name: /^join$/i }).first().click();
  await page.waitForFunction(() => window.__callout?.channels().length > 0, null, { timeout: 15_000 });
  return { name, page };
}

const chatOf = (p) => p.page.evaluate(() => window.__callout.chat().map((m) => `${m.name}: ${m.text}`));
const soundsOf = (p) => p.page.evaluate(() => window.__callout.sounds());

async function say(p, text) {
  const input = p.page.locator('#chat-input');
  await input.fill(text);
  await input.press('Enter');
}

const browser = await chromium.launch({
  headless: true,
  args: ['--autoplay-policy=no-user-gesture-required', '--disable-features=WebRtcHideLocalIpsWithMdns'],
});

try {
  // A new space has the Lobby only: somebody makes Team 1 first, and goes once Anna is in.
  const maker = await makeChannels(BASE_URL, space, ['Team 1']);
  const anna = await openPerson(browser, 'Anna');
  maker.close();
  const bea = await openPerson(browser, 'Bea');
  await until('both in the space', async () => (await anna.page.evaluate(() => window.__callout.peers().length)) === 1);

  // ---- chat both ways
  await say(anna, 'Hello from Anna');
  check('Bea receives Anna\'s message', await until('', async () => (await chatOf(bea)).includes('Anna: Hello from Anna')));
  // The server echoes the sender's own message a moment after the others get it.
  check('Anna sees her own message in the panel', await anna.page.getByRole('log').getByText('Hello from Anna').waitFor({ state: 'visible', timeout: 3000 }).then(() => true, () => false));
  await say(bea, 'Hi Anna, see https://example.com/map');
  check('Anna receives Bea\'s reply', await until('', async () => (await chatOf(anna)).some((t) => t.startsWith('Bea: Hi Anna'))));
  const link = anna.page.getByRole('link', { name: 'https://example.com/map' });
  check('links are clickable and safe', (await link.getAttribute('rel')) === 'noopener noreferrer' && (await link.getAttribute('target')) === '_blank');
  const focusedAfterSend = await anna.page.evaluate(() => document.activeElement?.id);
  check('the input keeps focus after sending', focusedAfterSend === 'chat-input', focusedAfterSend);

  // ---- optimistic sending
  const net = (p, mode) => p.page.evaluate((m) => (window.__net.mode = m), mode);
  const mineWith = (p, text) => p.page.locator('.rm-bubble').filter({ hasText: text });
  const stateOf = (p, text) => mineWith(p, text).first().getAttribute('data-state');
  const count = async (p, text) => (await chatOf(p)).filter((t) => t.endsWith(`: ${text}`)).length;
  await net(anna, 'hold');
  await say(anna, 'instant one');
  check('my line shows at once, waiting, with a clock', (await stateOf(anna, 'instant one')) === 'sending' && (await mineWith(anna, 'instant one').locator('.st').isVisible()));
  await anna.page.evaluate(() => {
    window.__net.mode = 'pass';
    window.__net.held.splice(0).forEach((go) => go());
  });
  check('the echo turns it solid', await until('', async () => (await stateOf(anna, 'instant one')) === 'sent'));
  check('and there is one of it', (await mineWith(anna, 'instant one').count()) === 1 && (await count(anna, 'instant one')) === 1);

  await net(anna, 'drop');
  await say(anna, 'lost one');
  const retry = anna.page.getByRole('button', { name: /not sent/i });
  check('no echo in a few seconds: "Not sent. Tap to retry", the text stays', await retry.waitFor({ timeout: 8000 }).then(() => true, () => false) && (await stateOf(anna, 'lost one')) === 'failed');
  await net(anna, 'pass');
  await retry.click();
  check('a retry delivers it', await until('', async () => (await count(bea, 'lost one')) === 1 && (await stateOf(anna, 'lost one')) === 'sent'));
  await sleep(300);
  check('once', (await count(bea, 'lost one')) === 1 && (await count(anna, 'lost one')) === 1 && (await mineWith(anna, 'lost one').count()) === 1);

  // A dropped socket: what the server got is not offered again, what it did not get stays.
  await net(anna, 'drop');
  await say(anna, 'never left');
  await anna.page.evaluate(() => {
    window.__old = window.__net.ws;
    window.__old.close();
  });
  await net(anna, 'pass');
  // The new socket has joined (and its welcome replaced the history) before anything is checked.
  await anna.page.waitForFunction(() => window.__net.ws !== window.__old && window.__net.ws.readyState === 1, null, { timeout: 15_000 });
  await sleep(1000);
  check('after a reconnect the unsent line is still there as not sent', (await stateOf(anna, 'never left')) === 'failed');
  check('and the delivered ones are there once', (await mineWith(anna, 'lost one').count()) === 1 && (await mineWith(anna, 'instant one').count()) === 1 && (await retry.count()) === 1);
  await retry.click();
  check('and it can still be sent', await until('', async () => (await count(bea, 'never left')) === 1));

  // An app that has not reloaded sends no cid.
  const old = new WebSocket(BASE_URL.replace(/^http/, 'ws') + '/ws');
  await new Promise((r) => (old.onopen = r));
  old.send(JSON.stringify({ t: 'join', space, name: 'Oldie', password: '', muted: false, deafened: false }));
  await sleep(300);
  old.send(JSON.stringify({ t: 'chat', text: 'from an old app' }));
  check('a message without cid still shows', await anna.page.getByRole('log').getByText('from an old app').waitFor({ timeout: 3000 }).then(() => true, () => false));
  old.close();

  // ---- history for a late joiner
  const cleo = await openPerson(browser, 'Cleo');
  const history = await until('history', async () => (await chatOf(cleo)).length >= 2 && chatOf(cleo));
  check('a late joiner gets the history in order', Array.isArray(history) && history[0] === 'Anna: Hello from Anna' && history[1].startsWith('Bea: Hi Anna') && history.at(-1) === 'Oldie: from an old app', JSON.stringify(history));
  const ids = await cleo.page.evaluate(() => window.__callout.chat().map((m) => m.id));
  check('history has no duplicates', new Set(ids).size === ids.length);

  // ---- chat is for the whole space, across channels
  await cleo.page.evaluate(() => window.__callout.moveTo('team-1'));
  await until('cleo moved', async () => (await cleo.page.evaluate(() => window.__callout.channel())) === 'team-1');
  await say(anna, 'Message to every channel');
  check('chat reaches people in another channel', await until('', async () => (await chatOf(cleo)).includes('Anna: Message to every channel')));
  await say(cleo, 'Cleo from team 1');
  check('and from another channel back', await until('', async () => (await chatOf(anna)).includes('Cleo: Cleo from team 1')));

  // ---- soundboard
  await anna.page.getByRole('button', { name: 'Sounds', exact: true }).click();
  await anna.page.getByRole('button', { name: 'Horn' }).click();
  const horn = await until('', async () => (await soundsOf(bea)).find((s) => s.sound === 'airhorn'));
  check('a soundboard clip arrives for someone in the channel', horn && horn.name === 'Anna' && horn.played === true, JSON.stringify(horn));
  check('it does not reach another channel', !(await soundsOf(cleo)).some((s) => s.sound === 'airhorn'));
  check('the sender hears their own clip', await until('', async () => (await soundsOf(anna)).some((s) => s.sound === 'airhorn' && s.played)));
  await anna.page.keyboard.press('Escape');

  // ---- per-person sound mute
  await bea.page.getByRole('button', { name: /Anna/ }).first().click();
  await bea.page.getByRole('button', { name: 'Mute their sounds' }).click();
  await sleep(300);
  await anna.page.getByRole('button', { name: 'Sounds', exact: true }).click();
  await anna.page.getByRole('button', { name: 'Nice' }).click();
  const ding = await until('', async () => (await soundsOf(bea)).find((s) => s.sound === 'ding'));
  check('muted sounds are skipped for that listener', ding && ding.played === false, JSON.stringify(ding));
  await anna.page.keyboard.press('Escape');

  // ---- slow down
  // Sounds and Chat share the side panel, so go back to Chat first.
  await anna.page.keyboard.press('t');
  const input = anna.page.locator('#chat-input');
  for (let i = 0; i < 12; i++) {
    await input.fill(`spam ${i}`);
    await input.press('Enter');
  }
  check('sending too fast shows a notice in the chat, not an error page', await anna.page.getByText(/too fast/i).first().waitFor({ state: 'visible', timeout: 3000 }).then(() => true, () => false));
  check('and the call is still up', (await anna.page.evaluate(() => window.__callout.channels().length)) > 0);
} catch (e) {
  check('chat test ran to the end', false, e.message);
} finally {
  await browser.close().catch(() => {});
}

console.log(failed ? `\nFAIL: ${failed} check(s) failed` : '\nPASS: chat and soundboard behave.');
process.exit(failed ? 1 : 0);
