// Real mouth-to-ear delay, measured instead of estimated.
//
//   BASE_URL=http://127.0.0.1:8107 pnpm test:latency
//
// Two separate browsers join one channel. Speech is fed in where the microphone would be; the far side
// records what comes out of the call. Both ends log the loudness envelope with the same wall clock, and the
// shift that lines the two envelopes up is the delay. It covers: capture stream, suppressor, gate, Opus,
// network, jitter buffer and WebAudio. It does not cover the sound card at either end (add ~10 ms each).
//
// Env:
//   SETTINGS='{"suppression":"rnnoise"}'  app settings to start from (merged into localStorage)
//   FEATURES='{"positions":true,"positionsForce":true}'  voice features (voice positions work with one teammate when forced)
//   RUNS=3  SECONDS=12  SPEECH=/path/to/speech.wav (default: macOS `say`, else a synthetic voice)
//   SETTLE_MS=4000  how long to wait after connecting before measuring
//   LABEL=name  JSON=1  print one JSON line at the end
//   SEND=1  also measure the send path alone (what the talker's call chain adds before the packet leaves)
//   PLAYOUT=1  also tap the app's own audio graph just before its output (only exists when voices play through
//              WebAudio: boost or voice positions) and report playMs. playMs minus delayMs is what that graph adds
//              on top of the received track; positions off plays natively and has no such tap. Also reports the
//              app context's baseLatency/outputLatency in ms.
//   LS='{"key":"value"}'  extra raw localStorage entries (experiments)
//   DEBUG=1  forward the pages' and workers' console output
//
// Reports p50 and worst over the runs, plus NetEq's own counters for the measured window: concealed,
// accelerated (removed) and decelerated (inserted) samples, in ms of audio. Climbing counters mean the
// jitter buffer is fighting the network and the audio is being stretched or patched.
import { chromium } from 'playwright';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { envelopeDelay, median } from './lib/envelope.mjs';

const BASE_URL = (process.env.BASE_URL || 'http://127.0.0.1:8080').replace(/\/$/, '');
const RUNS = Number(process.env.RUNS || 3);
const SECONDS = Number(process.env.SECONDS || 12);
const SETTINGS = JSON.parse(process.env.SETTINGS || '{}');
const FEATURES = JSON.parse(process.env.FEATURES || '{}');
const LS = JSON.parse(process.env.LS || '{}');

