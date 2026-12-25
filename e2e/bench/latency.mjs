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
//   FEATURES='{"positions":true}'  voice features. Voice positions are OFF by default (the native <audio> path). On, two
//              browsers on one machine count as one club, so the talker plays through the placed WebAudio path.
//   RUNS=3  SECONDS=12  SPEECH=/path/to/speech.wav (default: macOS `say`, else a synthetic voice)
//   SETTLE_MS=4000  how long to wait after connecting before measuring
//   LABEL=name  JSON=1  print one JSON line at the end
//   SEND=1  also measure the send path alone (what the talker's call chain adds before the packet leaves)
//   PLAYOUT=1  also tap the app's own audio graph just before its output (only exists when voices play through
//              WebAudio: boost or voice positions) and report playMs. playMs minus delayMs is what that graph adds
//              on top of the received track; positions off plays natively and has no such tap. Also reports the
//              app context's baseLatency/outputLatency in ms. The tap goes after the voice's last node (the
//              head's ChannelMerger, or a StereoPannerNode in older builds).
//   LS='{"key":"value"}'  extra raw localStorage entries (experiments)
//   DEBUG=1  forward the pages' and workers' console output
//   JITTER=25  send the call through a UDP relay (../lib/relay.mjs) that holds every packet for a random 0..25 ms.
//              Packets keep their order; REORDER=1 lets them overtake each other. JITTER=0 is the same relay with
//              no added delay: it still reports how evenly the talker's packets left (gaps, burst share).
//   QUIET_MS=3000  the talker says nothing until this long after the call connects, the way a real call starts
//                  (default: the speech already loops when the call starts). With QUIET_MS above SETTLE_MS the
//                  measured window also holds the first words, where a short buffer would show as concealment.
//   NETEQ=1  also time when each audio frame leaves the listener's jitter buffer for playout (the moment the native
//            <audio> path and the WebAudio path part ways): getSynchronizationSources() is polled every 2 ms and its
//            per-frame level, stamped with the playout time, is lined up with the mic like the other taps (neteqMs).
//            Then native ~ neteqMs + Chrome's own output delay (media-playout), placed = playMs + baseMs + outMs, and
//            playMs - neteqMs is what reading the voice into WebAudio costs (graphMs).
//   LANE=1  the fast lane (lib/call/lane.ts): waits until it is heard, then lines up its output with the mic. heardMs is the
//            whole way to the sound card, counted the same for both paths: LANE=1 gives laneMs + the app context's base and
//            output latency; LANE=0 switches the lane off and gives neteqMs + Chrome's own output delay (needs NETEQ=1).
//            LANE=1 with JITTER runs the lane through the relay too, which then must hand the voice back or cope.
//   LISTENER=webkit  the listener runs in WebKit (the iPhone Safari engine) instead of Chromium; the talker stays
//            Chromium. Checks that a voice plays through WebKit's WebAudio graph (PLAYOUT=1 shows it). Chrome-only
//            figures (media-playout, NETEQ timing) may be missing there.
//   TRACE=1  print the listener's jitter buffer once a second: the delay it holds (jb, tick-rounded by the
//          browser, and wait, the same on the wall clock), the delay it aims for (target), Chrome's own output
//          delay (out) and that second's counters. With JITTER it also prints the relay's report.
//
// Reports p50 and worst over the runs, plus NetEq's own counters for the measured window: concealed,
// accelerated (removed) and decelerated (inserted) samples, in ms of audio. Climbing counters mean the
// jitter buffer is fighting the network and the audio is being stretched or patched.
import { chromium, webkit } from 'playwright';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { envelopeDelay, median } from '../lib/envelope.mjs';
import { createRelay } from '../lib/relay.mjs';

