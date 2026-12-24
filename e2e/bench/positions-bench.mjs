// Voice positions: our head model against the browser's HRTF panner, measured offline (no call, no sound card).
//
//   node positions-bench.mjs            Chromium and WebKit (the iPhone Safari engine)
//   BROWSERS=chromium node positions-bench.mjs
//
// 1. Delay: an impulse goes through each renderer in an OfflineAudioContext. Reported per ear: where the sound
//    starts (first sample above 1 % of that ear's peak) and where its peak is, both relative to the untouched impulse.
//    Our model must start the near ear at 0 samples and the far ear at the time difference (0.6 ms = 29 samples at 90 degrees).
// 2. Cost: VOICES voices (9 by default, a club PC with a full channel) of looped noise through each renderer for
//    SECONDS seconds; the render time gives the share of one CPU core the renderer needs in real time.
//
// The model's numbers come from web/src/lib/audio/positions-core.ts itself, so the bench checks what ships.
import { chromium, webkit } from 'playwright';
import { ears, SHADOW_HZ } from '../../web/src/lib/audio/positions-core.ts';

const SECONDS = Number(process.env.SECONDS || 20);
const VOICES = Number(process.env.VOICES || 9);
const ROUNDS = Number(process.env.ROUNDS || 3);
const which = (process.env.BROWSERS || 'chromium,webkit').split(',');

// The ear settings for the places we test, computed in node from the shipped model.
const PLACES = [1, 0.5, 0.25];
const MODEL = Object.fromEntries(PLACES.map((p) => [p, ears(p)]));

