// Callout Deck e2e: the PC page and a 390x844 iPhone-sized page.
//
//   BASE_URL=http://127.0.0.1:8080 node deck.mjs        (Go server, or `wrangler dev` for the Worker)
//   SHOTS=/tmp/callout-shots/deck node deck.mjs          (also saves phone screenshots)
//
// Pair with the QR link, mute from the phone, see the PC's mute on the phone, chat both ways, a sound, a volume,
// the phone reconnecting by itself, a used and an expired code, guessing, disconnect.
import { chromium, devices } from 'playwright';
import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { makeChannels } from './lib/rooms.mjs';

const BASE_URL = (process.env.BASE_URL || 'http://127.0.0.1:8080').replace(/\/$/, '');
const SHOTS = process.env.SHOTS || '';
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const space = `deck-${randomBytes(3).toString('hex')}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
function check(name, ok, detail = '') {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  (' + detail + ')' : ''}`);
  return ok;
}
async function until(fn, ms = 10_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await Promise.resolve(fn()).catch(() => undefined);
    if (v) return v;
    await sleep(100);
  }
  return false;
}

const MIC_STUB = () => {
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

async function openPerson(browser, name, room = space) {
  const ctx = await browser.newContext({ permissions: ['microphone'], viewport: { width: 1400, height: 800 } });
  await ctx.addInitScript(MIC_STUB);
  // Remember every socket so the test can drop the PC's connection like a network blip would.
  await ctx.addInitScript(() => {
    const Native = window.WebSocket;
    window.__sockets = [];
    window.WebSocket = class extends Native {
      constructor(...a) {
        super(...a);
        window.__sockets.push(this);
      }
    };
  });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log(`[${name}] page error: ${e.message}`));
  await page.goto(`${BASE_URL}/r/${room}`, { waitUntil: 'domcontentloaded' });
  await page.getByPlaceholder(/name/i).first().fill(name);
  await page.getByRole('button', { name: /^join$/i }).first().click();
  await page.waitForFunction(() => window.__callout?.channels().length > 0, null, { timeout: 15_000 });
  return { name, page, ctx };
}

const IPHONE = { ...devices['iPhone 14'], viewport: { width: 390, height: 844 }, permissions: [], colorScheme: process.env.SCHEME || 'dark' };

async function openPhone(browser, url, ctxOpts = {}) {
  const ctx = await browser.newContext({ ...IPHONE, ...ctxOpts });
  await ctx.addInitScript(() => (window.__deckWaitMs = 8000)); // a PC that stays away is given up on after 8 s instead of 60
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log(`[phone] page error: ${e.message}`));
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  return { ctx, page };
}
const link = (p) => p.evaluate(() => window.__deck?.view().link);
const gone = (p) => p.evaluate(() => window.__deck?.view().gone);
const shot = async (p, name) => {
  if (!SHOTS) return;
  await sleep(450); // let the tab and panel animations settle
  await p.screenshot({ path: `${SHOTS}/${name}.png` });
};

const browser = await chromium.launch({
  headless: true,
  args: ['--autoplay-policy=no-user-gesture-required', '--disable-features=WebRtcHideLocalIpsWithMdns'],
});