function speech() {
  if (process.env.SPEECH) return readFileSync(process.env.SPEECH).toString('base64');
  if (process.platform !== 'darwin') return '';
  const dir = mkdtempSync(path.join(tmpdir(), 'callout-'));
  try {
    const file = path.join(dir, 's.wav');
    execFileSync('say', ['-r', '190', '-o', file, '--data-format=LEI16@48000',
      'Two long, one B. Flash out. He is low, push him now. Smoke mid, I am rotating. Drop me a rifle please. Nice shot. Last one, short.']);
    return readFileSync(file).toString('base64');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Logs {wall clock ms, sample index} and one RMS value per 48 samples (1 ms). */
const METER = `registerProcessor('meter', class extends AudioWorkletProcessor {
  constructor() { super(); this.n = 0; this.sum = 0; this.k = 0; this.env = []; this.clock = []; }
  process([input], [output]) {
    const x = input[0];
    this.clock.push([Date.now(), this.n]);
    for (let i = 0; i < 128; i++) {
      const v = x ? x[i] : 0;
      if (output[0]) output[0][i] = v;
      this.sum += v * v;
      if (++this.k === 48) { this.env.push(Math.sqrt(this.sum / 48)); this.sum = 0; this.k = 0; }
    }
    this.n += 128;
    if (this.env.length >= 250) { this.port.postMessage({ env: this.env, clock: this.clock }); this.env = []; this.clock = []; }
    return true;
  }
})`;

function instrument({ meter, wav, settings, features, ls, name, sendTap, playout }) {
  localStorage.setItem('callout.settings.v2', JSON.stringify({ nickname: name, cues: false, micAuto: false, ...settings }));
  if (Object.keys(features).length) localStorage.setItem('callout.features.v2', JSON.stringify(features));
  for (const [k, v] of Object.entries(ls)) localStorage.setItem(k, v);
  localStorage.setItem('callout.intro.v1', '1');
  localStorage.setItem('callout.onboarded.v1', '1');
  const log = (window.__meter = { in: { env: [], clock: [] }, out: { env: [], clock: [] }, send: { env: [], clock: [] }, hop: { env: [], clock: [] }, play: { env: [], clock: [] } });
  const url = URL.createObjectURL(new Blob([meter], { type: 'text/javascript' }));
  const tap = async (ctx, side) => {
    await ctx.audioWorklet.addModule(url);
    const node = new AudioWorkletNode(ctx, 'meter');
    node.port.onmessage = ({ data }) => { log[side].env.push(...data.env); log[side].clock.push(...data.clock); };
    return node;
  };
  let stub = null;
  // The lobby preview and the call both open the mic; they share one stub.
  navigator.mediaDevices.getUserMedia = async () => {
    stub ??= (async () => {
      const ctx = new AudioContext({ sampleRate: 48000 });
      const dest = ctx.createMediaStreamDestination();
      if (wav) {
        const bytes = Uint8Array.from(atob(wav), (c) => c.charCodeAt(0));
        const src = new AudioBufferSourceNode(ctx, { buffer: await ctx.decodeAudioData(bytes.buffer), loop: true });
        const node = await tap(ctx, 'in');
        src.connect(node).connect(dest);
        src.start();
      }
      if (sendTap) {
        // Calibration: one bare hop through an AudioContext, the same hop the send tap below makes.
        const hop = new AudioContext({ sampleRate: 48000, latencyHint: 0 });
        const node = await tap(hop, 'hop');
        hop.createMediaStreamSource(new MediaStream([dest.stream.getAudioTracks()[0].clone()])).connect(node).connect(hop.destination);
      }
      return dest.stream;
    })();
    return (await stub).clone();
  };
  if (playout) {
    // The app's graph for voice positions ends in a StereoPannerNode: put a meter between it and the speakers.
    const create = AudioContext.prototype.createStereoPanner;
    AudioContext.prototype.createStereoPanner = function () {
      const panner = create.call(this);
      const connect = panner.connect.bind(panner);
      const ctx = this;
      window.__appCtx = ctx;
      let ready = null;
      panner.connect = (dest, ...rest) => {
        const out = connect(dest, ...rest);
        if (dest === ctx.destination && !ready) {
          ready = tap(ctx, 'play').then((node) => {
            panner.disconnect();
            connect(node);
            node.connect(ctx.destination);
          });
        }
        return out;
      };
      return panner;
    };
  }
  const Native = window.RTCPeerConnection;
  window.RTCPeerConnection = class extends Native {
    addTrack(track, ...streams) {
      // What the call is about to encode: the app's own output track, read back through one more context.
      if (sendTap && wav && !window.__sendTapped) {
        window.__sendTapped = true;
        (async () => {
          const ctx = new AudioContext({ sampleRate: 48000, latencyHint: 0 });
          const node = await tap(ctx, 'send');
          ctx.createMediaStreamSource(new MediaStream([track.clone()])).connect(node).connect(ctx.destination);
        })();
      }
      return super.addTrack(track, ...streams);
    }
    constructor(...args) {
      super(...args);
      (window.__pcs ??= []).push(this);
      this.addEventListener('track', async ({ track }) => {
        const ctx = new AudioContext({ sampleRate: 48000, latencyHint: 0 });
        const node = await tap(ctx, 'out');
        ctx.createMediaStreamSource(new MediaStream([track])).connect(node).connect(ctx.destination);
      });
    }
  };
}

async function join(browser, space, name, wav) {
  const ctx = await browser.newContext({ permissions: ['microphone'], viewport: { width: 1000, height: 700 } });
  await ctx.addInitScript(instrument, { meter: METER, wav, settings: SETTINGS, features: FEATURES, ls: LS, name, sendTap: !!process.env.SEND, playout: !!process.env.PLAYOUT });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log(`[${name}] ${e.message}`));
  if (process.env.DEBUG) {
    page.on('console', (m) => console.log(`[${name}] ${m.text()}`));
    page.on('worker', (w) => w.on('console', (m) => console.log(`[${name} worker] ${m.text()}`)));
  }
  await page.goto(`${BASE_URL}/r/${space}`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: /^join$/i }).first().click();
  return page;
}