const BASE_URL = (process.env.BASE_URL || 'http://127.0.0.1:8080').replace(/\/$/, '');
const RUNS = Number(process.env.RUNS || 3);
const SECONDS = Number(process.env.SECONDS || 12);
const SETTINGS = JSON.parse(process.env.SETTINGS || '{}');
const FEATURES = JSON.parse(process.env.FEATURES || '{}');
const LS = JSON.parse(process.env.LS || '{}');
const JITTER = process.env.JITTER === undefined || process.env.JITTER === '' ? null : Number(process.env.JITTER);
const REORDER = !!process.env.REORDER;
const TRACE = !!process.env.TRACE;
const LANE = process.env.LANE;
if (LANE !== undefined && SETTINGS.fastLane === undefined) SETTINGS.fastLane = LANE === '1';
const QUIET_MS = process.env.QUIET_MS ? Number(process.env.QUIET_MS) : -1;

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

/**
 * Logs {wall clock ms, sample index} and one RMS value per 48 samples (1 ms). A stereo input (a placed voice) is
 * measured on its louder channel, the near ear, which voice positions never delay; every channel passes through.
 */
const METER = `registerProcessor('meter', class extends AudioWorkletProcessor {
  constructor() { super(); this.n = 0; this.sum = 0; this.k = 0; this.env = []; this.clock = []; }
  process([input], [output]) {
    const power = (c) => { let s = 0; for (let i = 0; i < 128; i++) s += c[i] * c[i]; return s; };
    let x = input[0];
    for (const c of input) if (power(c) > power(x)) x = c;
    for (let ch = 1; ch < Math.min(input.length, output.length); ch++) output[ch].set(input[ch]);
    this.clock.push([Date.now(), this.n]);
    for (let i = 0; i < 128; i++) {
      const v = x ? x[i] : 0;
      if (output[0]) output[0][i] = input[0] ? input[0][i] : 0;
      this.sum += v * v;
      if (++this.k === 48) { this.env.push(Math.sqrt(this.sum / 48)); this.sum = 0; this.k = 0; }
    }
    this.n += 128;
    if (this.env.length >= 250) { this.port.postMessage({ env: this.env, clock: this.clock }); this.env = []; this.clock = []; }
    return true;
  }
})`;

