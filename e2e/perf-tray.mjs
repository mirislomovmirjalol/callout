// Frame timing while trays close, at 4x CPU throttle.
//   BASE_URL=http://127.0.0.1:8101 node perf-tray.mjs [phone]
import { chromium, devices } from 'playwright';
import { randomBytes } from 'node:crypto';

const BASE_URL = (process.env.BASE_URL || 'http://127.0.0.1:8101').replace(/\/$/, '');
const phone = process.argv[2] === 'phone';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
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
const browser = await chromium.launch({ headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
const ctx = await browser.newContext(
  phone ? { ...devices['iPhone 15'], permissions: ['microphone'] } : { permissions: ['microphone'], viewport: { width: 1400, height: 800 } },
);
await ctx.addInitScript(MIC_STUB);
const page = await ctx.newPage();
page.on('pageerror', (e) => console.log('page error', e.message));
const room = `${BASE_URL}/r/perf-${randomBytes(3).toString('hex')}`;
// Two other people with a tone on their mic, so levels and speaking rings update the whole time.
for (const n of ['Anna', 'Bea']) {
  const c2 = await browser.newContext({ permissions: ['microphone'], viewport: { width: 1000, height: 700 } });
  await c2.addInitScript(MIC_STUB);
  const p2 = await c2.newPage();
  await p2.goto(room, { waitUntil: 'domcontentloaded' });
  await p2.getByPlaceholder(/name/i).first().fill(n);
  await p2.getByRole('button', { name: /^join$/i }).first().click();
  await p2.waitForFunction(() => window.__callout?.channels().length > 0, null, { timeout: 15_000 });
}
await page.goto(room, { waitUntil: 'domcontentloaded' });
await page.getByPlaceholder(/name/i).first().fill('Perf');
await page.getByRole('button', { name: /^join$/i }).first().click();
await page.waitForFunction(() => window.__callout?.channels().length > 0, null, { timeout: 15_000 });
await sleep(2500);
console.log('peers', await page.evaluate(() => window.__callout.peers().length));
const cdp = await ctx.newCDPSession(page);
await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });

await page.evaluate(() => {
  window.__frames = [];
  window.__rec = false;
  window.__loaf = [];
  try { new PerformanceObserver((l) => { if (window.__rec) for (const e of l.getEntries()) window.__loaf.push(Math.round(e.duration) + 'ms/blocking' + Math.round(e.blockingDuration)); }).observe({ type: 'long-animation-frame', buffered: false }); } catch {}
  let last = performance.now();
  const tick = (t) => {
    if (window.__rec) window.__frames.push(t - last);
    last = t;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
});

async function trial(label, open, close) {
  const out = [];
  for (let i = 0; i < 4; i++) {
    await open();
    await sleep(900);
    await page.evaluate(() => { window.__frames = []; window.__rec = true; });
    await close();
    await sleep(700);
    const f = await page.evaluate(() => { window.__rec = false; return window.__frames; });
    console.log('  loaf', await page.evaluate(() => window.__loaf.splice(0).join(' ')));
    out.push(f);
    await sleep(300);
  }
  const all = out.flat();
  const worst = Math.max(...all);
  const over = all.filter((x) => x > 20).length;
  console.log(`${label}: frames=${all.length} worst=${worst.toFixed(1)}ms over20=${over} perRunWorst=${out.map((f) => Math.max(...f).toFixed(0)).join(',')}`);
  return worst;
}
const dock = (n) => page.locator(`.dbtn[aria-label="${n}"]`);
await trial('sounds (close button)', () => dock('Soundboard').click(), () => page.locator('.tray .close').click());
await trial('sounds (scrim)', () => dock('Soundboard').click(), () => page.mouse.click(5, 5));
await trial('settings (Escape)', () => page.evaluate(() => document.querySelector('.rail button, [aria-label="Settings"]')?.click()), () => page.keyboard.press('Escape'));
await trial('invite (close)', () => page.locator('.rcard button:has-text("Invite"), button:has-text("Invite")').first().click(), () => page.locator('.tray .close').click());
await browser.close();