async function run(wav) {
  const space = `lat-${randomBytes(3).toString('hex')}`;
  const args = ['--autoplay-policy=no-user-gesture-required'];
  const browsers = await Promise.all([0, 1].map(() => chromium.launch({ headless: true, args })));
  try {
    const listener = await join(browsers[0], space, 'Listener', '');
    const talker = await join(browsers[1], space, 'Talker', wav);
    await listener.waitForFunction(() => window.__callout?.peers()[0]?.connectionState === 'connected', null, { timeout: 30_000 });
    // Let the jitter buffer settle first: this is about steady state, not the first second.
    await listener.waitForTimeout(Number(process.env.SETTLE_MS || 4000));
    for (const p of [listener, talker]) await p.evaluate(() => { for (const m of Object.values(window.__meter)) { m.env.length = 0; m.clock.length = 0; } });
    const neteq = () => listener.evaluate(async () => {
      const pc = window.__pcs[0];
      const report = pc ? [...(await pc.getStats()).values()] : [];
      for (const s of report) if (s.type === 'inbound-rtp' && s.kind === 'audio') return s;
      return null;
    });
    const before = await neteq();
    await listener.waitForTimeout(SECONDS * 1000);
    const after = await neteq();
    const mic = await talker.evaluate(() => window.__meter.in);
    const sent = process.env.SEND ? await talker.evaluate(() => ({ send: window.__meter.send, hop: window.__meter.hop })) : null;
    const ear = await listener.evaluate(() => window.__meter.out);
    const peer = (await listener.evaluate(() => window.__callout.peers()))[0];
    const play = process.env.PLAYOUT ? await listener.evaluate(() => ({ meter: window.__meter.play, base: window.__appCtx ? window.__appCtx.baseLatency * 1000 : null, out: window.__appCtx ? window.__appCtx.outputLatency * 1000 : null })) : null;
    const playMs = play && play.meter.env.length ? envelopeDelay(mic, play.meter).delayMs : null;
    const ms = (key) => (before && after ? Math.round(((after[key] ?? 0) - (before[key] ?? 0)) / 48) : null);
    const sendMs = sent && envelopeDelay(mic, sent.send).delayMs;
    const hopMs = sent && envelopeDelay(mic, sent.hop).delayMs;
    return {
      ...envelopeDelay(mic, ear),
      ...(sent ? { sendMs, hopMs } : {}),
      ...(play ? { playMs, playPath: playMs === null ? null : playMs - envelopeDelay(mic, ear).delayMs, baseMs: play.base && Math.round(play.base * 10) / 10, outMs: play.out && Math.round(play.out * 10) / 10 } : {}),
      jitterBufferMs: peer.jitterBufferMs,
      appEstimate: peer.delayMs,
      jitterMs: after ? Math.round((after.jitter ?? 0) * 1000) : null,
      concealedMs: ms('concealedSamples'),
      acceleratedMs: ms('removedSamplesForAcceleration'),
      deceleratedMs: ms('insertedSamplesForDeceleration'),
    };
  } finally {
    await Promise.all(browsers.map((b) => b.close().catch(() => {})));
  }
}

const wav = speech();
const rows = [];
for (let i = 0; i < RUNS; i++) rows.push(await run(wav));
console.table(rows);
const delays = rows.map((r) => r.delayMs);
const delay = median(delays);
const worst = Math.max(...delays);
const label = process.env.LABEL || JSON.stringify(SETTINGS);
console.log(`${label}: mic to ear p50 ${delay} ms, worst ${worst} ms, best ${Math.min(...delays)} ms (N=${RUNS})`);
if (process.env.JSON) console.log(JSON.stringify({ label, p50: delay, worst, n: RUNS, rows }));
if (!rows.every((r) => r.match > 0.6)) {
  console.error('FAIL: the received audio does not line up with what was said.');
  process.exit(1);
}
process.exit(0);