async function bench({ model, shelfHz, seconds, voices, rounds }) {
  const RATE = 48000;
  const OfflineCtx = window.OfflineAudioContext || window.webkitOfflineAudioContext;

  /** The renderers: each takes (ctx, source) and returns the node to connect to the destination. */
  const head = (place) => (ctx, src) => {
    const merger = ctx.createChannelMerger(2);
    const e = model[place];
    [e.left, e.right].forEach((ear, i) => {
      const d = ctx.createDelay(0.002);
      d.channelCount = 1;
      d.channelCountMode = 'explicit';
      d.delayTime.value = ear.delay;
      const f = ctx.createBiquadFilter();
      f.type = 'highshelf';
      f.frequency.value = shelfHz;
      f.gain.value = ear.shelfDb;
      const g = ctx.createGain();
      g.gain.value = ear.gain;
      src.connect(d);
      d.connect(f);
      f.connect(g);
      g.connect(merger, 0, i);
    });
    return merger;
  };
  const hrtf = (place) => (ctx, src) => {
    const p = ctx.createPanner();
    p.panningModel = 'HRTF';
    p.distanceModel = 'linear';
    p.rolloffFactor = 0;
    const a = (place * Math.PI) / 2;
    if (p.positionX) {
      p.positionX.value = Math.sin(a);
      p.positionY.value = 0;
      p.positionZ.value = -Math.cos(a);
    } else {
      p.setPosition(Math.sin(a), 0, -Math.cos(a));
    }
    src.connect(p);
    return p;
  };
  const stereo = (place) => (ctx, src) => {
    const p = ctx.createStereoPanner();
    p.pan.value = place;
    src.connect(p);
    return p;
  };
  const direct = () => (ctx, src) => {
    const g = ctx.createGain();
    src.connect(g);
    return g;
  };

  // ---- 1. impulse delay
  const AT = 512;
  const LEN = 8192;
  async function impulse(make) {
    const ctx = new OfflineCtx(2, LEN, RATE);
    const buf = ctx.createBuffer(1, LEN, RATE);
    buf.getChannelData(0)[AT] = 1;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const g = ctx.createGain();
    g.channelCount = 1;
    g.channelCountMode = 'explicit';
    src.connect(g);
    make(ctx, g).connect(ctx.destination);
    src.start();
    const out = await ctx.startRendering();
    return [0, 1].map((ch) => {
      const x = out.getChannelData(ch);
      let peak = 0;
      let at = -1;
      for (let i = 0; i < x.length; i++) if (Math.abs(x[i]) > peak) { peak = Math.abs(x[i]); at = i; }
      let onset = -1;
      for (let i = 0; i < x.length; i++) if (Math.abs(x[i]) > peak * 0.01) { onset = i; break; }
      let energy = 0;
      for (let i = 0; i < x.length; i++) energy += x[i] * x[i];
      return { onset: onset - AT, peak: at - AT, db: Math.round(10 * Math.log10(energy || 1e-12) * 10) / 10 };
    });
  }
  const delays = {};
  for (const [name, make] of [
    ['direct', direct()],
    ['model 90°', head(1)],
    ['model 45°', head(0.5)],
    ['model 22°', head(0.25)],
    ['hrtf 90°', hrtf(1)],
    ['hrtf 45°', hrtf(0.5)],
    ['hrtf 22°', hrtf(0.25)],
    ['stereo panner 0.35', stereo(0.35)],
  ]) {
    try {
      const [l, r] = await impulse(make);
      delays[name] = { leftOnset: l.onset, leftPeak: l.peak, leftDb: l.db, rightOnset: r.onset, rightPeak: r.peak, rightDb: r.db };
    } catch (e) {
      delays[name] = { error: String(e) };
    }
  }

  // ---- 2. cost: voices x seconds of noise through each renderer
  async function cost(make) {
    const ctx = new OfflineCtx(2, seconds * RATE, RATE);
    const noise = ctx.createBuffer(1, RATE, RATE);
    const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * 0.1;
    for (let v = 0; v < voices; v++) {
      const src = ctx.createBufferSource();
      src.buffer = noise;
      src.loop = true;
      const g = ctx.createGain();
      g.channelCount = 1;
      g.channelCountMode = 'explicit';
      src.connect(g);
      make(ctx, g, v).connect(ctx.destination);
      src.start();
    }
    const t0 = performance.now();
    await ctx.startRendering();
    return performance.now() - t0;
  }
  const spread = (v) => -1 + (2 * v) / Math.max(1, voices - 1);
  const costs = {};
  for (const [name, make] of [
    ['direct', (ctx, src) => direct()(ctx, src)],
    ['stereo panner', (ctx, src, v) => stereo(spread(v))(ctx, src)],
    ['model', (ctx, src, v) => head([1, 0.5, 0.25][v % 3] * (v % 2 ? -1 : 1))(ctx, src)],
    ['hrtf', (ctx, src, v) => hrtf(spread(v))(ctx, src)],
  ]) {
    const runs = [];
    for (let r = 0; r < rounds; r++) {
      try {
        runs.push(await cost(make));
      } catch (e) {
        costs[name] = { error: String(e) };
        break;
      }
    }
    if (runs.length) {
      const ms = runs.sort((a, b) => a - b)[Math.floor(runs.length / 2)];
      costs[name] = { renderMs: Math.round(ms), corePct: Math.round((ms / (seconds * 1000)) * 1000) / 10 };
    }
  }
  return { delays, costs };
}

const MODEL_ALL = { ...MODEL, '-1': ears(-1), '-0.5': ears(-0.5), '-0.25': ears(-0.25) };
for (const name of which) {
  const type = name === 'webkit' ? webkit : chromium;
  const browser = await type.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.goto('about:blank');
    const res = await page.evaluate(bench, { model: MODEL_ALL, shelfHz: SHADOW_HZ, seconds: SECONDS, voices: VOICES, rounds: ROUNDS });
    console.log(`\n${name} ${browser.version()}: impulse, samples at 48 kHz relative to the untouched impulse (onset = first sample above 1 % of that ear's peak)`);
    console.table(res.delays);
    console.log(`${name}: ${VOICES} voices x ${SECONDS} s offline render, median of ${ROUNDS} (corePct = share of one core in real time)`);
    console.table(res.costs);
  } finally {
    await browser.close();
  }
}
