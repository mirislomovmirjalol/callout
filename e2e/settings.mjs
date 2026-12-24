// Settings walk (Room v2): the mouse window and the phone sheet, against the Go server. No room and no mic needed.
//
//   BASE_URL=http://127.0.0.1:8330 node settings.mjs
//
// Mouse (1440x900): Settings opens one 820x620 window on My voice; every group opens from the left; each group shows
// the rows the search list says it has; searching "shovqin" finds Noise filter, Enter opens it and the row glows;
// changing the noise filter by hand makes the sound place "Custom"; Esc clears the search first, then closes.
// Phone (393x852): the sheet starts with the search and "Check my mic", then the groups.
import { chromium } from 'playwright';
import { ENTRIES } from '../web/src/lib/app/settings-index.ts';

const BASE_URL = (process.env.BASE_URL || 'http://127.0.0.1:8080').replace(/\/$/, '');
let failed = 0;
function check(name, ok, detail = '') {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail ? '  (' + detail + ')' : ''}`);
  return ok;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Rows that only exist in some situations (signed in, Windows helper, desktop, signed-out account, a measured delay).
const SOMETIMES = new Set(['check', 'ptt', 'helper', 'gate', 'micvol', 'overlay', 'total', 'friends', 'devices', 'password', 'offline', 'signout', 'signoutall', 'look']);
const GROUP_NAMES = { voice: 'My voice', hear: 'What I hear', delay: 'Delay', alerts: 'Alerts', app: 'App', tools: 'Game tools' };

const browser = await chromium.launch({ headless: true });
try {
  // ---------------------------------------------------------------- mouse window
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log(`page error: ${e.message}`));
  await page.goto(`${BASE_URL}/`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Settings' }).first().click();
  const tray = page.locator('.tray.show');
  await tray.waitFor({ state: 'visible', timeout: 8000 });
  await page.locator('.tray.show .st-page').first().waitFor({ timeout: 8000 });
  await sleep(400);

  const box = await tray.boundingBox();
  check('mouse: Settings is one window, 820x620', (await tray.getAttribute('data-mode')) === 'window' && box && Math.abs(box.width - 820) < 2 && Math.abs(box.height - 620) < 2, JSON.stringify(box));
  check('mouse: it opens on My voice', (await tray.locator('.ui-tray-sec[aria-current="page"]').textContent()).includes('My voice'));
  const secs = await tray.locator('.ui-tray-sec').allTextContents();
  check('mouse: "Check my mic" is the first thing on the left', /Check my mic/.test(secs[0] || ''), secs.join(' | '));

  for (const [id, label] of Object.entries(GROUP_NAMES)) {
    await tray.locator('.ui-tray-sec', { hasText: label }).first().click();
    await sleep(450);
    const want = ENTRIES.filter((e) => e.group === id && !SOMETIMES.has(e.id)).map((e) => e.id);
    const have = await tray.locator('[data-row]').evaluateAll((ns) => ns.map((n) => n.getAttribute('data-row')));
    const missing = want.filter((w) => !have.includes(w));
    check(`mouse: ${label} shows its rows`, missing.length === 0, `missing ${missing.join(',')}`);
  }

  // Search: "shovqin" (Uzbek for noise) finds Noise filter, Enter opens it and the row glows.
  await tray.locator('.ui-tray-sec', { hasText: 'App' }).first().click();
  await sleep(300);
  const search = tray.locator('input[type="search"]').first();
  await search.fill('shovqin');
  await sleep(300);
  const first = tray.locator('.ui-tray-pane').last().locator('button, [role=button]').first();
  check('search: "shovqin" finds Noise filter first', /Noise filter/.test((await first.textContent()) || ''), (await first.textContent()) || '');
  check('search: the result says which group it is in', /In My voice/.test((await tray.locator('.ui-tray-pane').last().textContent()) || ''));
  await search.press('Enter');
  const lit = await page.waitForSelector('.tray.show [data-row="noise"][data-lit]', { timeout: 4000 }).then(() => true, () => false);
  check('search: Enter opens My voice and the Noise filter row glows', lit);
  check('search: the page is on My voice', (await tray.locator('.ui-tray-sec[aria-current="page"]').textContent()).includes('My voice'));
  await sleep(1900);
  check('search: the glow fades after about 1.6 s', (await tray.locator('[data-row="noise"][data-lit]').count()) === 0);

  // A hand-changed sound setting makes the place "Custom".
  const tiles = await tray.locator('.st-place-main').count();
  check('place: the sound places show as tiles', tiles >= 3, String(tiles));
  const picked = () => tray.locator('.st-place-main[aria-pressed="true"]').count();
  const before = await picked();
  if (before > 0) {
    const radios = tray.locator('[data-row="noise"] [role="radio"]');
    const n = await radios.count();
    for (let i = 0; i < n; i++) {
      const r = radios.nth(i);
      if ((await r.getAttribute('aria-checked')) === 'true') continue;
      await r.click();
      break;
    }
    await sleep(400);
    const after = await picked();
    check('place: changing a sound setting by hand leaves no place selected', after === 0, `${before} -> ${after}`);
    check('place: and it says "Custom"', /Custom/.test((await tray.locator('.st-sech', { hasText: /Sound place/ }).first().textContent()) || ''));
  } else {
    console.log('NOTE  place: no place was selected at the start, the Custom check is skipped');
  }

  // Esc clears the search first, then closes.
  await search.fill('mic');
  await sleep(250);
  await search.press('Escape');
  await sleep(150);
  check('esc: the first Esc clears the search and keeps the window', (await search.inputValue()) === '' && (await page.locator('.tray.show').count()) === 1);
  await page.keyboard.press('Escape');
  await sleep(600);
  check('esc: the second Esc closes the window', (await page.locator('.tray.show').count()) === 0);
  await ctx.close();

  // ---------------------------------------------------------------- phone sheet
  const pctx = await browser.newContext({ viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 });
  const phone = await pctx.newPage();
  phone.on('pageerror', (e) => console.log(`page error (phone): ${e.message}`));
  await phone.goto(`${BASE_URL}/`, { waitUntil: 'domcontentloaded' });
  await phone.getByRole('button', { name: 'Settings' }).first().tap();
  const sheet = phone.locator('.tray.show');
  await sheet.waitFor({ state: 'visible', timeout: 8000 });
  await sheet.locator('.st-home, .st-sticky').first().waitFor({ timeout: 8000 }).catch(() => undefined);
  await sleep(500);
  check('phone: Settings opens as a sheet', (await sheet.getAttribute('data-mode')) === 'sheet', (await sheet.getAttribute('data-mode')) || '');
  const rows = await sheet.locator('.ui-tray-pane').first().locator('.ui-row').allTextContents();
  check('phone: "Check my mic" is the first row', /Check my mic/.test(rows[0] || ''), rows[0] || '');
  const text = (rows.join(' | ') || '').toString();
  check('phone: then the groups', ['My voice', 'What I hear', 'Delay', 'Alerts', 'App', 'Game tools'].every((g) => text.includes(g)), text.slice(0, 200));
  await sheet.getByRole('button', { name: /^My voice/ }).first().tap();
  await sleep(500);
  check('phone: a group opens as its own page', (await sheet.locator('[data-row="noise"]').count()) > 0);
  await pctx.close();
} catch (e) {
  failed++;
  console.log(`FAIL  settings walk crashed: ${e.stack || e.message}`);
} finally {
  await browser.close();
}
process.exit(failed ? 1 : 0);
