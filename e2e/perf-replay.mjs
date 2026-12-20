// What does Replay's listening tap cost? Same call, with and without it.
//
//   BASE_URL=http://127.0.0.1:8140 TALKERS=4 SECONDS=20 REPS=3 node perf-replay.mjs
//
// One listener (its own browser process) hears TALKERS people who all talk. The tap is switched off with
// localStorage['callout.replay.off'] = '1' in the "off" runs. Reported for the listener:
//   cpu     CPU time of the whole browser process tree (renderer, audio service, GPU, network) as a share of one core
//   playout the audio device's delay on the native playout path, from getStats media-playout (totalPlayoutDelay /
//           totalSamplesCount): the number that would grow if the tap sat inside playback
//   jitter  the jitter buffer's mean delay (jitterBufferDelay / jitterBufferEmittedCount)
//   concealed / accelerated / decelerated  NetEq's counters over the window, ms: climbing means the audio is being patched
import { chromium } from 'playwright';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';

const BASE_URL = (process.env.BASE_URL || 'http://127.0.0.1:8080').replace(/\/$/, '');
const TALKERS = Number(process.env.TALKERS || 4);
const SECONDS = Number(process.env.SECONDS || 20);
const REPS = Number(process.env.REPS || 3);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const INIT = ({ hz, name, off }) => {
  localStorage.setItem('callout.settings.v2', JSON.stringify({ nickname: name, cues: false, micAuto: false, suppression: 'off', echoCancellation: false }));
  // Voice positions off: two tabs on one machine count as one club and would be placed (the Web Audio path), but the
  // playout figure below is the native path's.
  localStorage.setItem('callout.features.v3', JSON.stringify({ positions: false }));
  localStorage.setItem('callout.intro.v1', '1');
  localStorage.setItem('callout.onboarded.v1', '1');
  if (off) localStorage.setItem('callout.replay.off', '1');
  window.__pcs = [];
  const Native = window.RTCPeerConnection;
  window.RTCPeerConnection = class extends Native {
    constructor(...a) { super(...a); window.__pcs.push(this); }
  };
  navigator.mediaDevices.getUserMedia = async () => {
    const ac = new AudioContext({ sampleRate: 48000 });
    const osc = ac.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.value = hz;
    const gain = ac.createGain();
    gain.gain.value = 0.15;
    const dest = ac.createMediaStreamDestination();
    osc.connect(gain).connect(dest);
    osc.start();
    return dest.stream;
  };
};

/** CPU seconds used so far by `pid` and all its descendants. */
function cpuSeconds(pid) {
  const rows = execFileSync('ps', ['-A', '-o', 'pid=,ppid=,cputime='], { encoding: 'utf8' }).trim().split('\n').map((l) => l.trim().split(/\s+/));
  const kids = new Map();
  for (const [p, pp, t] of rows) (kids.get(pp) ?? kids.set(pp, []).get(pp)).push([p, t]);
  const parse = (t) => t.split(':').reduce((a, v) => a * 60 + parseFloat(v), 0);
  let total = 0;
  const seen = new Set();
  const walk = (p, t) => {
    if (seen.has(p)) return;
    seen.add(p);
    total += parse(t);
    for (const [c, ct] of kids.get(p) ?? []) walk(c, ct);
  };
  const me = rows.find((r) => r[0] === String(pid));
  if (me) walk(me[0], me[2]);
  return total;
}

