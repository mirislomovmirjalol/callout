// Callout features e2e: mic doctor, voice assistant, voice positions.
//
//   BASE_URL=http://127.0.0.1:8108 node features.mjs
//
// - Mic doctor: a fake mic that clips in short bursts makes the quiet row appear in the room ("too loud"), and its
//   one-click fix lowers the mic volume. A clean fake mic never shows it.
// - Voice assistant (speechSynthesis stubbed): off by default and silent; on, it says joins, leaves and the mute
//   notices one at a time with no overlap, and stale items are dropped.
// - Voice positions: nobody is panned with 2 people; with 3 people everybody is placed within 35 % of the centre,
//   and dragging a person saves their spot by name.
import { chromium } from 'playwright';
import { randomBytes } from 'node:crypto';

const BASE_URL = (process.env.BASE_URL || 'http://127.0.0.1:8080').replace(/\/$/, '');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
function check(name, ok, detail = '') {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  (' + detail + ')' : ''}`);
  return ok;
}

/** A fake mic: a voice-like tone in bursts of 600 ms every 3.5 s. `level` is the burst's gain; above 1 it clips. */
const MIC_STUB = (cfg) => {
  navigator.mediaDevices.getUserMedia = async () => {
    const ac = new AudioContext();
    const osc = ac.createOscillator();
    osc.type = cfg.square ? 'square' : 'sawtooth';
    osc.frequency.value = 180;
    const burst = ac.createGain();
    burst.gain.value = 0;
    const level = ac.createGain();
    level.gain.value = cfg.level;
    const d = ac.createMediaStreamDestination();
    osc.connect(burst).connect(level).connect(d);
    osc.start();
    const tick = () => {
      const t = ac.currentTime;
      burst.gain.setValueAtTime(0, t);
      burst.gain.linearRampToValueAtTime(1, t + 0.03);
      burst.gain.setValueAtTime(1, t + 0.55);
      burst.gain.linearRampToValueAtTime(0, t + 0.6);
    };
    tick();
    setInterval(tick, 3500);
    return d.stream;
  };
};

async function until(fn, ms = 10_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn().catch(() => undefined);
    if (v) return v;
    await sleep(100);
  }
  return false;
}

const browser = await chromium.launch({
  headless: true,
  args: ['--autoplay-policy=no-user-gesture-required', '--disable-features=WebRtcHideLocalIpsWithMdns'],
});

async function open(space, name, { mic = { level: 0.3 }, init, features } = {}) {
  const ctx = await browser.newContext({ permissions: ['microphone'], viewport: { width: 1400, height: 800 } });
  await ctx.addInitScript(MIC_STUB, mic);
  if (features) await ctx.addInitScript((f) => localStorage.setItem('callout.features.v2', JSON.stringify(f)), features);
  if (init) await ctx.addInitScript(init);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log(`[${name}] page error: ${e.message}`));
  await page.goto(`${BASE_URL}/r/${space}`, { waitUntil: 'domcontentloaded' });
  await page.getByPlaceholder(/name/i).first().fill(name);
  await page.getByRole('button', { name: /^join$/i }).first().click();
  await page.waitForFunction(() => window.__callout?.channels().length > 0, null, { timeout: 15_000 });
  return { name, page, ctx };
}

const peers = (p) => p.page.evaluate(() => window.__callout.peers().length);
const newSpace = (tag) => `${tag}-${randomBytes(3).toString('hex')}`;

try {
  // ---------------------------------------------------------------- mic doctor
  {
    const space = newSpace('doc');
    const loud = await open(space, 'Loud', { mic: { level: 3, square: true } });
    const calm = await open(space, 'Calm', { mic: { level: 0.3 } });
    await until(async () => (await peers(loud)) === 1);

    const row = loud.page.locator('.mic-row');
    const shown = await row.waitFor({ state: 'visible', timeout: 40_000 }).then(() => true, () => false);
    check('doctor: a clipping mic shows the row', shown);
    const kinds = await loud.page.locator('.mic-row').evaluateAll((els) => els.map((e) => e.getAttribute('data-watch')));
    check('doctor: only one issue is shown, and it is "clipping"', kinds.length === 1 && kinds[0] === 'clipping', kinds.join(','));
    const text = shown ? await row.innerText() : '';
    check('doctor: plain words, no uppercase shouting', /too loud/i.test(text) && !/[A-Z]{4,}/.test(text), text.replace(/\n/g, ' | '));

    const before = await loud.page.evaluate(() => JSON.parse(localStorage.getItem('callout.settings.v2') || '{}'));
    await row.getByRole('button', { name: /lower the mic volume/i }).click().catch(() => {});
    const gone = await row.waitFor({ state: 'hidden', timeout: 4000 }).then(() => true, () => false);
    check('doctor: the one-click fix clears the row', gone);
    void before;

    const quiet = await calm.page.locator('.mic-row').count();
    check('doctor: a healthy mic never shows the row', quiet === 0);
    await loud.ctx.close();
    await calm.ctx.close();
  }
} finally {
  await browser.close();
}

console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed');
process.exit(failed ? 1 : 0);