function instrument({ meter, wav, settings, features, ls, name, sendTap, playout, relay, quietMs, neteq, lane }) {
  localStorage.setItem('callout.settings.v2', JSON.stringify({ nickname: name, cues: false, micAuto: false, ...settings }));
  if (Object.keys(features).length) localStorage.setItem('callout.features.v4', JSON.stringify(features));
  for (const [k, v] of Object.entries(ls)) localStorage.setItem(k, v);
  localStorage.setItem('callout.intro.v1', '1');
  localStorage.setItem('callout.onboarded.v1', '1');
  const log = (window.__meter = { in: { env: [], clock: [] }, out: { env: [], clock: [] }, send: { env: [], clock: [] }, hop: { env: [], clock: [] }, play: { env: [], clock: [] }, lane: { env: [], clock: [] } });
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
        if (quietMs >= 0) window.__speak = () => src.start();
        else src.start();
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
    // The app's graph for a placed voice ends in a ChannelMergerNode (the head; a StereoPannerNode in older builds):
    // put a meter between it and the speakers.
    const hook = (method) => {
      const create = AudioContext.prototype[method];
      AudioContext.prototype[method] = function (...args) {
        const node = create.apply(this, args);
        const connect = node.connect.bind(node);
        const ctx = this;
        let ready = null;
        node.connect = (dest, ...rest) => {
          const out = connect(dest, ...rest);
          if (dest === ctx.destination && !ready) {
            window.__appCtx = ctx;
            ready = tap(ctx, 'play').then((meter) => {
              node.disconnect();
              connect(meter);
              meter.connect(ctx.destination);
            });
          }
          return out;
        };
        return node;
      };
    };
    hook('createChannelMerger');
    hook('createStereoPanner');
  }
  if (neteq) {
    // [playout time (wall ms), level] of every frame the jitter buffer hands to playout.
    window.__ssrc = [];
    setInterval(() => {
      for (const pc of window.__pcs || []) {
        for (const r of pc.getReceivers()) {
          if (r.track.kind !== 'audio' || typeof r.getSynchronizationSources !== 'function') continue;
          const s = r.getSynchronizationSources()[0];
          if (!s) continue;
          const wall = s.timestamp > 1e12 ? s.timestamp : performance.timeOrigin + s.timestamp;
          const last = window.__ssrc[window.__ssrc.length - 1];
          if (!last || last[0] !== wall) window.__ssrc.push([wall, s.audioLevel ?? 0]);
        }
      }
    }, 2);
  }
  if (lane) {
    // A meter beside the lane's receiving worklet, in the same render block: it adds nothing to the path.
    const NativeNode = window.AudioWorkletNode;
    window.AudioWorkletNode = class extends NativeNode {
      constructor(ctx, kind, options) {
        super(ctx, kind, options);
        if (kind !== 'callout-lane-recv') return;
        window.__appCtx = ctx;
        const silent = new GainNode(ctx, { gain: 0 });
        void tap(ctx, 'lane').then((meter) => this.connect(meter).connect(silent).connect(ctx.destination));
      }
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
    // JITTER: the other side's candidates are swapped for the relay's (or dropped), so no direct path exists.
    async addIceCandidate(c, ...rest) {
      if (!relay || !c || !c.candidate) return super.addIceCandidate(c, ...rest);
      const init = typeof c.toJSON === 'function' ? c.toJSON() : c;
      const line = await window.__relayCandidate(init.candidate);
      if (line) return super.addIceCandidate({ ...init, candidate: line });
    }
    async setRemoteDescription(d) {
      if (relay && d && d.sdp) d = { type: d.type, sdp: d.sdp.replace(/^a=candidate:.*\r?\n/gm, '') };
      return super.setRemoteDescription(d);
    }
    constructor(...args) {
      super(...args);
      (window.__pcs ??= []).push(this);
      this.addEventListener('connectionstatechange', () => {
        if (this.connectionState !== 'connected' || !window.__speak) return;
        const speak = window.__speak;
        window.__speak = null;
        setTimeout(speak, quietMs);
      });
      this.addEventListener('track', async ({ track }) => {
        const ctx = new AudioContext({ sampleRate: 48000, latencyHint: 0 });
        const node = await tap(ctx, 'out');
        ctx.createMediaStreamSource(new MediaStream([track])).connect(node).connect(ctx.destination);
      });
    }
  };
}

