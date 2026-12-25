// The fast lane in a real call (web/src/lib/call/lane.ts): it takes over on one network, mute silences it, a dead lane hands
// the voice back to the normal path, and a friend without it still hears and is heard.
//   ./scripts/e2e.sh lane
import { chromium } from 'playwright';
import { randomBytes } from 'node:crypto';

const BASE_URL = (process.env.BASE_URL || 'http://127.0.0.1:8080').replace(/\/$/, '');
const args = ['--autoplay-policy=no-user-gesture-required', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'];
let failed = 0;
const check = (name, ok, more = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${more ? ` (${more})` : ''}`);
  if (!ok) failed++;
};

function setup({ name, fastLane }) {
  localStorage.setItem('callout.settings.v2', JSON.stringify({ nickname: name, cues: false, micAuto: false, transmitMode: 'open', suppression: 'off', fastLane }));
  localStorage.setItem('callout.intro.v1', '1');
  localStorage.setItem('callout.onboarded.v1', '1');
  const Native = window.Worker;
  window.Worker = class extends Native {
    constructor(url, options) {
      super(url, options);
      if (String(url).includes('lane-worker')) window.__laneWorker = this;
    }
  };
  // Loudness of what the lane plays, read beside it.
  const Node = window.AudioWorkletNode;
  window.AudioWorkletNode = class extends Node {
    constructor(ctx, kind, options) {
      super(ctx, kind, options);
      if (kind !== 'callout-lane-recv') return;
      const probe = ctx.createAnalyser();
      this.connect(probe);
      window.__lanePeak = async (ms) => {
        const buf = new Float32Array(probe.fftSize);
        let peak = 0;
        for (const end = performance.now() + ms; performance.now() < end; await new Promise((r) => setTimeout(r, 15))) {
          probe.getFloatTimeDomainData(buf);
          for (const v of buf) peak = Math.max(peak, Math.abs(v));
        }
        return peak;
      };
    }
  };
}

const browsers = [];
async function join(space, name, fastLane = true) {
  const browser = await chromium.launch({ headless: true, args });
  browsers.push(browser);
  const ctx = await browser.newContext({ permissions: ['microphone'] });
  await ctx.addInitScript(setup, { name, fastLane });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => check(`no page error (${name})`, false, e.message));
  await page.goto(`${BASE_URL}/r/${space}`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: /^join$/i }).first().click();
  return page;
}
const path = (page, name) => page.evaluate((n) => window.__callout.peers().find((p) => p.name === n)?.playout ?? null, name);
const until = (page, name, want, timeout = 25_000) =>
  page.waitForFunction(([n, w]) => window.__callout?.peers().find((p) => p.name === n)?.playout === w, [name, want], { timeout }).then(() => true, () => false);

const space = `lane-${randomBytes(3).toString('hex')}`;
try {
  const a = await join(space, 'Ann');
  await a.waitForFunction(() => window.__callout?.channel());
  const b = await join(space, 'Bob');
  check('Ann hears Bob on the fast lane', await until(a, 'Bob', 'lane'));
  check('Bob hears Ann on the fast lane', await until(b, 'Ann', 'lane'));
  const loud = await a.evaluate(() => window.__lanePeak(2500));
  check('the voice is there', loud > 0.01, loud.toFixed(3));

  await b.getByRole('button', { name: /^mute$/i }).first().click();
  await a.waitForTimeout(700);
  const quiet = await a.evaluate(() => window.__lanePeak(2500));
  check('a muted friend is silent on the lane', quiet === 0, String(quiet));
  await b.getByRole('button', { name: /^unmute$/i }).first().click();
  await a.waitForTimeout(500);
  check('and back after unmuting', (await a.evaluate(() => window.__lanePeak(2500))) > 0.01);

  const c = await join(space, 'Cat', false);
  check('a friend without the lane is heard the normal way', await until(a, 'Cat', 'native'));
  check('and hears others the normal way', await until(c, 'Ann', 'native'));
  await a.waitForTimeout(4000);
  check('still the normal way, and sound arrives', (await path(a, 'Cat')) === 'native' && (await c.evaluate(() => window.__callout.peers().every((p) => p.packetsReceived > 100))));

  await b.evaluate(() => window.__laneWorker.terminate());
  check('a dead lane hands the voice back', await until(a, 'Bob', 'native', 5000));
} finally {
  await Promise.all(browsers.map((x) => x.close().catch(() => {})));
}
process.exit(failed ? 1 : 0);
