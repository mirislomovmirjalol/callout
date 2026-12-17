// Callout e2e: 3 headless Chromium participants join one room and we check
// that every one of them sees the other two, connected, with audio flowing.
//
//   BASE_URL=http://127.0.0.1:8080 pnpm test
import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BASE_URL = (process.env.BASE_URL || 'http://127.0.0.1:8080').replace(/\/$/, '');
const PARTICIPANTS = 3;
const TIMEOUT_MS = 30_000;
const SHOTS = path.join(path.dirname(fileURLToPath(import.meta.url)), 'screenshots');
const room = `e2e-${randomBytes(3).toString('hex')}`;
const url = `${BASE_URL}/r/${room}`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const peersOf = (page) =>
  page.evaluate(() => (window.__callout?.peers ? window.__callout.peers() : null)).catch(() => null);

async function main() {
  await mkdir(SHOTS, { recursive: true });

  // Is the server (and frontend) there at all?
  try {
    const res = await fetch(`${BASE_URL}/healthz`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
  } catch (e) {
    throw new Error(`Cannot reach Callout at ${BASE_URL} (${e.message}). Start it with ./scripts/start.sh --tunnel=false`);
  }

  const browser = await chromium.launch({
    headless: true,
    args: [
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      '--autoplay-policy=no-user-gesture-required',
      // Keep real IPs in ICE candidates so local peers can connect directly.
      '--disable-features=WebRtcHideLocalIpsWithMdns',
    ],
  });

  // From the first visit into a new room: name, "Start a room", Create (that click is what creates the AudioContext).
  {
    const ctx = await browser.newContext({ permissions: ['microphone'], viewport: { width: 1000, height: 700 } });
    await ctx.addInitScript(() => {
      navigator.mediaDevices.getUserMedia = async () => {
        const ac = new AudioContext();
        return ac.createMediaStreamDestination().stream;
      };
    });
    const page = await ctx.newPage();
    await page.goto(BASE_URL + '/', { waitUntil: 'domcontentloaded' });
    await page.getByPlaceholder(/name/i).first().fill('Starter');
    await page.getByRole('button', { name: /start a room/i }).first().click();
    const title = 'squad ' + Math.random().toString(36).slice(2, 6);
    await page.getByPlaceholder('Room name').fill(title);
    await page.getByRole('button', { name: /^create$/i }).click();
    // The id is the name as a slug and a random end that starts with a digit.
    await page.waitForFunction(() => /^\/r\/squad-[a-z0-9]{4}-\d[a-z0-9]{3}$/.test(location.pathname), null, { timeout: 10_000 });
    await page.waitForFunction(() => window.__callout?.channels().length > 0, null, { timeout: 15_000 });
    console.log(`New room: Create led into ${new URL(page.url()).pathname}`);
    await ctx.close();
  }

  const names = Array.from({ length: PARTICIPANTS }, (_, i) => `Tester${i + 1}`);
  const pages = [];
  let failure = null;
  let final = [];

  try {
    for (const name of names) {
      const ctx = await browser.newContext({ permissions: ['microphone'], viewport: { width: 1000, height: 700 } });
      // Chromium's fake capture device hangs on some macOS setups; feed a generated
      // tone as the mic instead (set REAL_FAKE_MIC=1 to use the fake device).
      if (!process.env.REAL_FAKE_MIC) {
        await ctx.addInitScript(() => {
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
        });
      }
      const page = await ctx.newPage();
      page.on('pageerror', (e) => console.log(`[${name}] page error: ${e.message}`));
      pages.push(page);
      await page.goto(url, { waitUntil: 'domcontentloaded' });

      // Nickname field: by placeholder, then label, then any text input.
      let input = page.getByPlaceholder(/name/i).first();
      if (!(await input.isVisible({ timeout: 5000 }).catch(() => false))) input = page.getByLabel(/name/i).first();
      if (!(await input.isVisible({ timeout: 2000 }).catch(() => false))) input = page.locator('input[type="text"], input:not([type])').first();
      try {
        await input.waitFor({ state: 'visible', timeout: 10_000 });
      } catch {
        throw new Error(`[${name}] could not find a nickname input at ${url}. Is the frontend built and embedded (scripts/build.sh)?`);
      }
      await input.fill(name);
      const join = page.getByRole('button', { name: /^join$/i }).first();
      try {
        await join.waitFor({ state: 'visible', timeout: 10_000 });
      } catch {
        throw new Error(`[${name}] could not find a "Join" button.`);
      }
      await join.click(); // user gesture for AudioContext
      console.log(`${name} joined ${room}`);
    }

    // Poll up to 30 s until everyone is healthy and audio is flowing.
    const deadline = Date.now() + TIMEOUT_MS;
    let ok = false;
    while (Date.now() < deadline && !ok) {
      const first = await Promise.all(pages.map(peersOf));
      const connected = first.every(
        (p) => Array.isArray(p) && p.length === PARTICIPANTS - 1 && p.every((x) => x.connectionState === 'connected'),
      );
      if (!connected) {
        final = first;
        await sleep(500);
        continue;
      }
      await sleep(2000);
      const second = await Promise.all(pages.map(peersOf));
      final = second;
      ok = second.every(
        (p, i) =>
          Array.isArray(p) &&
          p.length === PARTICIPANTS - 1 &&
          p.every((x) => {
            const before = first[i].find((y) => y.id === x.id);
            return x.connectionState === 'connected' && before && x.packetsReceived > before.packetsReceived;
          }),
      );
    }

    if (!pages.length || final.some((p) => p === null)) {
      failure = 'window.__callout.peers() is not available on the page (frontend not exposing the debug hook yet?).';
    } else if (!ok) {
      failure = `Timed out after ${TIMEOUT_MS / 1000}s: not all peers connected with audio flowing.`;
    }
  } catch (e) {
    failure = e.message;
  } finally {
    for (let i = 0; i < pages.length; i++) {
      await pages[i].screenshot({ path: path.join(SHOTS, `${names[i]}.png`) }).catch(() => {});
    }
    await browser.close().catch(() => {});
  }

  // Result table
  const rows = [];
  final.forEach((peers, i) => {
    if (!Array.isArray(peers)) return rows.push({ participant: names[i], peer: '-', state: 'n/a' });
    if (!peers.length) rows.push({ participant: names[i], peer: '(none)', state: '-' });
    for (const p of peers)
      rows.push({
        participant: names[i],
        peer: p.name ?? p.id,
        state: p.connectionState,
        ping: p.ping,
        type: p.type,
        packetsReceived: p.packetsReceived,
      });
  });
  if (rows.length) console.table(rows);
  console.log(`Screenshots: ${SHOTS}`);

  if (failure) {
    console.error(`\nFAIL: ${failure}`);
    process.exit(1);
  }
  console.log('\nPASS: all participants connected and audio is flowing.');
  process.exit(0);
}

main().catch((e) => {
  console.error(`\nFAIL: ${e.message}`);
  process.exit(1);
});