async function join(browser, space, name, wav, relay = null, side = '') {
  // The mic is a stub (instrument), so WebKit, which has no microphone permission in Playwright, needs none.
  const isWebkit = browser.browserType().name() === 'webkit';
  const ctx = await browser.newContext({ ...(isWebkit ? {} : { permissions: ['microphone'] }), viewport: { width: 1000, height: 700 } });
  if (relay) await ctx.exposeBinding('__relayCandidate', (_source, line) => relay.candidate(side, line));
  await ctx.addInitScript(instrument, { meter: METER, wav, settings: SETTINGS, features: FEATURES, ls: LS, name, sendTap: !!process.env.SEND, playout: !!process.env.PLAYOUT, relay: !!relay, quietMs: QUIET_MS, neteq: !!process.env.NETEQ, lane: LANE === '1' });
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

/** The jitter buffer's per-frame levels as a 1 ms envelope on the wall clock, the shape envelopeDelay() reads. */
function frameEnvelope(frames) {
  if (frames.length < 2) return { env: [], clock: [[0, 0]] };
  const t0 = frames[0][0];
  const env = [];
  let i = 0;
  for (let ms = 0; t0 + ms <= frames[frames.length - 1][0]; ms++) {
    while (i + 1 < frames.length && frames[i + 1][0] <= t0 + ms) i++;
    env.push(frames[i][1]);
  }
  return { env, clock: frames.map(([wall]) => [wall, Math.round((wall - t0) * 48)]) };
}

/** One second of the listener's jitter buffer, from two inbound-rtp samples. */
function traceStep(a, b) {
  const d = (k) => (b[k] ?? 0) - (a[k] ?? 0);
  const n = d('jitterBufferEmittedCount');
  const per = (k) => (n > 0 ? Math.round((d(k) / n) * 10000) / 10 : null);
  return {
    jb: per('jitterBufferDelay'),
    wait: per('totalProcessingDelay'),
    target: per('jitterBufferTargetDelay'),
    conc: Math.round(d('concealedSamples') / 48),
    acc: Math.round(d('removedSamplesForAcceleration') / 48),
    dec: Math.round(d('insertedSamplesForDeceleration') / 48),
    out: b.playoutCount > a.playoutCount ? Math.round(((b.playoutDelay - a.playoutDelay) / (b.playoutCount - a.playoutCount)) * 10000) / 10 : null,
  };
}

async function run(wav) {
  const space = `lat-${randomBytes(3).toString('hex')}`;
  const args = ['--autoplay-policy=no-user-gesture-required'];
  const browsers = await Promise.all([0, 1].map((i) => (i === 0 && process.env.LISTENER === 'webkit' ? webkit.launch({ headless: true }) : chromium.launch({ headless: true, args }))));
  const relay = JITTER === null ? null : await createRelay({ jitterMs: JITTER, reorder: REORDER });
  try {
    const listener = await join(browsers[0], space, 'Listener', '', relay, 'a');
    const talker = await join(browsers[1], space, 'Talker', wav, relay, 'b');
    await listener.waitForFunction(() => window.__callout?.peers()[0]?.connectionState === 'connected', null, { timeout: 30_000 });
    if (LANE === '1' && JITTER === null) await listener.waitForFunction(() => window.__callout.peers()[0]?.playout === 'lane', null, { timeout: 30_000 });
    // Let the jitter buffer settle first: this is about steady state, not the first second.
    await listener.waitForTimeout(Number(process.env.SETTLE_MS || 4000));
    for (const p of [listener, talker]) await p.evaluate(() => { for (const m of Object.values(window.__meter)) { m.env.length = 0; m.clock.length = 0; } if (window.__ssrc) window.__ssrc.length = 0; });
    relay?.reset();
    const neteq = () => listener.evaluate(async () => {
      const pc = window.__pcs[0];
      const report = pc ? [...(await pc.getStats()).values()] : [];
      const inbound = report.find((s) => s.type === 'inbound-rtp' && s.kind === 'audio');
      if (!inbound) return null;
      // Chrome's media-playout: how long audio takes from the call to the sound card (its own estimate).
      const out = report.find((s) => s.type === 'media-playout');
      return { ...inbound, playoutDelay: out?.totalPlayoutDelay ?? 0, playoutCount: out?.totalSamplesCount ?? 0 };
    });
    const before = await neteq();
    const trace = [];
    let last = before;
    for (let s = 0; s < SECONDS; s++) {
      await listener.waitForTimeout(1000);
      const now = await neteq();
      if (last && now) trace.push(traceStep(last, now));
      last = now;
    }
    const after = last;
    const route = relay?.report();
    if (relay && !route.b) throw new Error('JITTER: no voice packets went through the relay');
    if (TRACE) {
      const col = (k) => trace.map((t) => (t[k] === null ? '-' : t[k])).join(' ');
      console.log(`trace  jb ${col('jb')}\n       wait ${col('wait')}\n       target ${col('target')}\n       out ${col('out')}\n       conc ${col('conc')} | acc ${col('acc')} | dec ${col('dec')}`);
      if (route) console.log('relay', JSON.stringify(route.b));
    }
    const mic = await talker.evaluate(() => window.__meter.in);
    const sent = process.env.SEND ? await talker.evaluate(() => ({ send: window.__meter.send, hop: window.__meter.hop })) : null;
    const ear = await listener.evaluate(() => window.__meter.out);
    const peer = (await listener.evaluate(() => window.__callout.peers()))[0];
    const play = process.env.PLAYOUT ? await listener.evaluate(() => ({ meter: window.__meter.play, base: window.__appCtx ? window.__appCtx.baseLatency * 1000 : null, out: window.__appCtx ? window.__appCtx.outputLatency * 1000 : null })) : null;
    const playFit = play && play.meter.env.length ? envelopeDelay(mic, play.meter) : null;
    const playMs = playFit ? playFit.delayMs : null;
    const frames = process.env.NETEQ ? await listener.evaluate(() => window.__ssrc) : null;
    const neteqMs = frames && frames.length > 100 ? envelopeDelay(mic, frameEnvelope(frames)).delayMs : null;
    const lane = LANE === '1' ? await listener.evaluate(() => ({ meter: window.__meter.lane, card: (window.__appCtx.baseLatency + window.__appCtx.outputLatency) * 1000 })) : null;
    const laneMs = lane && lane.meter.env.length ? envelopeDelay(mic, lane.meter).delayMs : null;
    const nativeOut = before && after ? traceStep(before, after).out : null;
    const heardMs = peer.playout === 'lane' ? Math.round(laneMs + lane.card) : neteqMs !== null && nativeOut !== null ? Math.round(neteqMs + nativeOut) : null;
    const ms = (key) => (before && after ? Math.round(((after[key] ?? 0) - (before[key] ?? 0)) / 48) : null);
    const sendMs = sent && envelopeDelay(mic, sent.send).delayMs;
    const hopMs = sent && envelopeDelay(mic, sent.hop).delayMs;
    return {
      ...envelopeDelay(mic, ear),
      ...(sent ? { sendMs, hopMs } : {}),
      ...(play ? { playMs, playMatch: playFit ? playFit.match : null, playout: peer.playout, playPath: playMs === null ? null : playMs - envelopeDelay(mic, ear).delayMs, baseMs: play.base && Math.round(play.base * 10) / 10, outMs: play.out && Math.round(play.out * 10) / 10 } : {}),
      ...(frames ? { neteqMs, graphMs: playMs === null || neteqMs === null ? null : playMs - neteqMs, nativeOutMs: before && after ? traceStep(before, after).out : null } : {}),
      ...(LANE === undefined ? {} : { path: peer.playout, laneMs, heardMs }),
      jitterBufferMs: peer.jitterBufferMs,
      // The same buffer over the whole measured window: tick-rounded (jb) and on the wall clock (wait).
      ...(before && after ? { jbMs: traceStep(before, after).jb, waitMs: traceStep(before, after).wait, targetMs: traceStep(before, after).target } : {}),
      appEstimate: peer.delayMs,
      jitterMs: after ? Math.round((after.jitter ?? 0) * 1000) : null,
      concealedMs: ms('concealedSamples'),
      acceleratedMs: ms('removedSamplesForAcceleration'),
      deceleratedMs: ms('insertedSamplesForDeceleration'),
      ...(route ? { burstPct: route.b.burstPct, sendLateP95: route.b.sendLateP95 } : {}),
    };
  } finally {
    relay?.close();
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
const total = (k) => rows.reduce((sum, r) => sum + (r[k] ?? 0), 0);
console.log(`NetEq over all runs (${RUNS * SECONDS} s): concealed ${total('concealedMs')} ms, accelerated ${total('acceleratedMs')} ms, decelerated ${total('deceleratedMs')} ms; buffer p50 ${median(rows.map((r) => r.jbMs))} ms${JITTER === null ? '' : ` (relay 0..${JITTER} ms${REORDER ? ', reordering' : ''})`}`);
if (LANE !== undefined) console.log(`mic to sound card p50 ${median(rows.map((r) => r.heardMs))} ms, paths ${rows.map((r) => r.path).join(' ')}`);
if (process.env.JSON) console.log(JSON.stringify({ label, p50: delay, worst, n: RUNS, rows }));
if (!rows.every((r) => r.match > 0.6)) {
  console.error('FAIL: the received audio does not line up with what was said.');
  process.exit(1);
}
process.exit(0);