async function run(off, room) {
  const args = ['--autoplay-policy=no-user-gesture-required', '--disable-features=WebRtcHideLocalIpsWithMdns'];
  const marker = `--callout-perf=${randomBytes(4).toString('hex')}`;
  const browsers = await Promise.all(Array.from({ length: TALKERS + 1 }, (_, i) => chromium.launch({ headless: true, args: i === 0 ? [...args, marker] : args })));
  const open = async (browser, name, hz, isOff) => {
    const ctx = await browser.newContext({ permissions: ['microphone'], viewport: { width: 1000, height: 700 } });
    await ctx.addInitScript(INIT, { hz, name, off: isOff });
    const page = await ctx.newPage();
    await page.goto(`${BASE_URL}/r/${room}`, { waitUntil: 'domcontentloaded' });
    await page.getByPlaceholder(/name/i).first().fill(name);
    await page.getByRole('button', { name: /^join$/i }).first().click();
    return page;
  };
  try {
    const listener = await open(browsers[0], 'Listener', 140, off);
    const talkers = [];
    for (let i = 0; i < TALKERS; i++) talkers.push(await open(browsers[i + 1], `Talker${i + 1}`, 110 + 37 * i, false));
    await listener.waitForFunction((n) => window.__callout?.peers().length === n && window.__callout.peers().every((p) => p.connectionState === 'connected'), TALKERS, { timeout: 60_000 });
    await sleep(5000);
    const stats = () => listener.evaluate(async () => {
      let jb = 0, jbn = 0, conc = 0, acc = 0, dec = 0, delay = 0, samples = 0;
      for (const pc of window.__pcs) {
        for (const s of (await pc.getStats()).values()) {
          if (s.type === 'inbound-rtp' && s.kind === 'audio') {
            jb += s.jitterBufferDelay ?? 0; jbn += s.jitterBufferEmittedCount ?? 0;
            conc += s.concealedSamples ?? 0; acc += s.removedSamplesForAcceleration ?? 0; dec += s.insertedSamplesForDeceleration ?? 0;
          }
          if (s.type === 'media-playout') { delay += s.totalPlayoutDelay ?? 0; samples += s.totalSamplesCount ?? 0; }
        }
      }
      return { jb, jbn, conc, acc, dec, delay, samples, tap: window.__callout.replay.state().active };
    });
    // Playwright does not hand out the process: find the listener's browser by the marker on its command line.
    const pid = execFileSync('ps', ['-A', '-o', 'pid=,command='], { encoding: 'utf8' }).split('\n').find((l) => l.includes(marker) && !l.includes('--type='))?.trim().split(/\s+/)[0];
    if (!pid) throw new Error('listener process not found');
    const s0 = await stats();
    const c0 = cpuSeconds(pid);
    const t0 = Date.now();
    await sleep(SECONDS * 1000);
    const c1 = cpuSeconds(pid);
    const s1 = await stats();
    const wall = (Date.now() - t0) / 1000;
    return {
      tap: s1.tap,
      cpuPct: Math.round(((c1 - c0) / wall) * 1000) / 10,
      playoutMs: s1.samples > s0.samples ? Math.round(((s1.delay - s0.delay) / (s1.samples - s0.samples)) * 10000) / 10 : null,
      jitterMs: Math.round(((s1.jb - s0.jb) / Math.max(1, s1.jbn - s0.jbn)) * 10000) / 10,
      concealedMs: Math.round((s1.conc - s0.conc) / 48),
      acceleratedMs: Math.round((s1.acc - s0.acc) / 48),
      deceleratedMs: Math.round((s1.dec - s0.dec) / 48),
    };
  } finally {
    await Promise.all(browsers.map((b) => b.close().catch(() => {})));
  }
}

const rows = [];
for (let i = 0; i < REPS; i++) {
  for (const off of [true, false]) {
    const row = await run(off, `perf-${randomBytes(3).toString('hex')}`);
    rows.push({ run: i + 1, mode: off ? 'tap off' : 'tap on', ...row });
    console.log(JSON.stringify(rows.at(-1)));
  }
}
console.table(rows);
const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
for (const mode of ['tap off', 'tap on']) {
  const r = rows.filter((x) => x.mode === mode);
  console.log(`${mode}: cpu ${mean(r.map((x) => x.cpuPct)).toFixed(1)} % of a core, playout ${mean(r.map((x) => x.playoutMs ?? 0)).toFixed(1)} ms, jitter buffer ${mean(r.map((x) => x.jitterMs)).toFixed(1)} ms`);
}