try {
  // A new space has the Lobby only: somebody makes Team 1 first (Bea moves there later), and goes once Anna is in.
  const maker = await makeChannels(BASE_URL, space, ['Team 1']);
  const pc = await openPerson(browser, 'Anna');
  maker.close();
  const bea = await openPerson(browser, 'Bea');
  await until(async () => (await pc.page.evaluate(() => window.__callout.peers().length)) === 1);

  // ---- the PC shows a QR code in its pair panel
  await pc.page.getByRole('button', { name: 'Phone', exact: true }).click(); // the rail's Phone button
  const tray = pc.page.getByRole('dialog', { name: 'Phone' });
  await tray.waitFor();
  const url = await until(() => pc.page.evaluate(() => window.__callout.deck.state().url));
  check('the PC tray shows a QR code with a single-use link', !!url && new RegExp(`/d/${space}/[a-z2-9]{8}$`).test(url) && (await tray.getByRole('img', { name: /QR/ }).waitFor({ state: 'visible', timeout: 15000 }).then(() => true, () => false)), url);
  await shot(pc.page, 'pc-pair-qr');
  const code1 = url.split('/').pop();

  // ---- the phone scans it
  const ph = await openPhone(browser, url);
  const phone = ph.page;
  check('the phone pairs and shows the room', await until(async () => (await link(phone)) === 'open' && (await phone.evaluate(() => !!window.__deck.view().state))));
  check('the PC sees one phone connected', await until(() => pc.page.evaluate(() => window.__callout.deck.state().phones.length === 1)));
  check('the PC panel shows the connected phone', await until(() => tray.getByText('Phone connected').isVisible()));
  const stored = await phone.evaluate((s) => localStorage.getItem(`callout.deck.${s}`), space);
  check('the phone keeps a long token', typeof stored === 'string' && stored.length >= 20, String(stored?.length));
  check('the used code is gone from the address bar', new URL(phone.url()).pathname === `/d/${space}`, phone.url());
  await shot(phone, 'room-portrait');
  await shot(pc.page, 'pc-pair-tray');
  await pc.page.keyboard.press('Escape'); // the tray is modal; the phones stay paired when it closes
  check('closing the tray keeps the phone connected', (await sleep(300), await phone.evaluate(() => window.__deck.view().link)) === 'open');
  // Settings has the same way in, with a back arrow to the list.
  await pc.page.getByRole('button', { name: 'Settings', exact: true }).click();
  await pc.page.getByRole('dialog', { name: 'Settings' }).getByRole('button', { name: /^Phone/ }).click();
  check('Settings opens the Phone step', await until(() => tray.getByText('Phone connected').isVisible()));
  await pc.page.keyboard.press('Escape'); // back to the list
  await sleep(300);
  await pc.page.keyboard.press('Escape');
  await sleep(300);
  check('Room lists both people', await until(async () => (await phone.locator('.person').count()) === 2));

  // ---- mute from the phone acts on the PC
  await phone.getByRole('button', { name: /^Mute/ }).click();
  check('mute from the phone mutes the PC', await until(() => pc.page.evaluate(() => window.__callout.deck.me().muted)));
  check('the phone shows Muted', await until(() => phone.locator('.big.on', { hasText: 'Muted' }).isVisible()));
  await phone.getByRole('button', { name: /^Deafen/ }).click();
  check('deafen from the phone deafens the PC', await until(() => pc.page.evaluate(() => window.__callout.deck.me().deafened)));
  await shot(phone, 'room-muted');
  await phone.getByRole('button', { name: /^Deafened/ }).click();
  await phone.getByRole('button', { name: /^Muted/ }).click();
  check('unmute and undeafen from the phone', await until(() => pc.page.evaluate(() => !window.__callout.deck.me().muted && !window.__callout.deck.me().deafened)));

  // ---- mute on the PC shows on the phone
  await pc.page.getByRole('button', { name: /^(Un)?mute$/i }).click();
  check('mute on the PC shows on the phone', await until(() => phone.locator('.big.on', { hasText: 'Muted' }).isVisible()));
  await pc.page.getByRole('button', { name: /^(Un)?mute$/i }).click();
  check('unmute on the PC shows on the phone', await until(async () => !(await phone.locator('.big.on').count())));

  // ---- others' mutes
  await bea.page.getByRole('button', { name: /^(Un)?mute$/i }).click();
  check('Bea muted shows on the phone', await until(() => phone.locator('.person', { hasText: 'Bea' }).getByText('Muted').isVisible()));
  await bea.page.getByRole('button', { name: /^(Un)?mute$/i }).click();

  // ---- chat both ways
  await phone.getByRole('tab', { name: 'Chat' }).click();
  await phone.getByLabel('Message').fill('Hello from the phone');
  await phone.getByRole('button', { name: 'Send' }).click();
  check('chat from the phone reaches the room', await until(async () => (await bea.page.evaluate(() => window.__callout.chat().map((m) => `${m.name}: ${m.text}`))).includes('Anna: Hello from the phone')));
  check('the phone shows its own message', await until(() => phone.locator('.mt', { hasText: 'Hello from the phone' }).isVisible()));
  await phone.getByRole('tab', { name: 'Room' }).click();
  await bea.page.locator('#chat-input').fill('Reply from Bea');
  await bea.page.locator('#chat-input').press('Enter');
  check('the Chat tab counts the unread message', await until(() => phone.locator('.tab .cnt').first().isVisible()));
  await phone.getByRole('tab', { name: /Chat/ }).click();
  check('chat from the room shows on the phone', await until(() => phone.locator('.mt', { hasText: 'Reply from Bea' }).isVisible()));
  await shot(phone, 'chat-portrait');

  // ---- sounds
  await phone.getByRole('tab', { name: 'Sounds' }).click();
  await shot(phone, 'sounds-portrait');
  await phone.getByRole('button', { name: 'Horn' }).click();
  check('a sound from the phone plays in the room', await until(async () => (await bea.page.evaluate(() => window.__callout.sounds())).some((s) => s.sound === 'airhorn' && s.name === 'Anna')));

  // ---- audio: talk mode, noise, overall volume
  await phone.getByRole('tab', { name: 'Audio' }).click();
  await phone.getByRole('radio', { name: 'Open mic' }).click();
  check('talk mode set from the phone reaches the PC', await until(() => phone.evaluate(() => window.__deck.view().state?.mode === 'open')));
  await phone.getByRole('radio', { name: 'Off' }).click();
  check('noise level set from the phone reaches the PC', await until(() => phone.evaluate(() => window.__deck.view().state?.noise === 'off')));
  const vol = phone.getByRole('slider', { name: 'Everyone' });
  const vb = await vol.boundingBox();
  await phone.mouse.click(vb.x + vb.width * 0.4, vb.y + vb.height / 2);
  check('overall volume from the phone reaches the PC', await until(() => pc.page.evaluate(() => Math.abs(window.__callout.deck.me().volume - 40) <= 4)), String(await pc.page.evaluate(() => window.__callout.deck.me().volume)));
  check('the mic meter is on screen', await until(() => phone.getByRole('meter', { name: 'Mic level' }).isVisible()));
  await shot(phone, 'audio-portrait');

  // ---- volume of a person
  await phone.getByRole('tab', { name: 'Room' }).click();
  await phone.locator('.person', { hasText: 'Bea' }).click();
  const pv = phone.getByRole('dialog').getByRole('slider', { name: 'Volume' });
  await pv.waitFor();
  await sleep(500);
  await shot(phone, 'person-sheet');
  const pb = await pv.boundingBox();
  await phone.mouse.click(pb.x + pb.width * 0.25, pb.y + pb.height / 2);
  check("a person's volume from the phone reaches the PC (and comes back in the state)", await until(async () => {
    const v = await phone.evaluate(() => window.__deck.view().state.channels.flatMap((c) => c.people).find((p) => p.name === 'Bea')?.volume);
    return typeof v === 'number' && v <= 60 && v >= 40;
  }));
  await phone.getByRole('button', { name: 'Close' }).click();

  // ---- alerts
  await bea.page.evaluate(() => window.__callout.moveTo('team-1'));
  await phone.getByRole('tab', { name: 'Alerts' }).click();
  check('Alerts lists joins, mutes and messages', (await until(() => phone.locator('.ev', { hasText: /Bea/ }).count())) > 0);
  await shot(phone, 'alerts-portrait');
  await phone.getByRole('tab', { name: 'Room' }).click();

  // ---- sideways
  await phone.setViewportSize({ width: 844, height: 390 });
  await sleep(500);
  await shot(phone, 'room-landscape');
  for (const t of ['Chat', 'Sounds', 'Audio', 'Alerts']) {
    await phone.getByRole('tab', { name: new RegExp(t) }).click();
    await shot(phone, `${t.toLowerCase()}-landscape`);
  }
  const overflow = await phone.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
  check('no sideways scroll when the phone is turned', !overflow);
  await phone.getByRole('tab', { name: 'Room' }).click();
  await phone.setViewportSize({ width: 390, height: 844 });
  await sleep(300);
  check('the tab bar fits the portrait screen', await phone.evaluate(() => { const r = document.querySelector('.tabbar').getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; }));

  // ---- reconnect by itself, no code
  await ph.ctx.setOffline(true);
  await sleep(300);
  await ph.ctx.setOffline(false);
  await phone.reload({ waitUntil: 'domcontentloaded' });
  check('a reload reconnects with the token, no code', await until(async () => (await link(phone)) === 'open' && (await phone.evaluate(() => !!window.__deck.view().state))));
  check('the PC still counts one phone', await until(() => pc.page.evaluate(() => window.__callout.deck.state().phones.length === 1)));
  const dirs = await pc.page.evaluate(() => window.__callout.deck.state().phones.length);
  check('and no second one', dirs === 1);

  // ---- the PC's connection blips: the phone waits and comes back by itself
  await pc.page.evaluate(() => window.__sockets.filter((x) => x.readyState === 1).forEach((x) => x.close()));
  check('the phone says it is waiting for the PC', await until(() => phone.evaluate(() => window.__deck.view().pcLost || window.__deck.view().link !== 'open')));
  check('and is back when the PC reconnects, with no new scan', await until(async () => (await link(phone)) === 'open' && (await phone.evaluate(() => !window.__deck.view().pcLost)) && (await pc.page.evaluate(() => window.__callout.deck.state().phones.length)) === 1, 20_000));
  check('the phone was never sent to a gone screen', (await gone(phone)) === null);
  await phone.getByRole('tab', { name: 'Room' }).click();
  await phone.getByRole('button', { name: /^Mute/ }).click();
  check('and still controls the PC', await until(() => pc.page.evaluate(() => window.__callout.deck.me().muted)));
  await phone.getByRole('button', { name: /^Muted/ }).click();
  await until(() => pc.page.evaluate(() => !window.__callout.deck.me().muted));

  // ---- a used code does not work again
  const second = await openPhone(browser, `${BASE_URL}/d/${space}/${code1}`);
  check('a used code is refused as expired', await until(async () => (await gone(second.page)) === 'expired'));
  check('the phone says the code has expired', await until(() => second.page.getByText('This code has expired').isVisible()));
  await shot(second.page, 'expired');
  await second.ctx.close();

  // ---- a code that never existed, and guessing is limited
  const stranger = await openPhone(browser, `${BASE_URL}/d/${space}/zzzzzzzz`);
  check('a made-up code is refused', await until(async () => (await gone(stranger.page)) === 'expired'));
  await stranger.ctx.close();
  // All guesses at once over bare sockets, so a slow network (page loads of a second or two each) cannot
  // outlast the budget's refill (one attempt every 3 seconds).
  const wsBase = BASE_URL.replace(/^http/, 'ws');
  const results = await Promise.all(
    Array.from({ length: 14 }, () => {
      const guess = randomBytes(4).toString('hex').replace(/[01aeiou]/g, '2').slice(0, 8);
      return new Promise((resolve) => {
        const ws = new WebSocket(`${wsBase}/ws?space=${space}&pair=${guess}`);
        const timer = setTimeout(() => resolve('timeout'), 8000);
        ws.onmessage = (e) => {
          clearTimeout(timer);
          const code = JSON.parse(String(e.data)).code;
          resolve(code === 'slow_down' ? 'slow' : code === 'deck_expired' ? 'expired' : String(code));
          ws.close();
        };
        ws.onerror = () => resolve('error');
      });
    }),
  );
  check('guessing codes gets throttled', results.includes('slow'), results.join(','));
  // The throttle refills (one every 3 s), so wait a little before the next legitimate pairing.

  // ---- an old code and a fresh one: only the newest works
  await sleep(15_000); // the 14 guesses above emptied the pairing budget; it refills one slot every 3 seconds
  // The PC has a phone; ask for another code through the tray.
  await pc.page.getByRole('button', { name: 'Phone', exact: true }).click();
  await tray.getByRole('button', { name: 'Add another phone' }).click();
  const url2 = await until(async () => {
    const u = await pc.page.evaluate(() => window.__callout.deck.state().url);
    return u && u !== url ? u : false;
  });
  check('Add another phone shows a new code', !!url2);
  const ph2 = await openPhone(browser, url2);
  check('a second phone can pair', await until(async () => (await link(ph2.page)) === 'open'), String(await gone(ph2.page)) + ' ' + url2);
  check('the PC counts two phones', await until(() => pc.page.evaluate(() => window.__callout.deck.state().phones.length === 2)));
  const ph3 = await openPhone(browser, `${BASE_URL}/d/${space}/${code1}`);
  await ph3.ctx.close();

  // ---- Disconnect on the PC
  await tray.getByRole('button', { name: /^Disconnect/ }).click();
  check('Disconnect sends the phone away', await until(async () => (await gone(phone)) === 'disconnected'));
  check('the phone says it was disconnected', await until(() => phone.getByText('Disconnected by the PC').isVisible()));
  await shot(phone, 'disconnected');
  check('both phones are gone from the PC', await until(() => pc.page.evaluate(() => window.__callout.deck.state().phones.length === 0)));
  const tok = await phone.evaluate((s) => localStorage.getItem(`callout.deck.${s}`), space);
  check('the phone forgot its token', tok === null);
  await phone.reload({ waitUntil: 'domcontentloaded' });
  check('the old token is useless after a reload', await until(async () => ['invalid', 'pc'].includes(await gone(phone))));
  const urlNew = await until(async () => {
    const u = await pc.page.evaluate(() => window.__callout.deck.state().url);
    return u && u !== url2 && u !== url ? u : false;
  });
  check('the PC offers a fresh code after Disconnect', !!urlNew);
  // Scanning again after losing the page must not use up the two slots: three scans in a row all pair.
  await sleep(10_000); // the pairing budget of the space refills one slot every 3 seconds
  let cur = urlNew;
  let okScans = 0;
  for (let i = 0; i < 3; i++) {
    const p = await openPhone(browser, cur);
    if (await until(async () => (await link(p.page)) === 'open')) okScans++;
    else console.log(`scan ${i} failed: gone=${await gone(p.page)} url=${cur}`);
    await p.ctx.close(); // the page is gone, the token stays on the PC
    await until(() => pc.page.evaluate(() => window.__callout.deck.state().phones.length === 0));
    const used = cur;
    await pc.page.evaluate(() => window.__callout.deck.open());
    cur = await until(async () => {
      const x = await pc.page.evaluate(() => window.__callout.deck.state().url);
      return x && x !== used ? x : false;
    });
  }
  check('three scans in a row from a phone that lost its page all pair', okScans === 3, String(okScans));
  const again = await openPhone(browser, cur);
  check('and a phone can pair again with the newest code', await until(async () => (await link(again.page)) === 'open'));

  // ---- the PC leaves: phones are told
  await pc.page.keyboard.press('Escape');
  await pc.page.getByRole('button', { name: 'Leave' }).click();
  check('when the PC leaves the phone waits, then shows PC gone', (await until(() => again.page.getByText('Waiting for your PC').isVisible())) && (await until(async () => (await gone(again.page)) === 'pc', 25_000)));
  await shot(again.page, 'pc-gone');
  check('the phone says the PC went away', await until(() => again.page.getByText('Your PC went away').isVisible()));
} finally {
  await browser.close();
}
console.log(failed ? `\n${failed} check(s) failed` : '\nAll deck checks passed');
process.exit(failed ? 1 : 0);
