// Lighthouse-style load numbers at 4x CPU throttle: LCP, TBT, JS bytes (raw and gzip) for Home, the room and the Deck.
//   BASE_URL=http://127.0.0.1:8101 node perf-load.mjs
import { chromium, devices } from 'playwright';
import { gzipSync } from 'node:zlib';
import { randomBytes } from 'node:crypto';

const BASE_URL = (process.env.BASE_URL || 'http://127.0.0.1:8101').replace(/\/$/, '');
const RUNS = Number(process.env.RUNS || 5);
const median = (a) => [...a].sort((x, y) => x - y)[a.length >> 1];
const browser = await chromium.launch({ headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });

async function load(label, url, { after } = {}) {
  const rows = [];
  for (let i = 0; i < RUNS; i++) {
    const ctx = await browser.newContext({ ...devices['iPhone 15'], permissions: ['microphone'] });
    await ctx.addInitScript(() => {
      navigator.mediaDevices.getUserMedia = async () => { const ac = new AudioContext(); const d = ac.createMediaStreamDestination(); ac.createOscillator().connect(d); return d.stream; };
      window.__lcp = 0; window.__tasks = []; window.__fcp = 0;
      new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__lcp = e.startTime; }).observe({ type: 'largest-contentful-paint', buffered: true });
      new PerformanceObserver((l) => { for (const e of l.getEntries()) if (e.name === 'first-contentful-paint') window.__fcp = e.startTime; }).observe({ type: 'paint', buffered: true });
      new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__tasks.push([e.startTime, e.duration]); }).observe({ type: 'longtask', buffered: true });
    });
    const page = await ctx.newPage();
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    await cdp.send('Network.enable');
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
    let raw = 0, gz = 0, n = 0;
    const pending = [];
    page.on('response', (r) => {
      const u = new URL(r.url());
      if (!/\.js$/.test(u.pathname) && !(r.headers()['content-type'] || '').includes('javascript')) return;
      pending.push(r.body().then((b) => { raw += b.length; gz += gzipSync(b).length; n++; }).catch(() => {}));
    });
    await page.goto(url(), { waitUntil: 'load' });
    if (after) await after(page);
    await page.waitForTimeout(1500);
    await Promise.all(pending);
    const m = await page.evaluate(() => ({ lcp: window.__lcp, fcp: window.__fcp, tbt: window.__tasks.filter(([s]) => s >= window.__fcp).reduce((a, [, d]) => a + Math.max(0, d - 50), 0) }));
    rows.push({ ...m, raw, gz, n });
    await ctx.close();
  }
  const f = (k) => Math.round(median(rows.map((r) => r[k])));
  console.log(`${label.padEnd(22)} LCP ${String(f('lcp')).padStart(5)} ms  TBT ${String(f('tbt')).padStart(4)} ms  JS ${(f('raw') / 1024).toFixed(0).padStart(4)} kB raw / ${(f('gz') / 1024).toFixed(0).padStart(3)} kB gzip in ${f('n')} files`);
}

await load('Home /', () => `${BASE_URL}/`);
const SKIP_ROOM = !!process.env.NO_ROOM; // no server behind a bare `vite preview`
const room = `perf-${randomBytes(3).toString('hex')}`;
if (!SKIP_ROOM) await load('Room (join)', () => `${BASE_URL}/r/${room}`, {
  after: async (page) => {
    await page.getByPlaceholder(/name/i).first().fill('Perf');
    await page.getByRole('button', { name: /^join$/i }).first().click();
    await page.waitForFunction(() => window.__callout?.channels().length > 0, null, { timeout: 15_000 });
  },
});
await load('Deck /d/x/y', () => `${BASE_URL}/d/perf/abcd1234`);
await browser.close();
