// The interface half of accounts.mjs: real browsers against the same server.
// A phone signs up (name, colour, glyph), a club PC signs in by QR, Devices signs the PC out, a squad is made,
// a second phone joins by its invite link, then lock, friend request, friend presence on Home, passing the host
// role and a kick. The sign-in is the dev-only provider (test build with ENV=dev).
import { chromium } from 'playwright';
import { check, sleep, until } from './accounts.mjs';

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

const SHOTS = new URL('../screenshots', import.meta.url).pathname;

export async function accountsUi({ BASE, IPHONE, CLUB }) {
  const browser = await chromium.launch();
  const opened = [];
  const person = async (kind, label) => {
    const phone = kind === 'phone';
    const ctx = await browser.newContext(
      phone
        ? { userAgent: IPHONE, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, permissions: ['microphone'] }
        : { userAgent: CLUB, viewport: { width: 1280, height: 800 }, permissions: ['microphone'] },
    );
    await ctx.addInitScript(MIC_STUB);
    const page = await ctx.newPage();
    page.on('pageerror', (e) => console.log(`[${label}] page error: ${e.message}`));
    opened.push(ctx);
    return { ctx, page, label };
  };
  // Desktop has the rail instead of the buttons in the Home header.
  // UI_SHOTS=1 keeps a picture of each screen for a visual check.
  const shot = (p, name) => (process.env.UI_SHOTS ? p.page.waitForTimeout(500).then(() => p.page.screenshot({ path: `${SHOTS}/accounts-${name}.png` })) : undefined);
  const homeBtn = (p, name) => p.page.locator(p.label === 'pc' ? `#rail .rbtn[aria-label="${name}"]` : `.pg-home .ibtn[aria-label="${name}"]`);
  const call = (p, method, path, body) =>
    p.page.evaluate(
      async ([m, u, b]) => {
        const r = await fetch(u, { method: m, headers: b ? { 'Content-Type': 'application/json' } : undefined, body: b ? JSON.stringify(b) : undefined });
        return { status: r.status, json: await r.json().catch(() => null) };
      },
      [method, path, body],
    );
  const home = (p) => p.page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
  // Escape goes one step back inside a tray, and closes it from the first step.
  const closeTray = async (p) => {
    for (let i = 0; i < 4 && (await p.page.locator('.tray.show').count()) > 0; i++) {
      await p.page.keyboard.press('Escape');
      await sleep(450);
    }
  };
  const inRoom = (p) => p.page.waitForFunction(() => window.__callout?.channels().length > 0, null, { timeout: 15_000 }).then(() => true, () => false);
  const path = (p) => p.page.evaluate(() => location.pathname);
  const tapTwice = async (p, name) => {
    const b = p.page.getByRole('button', { name });
    await b.click();
    await b.click();
  };

  /** Phone: Home, Sign in, the dev sign-in, then the look picker every new account gets. */
  const signUp = async (p, name, glyph, color) => {
    await home(p);
    await homeBtn(p, 'Sign in').click();
    await p.page.getByRole('button', { name: 'Dev sign-in' }).click();
    const field = p.page.locator('.tray').getByRole('textbox', { name: 'Your name' });
    await field.waitFor({ timeout: 8000 });
    await field.fill(name);
    await p.page.getByRole('radio', { name: glyph, exact: true }).click();
    await p.page.getByRole('radio', { name: color, exact: true }).click();
    await p.page.getByRole('button', { name: 'Save', exact: true }).click();
    await p.page.getByText('Signed in on this phone').waitFor({ timeout: 8000 });
  };

  try {
    const ana = await person('phone', 'ana');
    const pc = await person('pc', 'pc');

    // ---- a new account on a phone
    await signUp(ana, 'Ana', 'flame', 'teal');
    const me = (await call(ana, 'GET', '/api/me')).json;
    check('UI: sign-up on the phone keeps name, colour and glyph', me.user.name === 'Ana' && me.user.color === 'teal' && me.user.glyph === 'flame' && me.device.kind === 'phone', JSON.stringify(me));
    await closeTray(ana);

    // ---- the club PC shows a QR, the phone approves, the PC signs in over its own socket
    await home(pc);
    await homeBtn(pc, 'Sign in').click();
    const num = (await pc.page.getByTestId('match').textContent({ timeout: 8000 })) ?? '';
    const code = (await pc.page.locator('p[data-code]').getAttribute('data-code', { timeout: 8000 })) ?? '';
    await pc.page.locator('.qrsign svg').waitFor({ timeout: 8000 });
    check('UI: the PC tray shows a QR and a 2-digit number', /^\d\d$/.test(num) && code.length === 43 && (await pc.page.locator('.qrsign svg').count()) === 1, `${num} ${code}`);
    await shot(pc, 'pc-qr');
    await ana.page.goto(`${BASE}/q/${code}`, { waitUntil: 'domcontentloaded' });
    await ana.page.getByText('Sign in on this computer?').waitFor({ timeout: 8000 });
    await shot(ana, 'phone-approve');
    const choices = await ana.page.locator('.numpick button').allTextContents();
    const who = (await ana.page.locator('.who').textContent()) ?? '';
    check('UI: the phone asks "Sign in on this computer?", names the browser, offers three numbers with the right one', choices.length === 3 && choices.includes(num) && /Chrome on Windows/.test(who), `${choices} ${who}`);
    await ana.page.locator('.numpick button', { hasText: new RegExp(`^${num}$`) }).click();
    await ana.page.getByText('The computer is signed in.').waitFor({ timeout: 8000 });
    await homeBtn(pc, 'Account').waitFor({ timeout: 8000 });
    const pcMe = (await call(pc, 'GET', '/api/me')).json;
    check('UI: the PC is signed in as Ana with a 12-hour club session', pcMe?.user?.name === 'Ana' && pcMe.device.kind === 'pc' && pcMe.device.expiresAt - Date.now() < 12.1 * 3600e3, JSON.stringify(pcMe));
    await ana.page.goto(`${BASE}/q/${code}`, { waitUntil: 'domcontentloaded' });
    check('UI: the used code is refused', await ana.page.getByText('This code ran out').waitFor({ timeout: 8000 }).then(() => true, () => false));

    // ---- Devices: the phone signs the PC out
    await home(ana);
    await homeBtn(ana, 'Account').click();
    await ana.page.getByRole('button', { name: 'Devices' }).click();
    await ana.page.locator('.devrow[data-device="pc"]').waitFor({ timeout: 8000 });
    check('UI: Devices lists this phone and the PC', (await ana.page.locator('.devrow').count()) === 2 && /This device/.test((await ana.page.locator('.devrow[data-device="phone"]').textContent()) ?? ''));
    await shot(ana, 'devices');
    await ana.page.locator('.devrow[data-device="pc"] .out').click();
    await ana.page.locator('.devrow[data-device="pc"]').waitFor({ state: 'detached', timeout: 8000 });
    await sleep(500);
    check('UI: signing the PC out from the phone ends its session', (await call(pc, 'GET', '/api/me')).status === 401);
    await closeTray(ana);

    // ---- a squad, made from the New room tray
    await home(ana);
    await ana.page.locator('.pg-home .plus[aria-label="New room"]').click();
    await ana.page.getByRole('textbox', { name: 'Room name' }).fill('raid-night');
    await ana.page.getByRole('button', { name: 'Continue' }).click();
    await ana.page.getByRole('button', { name: /Keep it as a squad/ }).click();
    await ana.page.getByRole('button', { name: 'Create squad' }).click();
    check('UI: Ana is in her squad room', await inRoom(ana));
    const room = await path(ana);
    const squadId = room.replace('/r/sq-', '');
    check('UI: the squad room is sq-<id> and its header carries the squad name', /^\/r\/sq-[a-z0-9]{10}$/.test(room) && /Raid night/.test((await ana.page.locator('.rcard.hdr .rn').textContent()) ?? ''), room);
    await ana.page.getByRole('button', { name: 'Chat' }).first().click();
    await ana.page.getByRole('textbox', { name: /message/i }).fill('remember me');
    await ana.page.keyboard.press('Enter');
    check('UI: chat works in the squad', await until(() => ana.page.evaluate(() => window.__callout.chat().some((m) => m.text === 'remember me')), 6000));
    await closeTray(ana);

    // ---- Bob signs up and joins by the invite link
    const bob = await person('phone', 'bob');
    await signUp(bob, 'Bob', 'bolt', 'orange');
    await closeTray(bob);
    await ana.page.getByRole('button', { name: 'Squad', exact: true }).click();
    await ana.page.getByRole('button', { name: 'Invite link' }).click();
    const linkEl = ana.page.locator('.linkrow span').filter({ hasText: '/s/' });
    await linkEl.waitFor({ timeout: 8000 });
    const invite = ((await linkEl.textContent()) ?? '').trim();
    check('UI: the host gets an invite link and a QR', /\/s\/[a-z0-9]{16}$/.test(invite) && (await ana.page.locator('.tray .qr svg').count()) > 0, invite);
    await bob.page.goto(`${BASE}/s/${invite.split('/s/')[1]}`, { waitUntil: 'domcontentloaded' });
    await bob.page.getByText('Join Raid night').waitFor({ timeout: 8000 });
    await shot(bob, 'phone-invite');
    await bob.page.getByRole('button', { name: 'Join squad' }).click();
    check('UI: Bob joins the squad from the link', await inRoom(bob));
    // Bob's view: Ana is removed at the end.
    const members = async () => ((await call(bob, 'GET', `/api/squads/${squadId}`)).json?.members ?? []).map((m) => `${m.name}:${m.role}`).sort().join();
    check('UI: Ana is host and Bob a guest', (await members()) === 'Ana:host,Bob:guest', await members());
    await closeTray(ana);

    // ---- lock: the host's tray, and what a guest does not get
    await ana.page.getByRole('button', { name: 'Squad', exact: true }).click();
    await shot(ana, 'squad-tray');
    await ana.page.getByRole('button', { name: 'Lock the squad' }).click();
    check('UI: the host locks the squad', await until(async () => (await call(ana, 'GET', `/api/squads/${squadId}`)).json?.locked === true, 6000));
    await bob.page.getByRole('button', { name: 'Squad', exact: true }).click();
    await bob.page.locator('.memrow', { hasText: 'Ana' }).waitFor({ timeout: 8000 });
    check('UI: a guest sees the members but no host controls', (await bob.page.getByRole('button', { name: 'Lock the squad' }).count()) === 0 && (await bob.page.getByRole('button', { name: /^Remove / }).count()) === 0);
    await closeTray(bob);
    await ana.page.getByRole('button', { name: 'Lock the squad' }).click();
    check('UI: and unlocks it again', await until(async () => (await call(ana, 'GET', `/api/squads/${squadId}`)).json?.locked === false, 6000));

    // ---- friends: Ana asks from the squad, Bob accepts in the Friends step
    await ana.page.getByRole('button', { name: 'Add Bob as a friend' }).click();
    await closeTray(ana);
    await home(bob);
    await homeBtn(bob, 'Account').click();
    await bob.page.getByRole('button', { name: /^Friends/ }).click();
    await bob.page.getByRole('button', { name: 'Accept' }).click();
    check('UI: Bob accepts the request in the Friends step', await until(async () => (await call(bob, 'GET', '/api/friends')).json?.friends?.some((f) => f.name === 'Ana'), 6000));
    await closeTray(bob);

    // ---- presence: Bob is in the squad room, Ana is on Home and sees it
    await bob.page.goto(`${BASE}${room}`, { waitUntil: 'domcontentloaded' });
    await bob.page.getByRole('button', { name: /^join$/i }).first().click();
    check('UI: Bob is back in the squad room', await inRoom(bob));
    await home(ana);
    const friend = ana.page.locator('.fr', { hasText: 'Bob' });
    await ana.page.locator('.fr .join').waitFor({ timeout: 10_000 });
    const card = ana.page.locator(`.rcard[data-space="sq-${squadId}"]`);
    check('UI: Home shows a squad card, and friend Bob online in Raid night with a Join pill', /Raid night/.test((await friend.textContent()) ?? '') && (await card.count()) === 1 && /Raid night/.test((await card.textContent()) ?? ''));
    await shot(ana, 'home-friends');
    await friend.click();
    check('UI: tapping the friend joins the squad room', (await inRoom(ana)) && (await path(ana)) === room);
    check('UI: the squad kept its chat', await ana.page.evaluate(() => window.__callout.chat().some((m) => m.text === 'remember me')));

    // ---- pass the host role, then the new host removes Ana
    await ana.page.getByRole('button', { name: 'Squad', exact: true }).click();
    await tapTwice(ana, 'Make Bob host');
    check('UI: Ana passes the host role to Bob (two taps)', await until(async () => (await members()) === 'Ana:guest,Bob:host', 6000), await members());
    await bob.page.getByRole('button', { name: 'Squad', exact: true }).click();
    check('UI: Bob\'s tray shows the host controls', await bob.page.getByRole('button', { name: 'Lock the squad' }).waitFor({ timeout: 8000 }).then(() => true, () => false));
    check('UI: Ana\'s tray lost them', await until(async () => (await ana.page.getByRole('button', { name: 'Lock the squad' }).count()) === 0, 6000));
    await tapTwice(bob, 'Remove Ana');
    check('UI: the host removes Ana from the members', await until(async () => (await members()) === 'Bob:host', 6000), await members());
    check('UI: Ana is sent home', await until(async () => (await path(ana)) === '/', 8000));
    await ana.page.waitForTimeout(300);
    check('UI: and the squad is gone from her Home', await until(async () => (await ana.page.locator('.rcard[data-space^="sq-"]').count()) === 0, 6000));
  } catch (e) {
    // What the browsers showed when it stopped (e2e/screenshots is not tracked).
    for (const c of opened) for (const [i, pg] of c.pages().entries()) await pg.screenshot({ path: `${SHOTS}/accounts-ui-${opened.indexOf(c)}-${i}.png` }).catch(() => undefined);
    throw e;
  } finally {
    for (const c of opened) await c.close().catch(() => undefined);
    await browser.close();
  }
}
