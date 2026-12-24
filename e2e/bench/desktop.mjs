// Desktop engine <-> web app interop and delay.
//
//   BASE_URL=http://127.0.0.1:8400 PROBE=../../desktop/target-core/release/callout-probe node desktop.mjs
//
// Needs a running Callout server (BASE_URL) and `cargo build --release -p callout-core --bin callout-probe`.
// The web side is headless Chromium with the same getUserMedia stub as latency.mjs; the desktop side is
// callout-probe (the real engine without a sound card). What it checks:
//   1. web joins first, desktop second (desktop offers): connected, audio both ways
//   2. channel moves, each side moving in turn (both directions of offering after a move)
//   3. desktop joins first, web second (Chrome offers)
//   4. chat, in both directions, between the desktop and a raw protocol client (the web build under test has no chat)
//   5. desktop <-> desktop
//   6. mic-to-ear delay with envelopeDelay: desktop->desktop, web->desktop, desktop->web (RUNS each)
// Env: RUNS=5 SECONDS=12 SETTLE_MS=4000 ONLY=interop|latency
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { envelopeDelay, median } from '../lib/envelope.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BASE_URL = (process.env.BASE_URL || 'http://127.0.0.1:8400').replace(/\/$/, '');
const PROBE = process.env.PROBE || path.join(HERE, '../../desktop/target-core/release/callout-probe');
const RUNS = Number(process.env.RUNS || 5);
const SECONDS = Number(process.env.SECONDS || 12);
const SETTLE_MS = Number(process.env.SETTLE_MS || 4000);
const ONLY = process.env.ONLY || '';
const TIMEOUT = 30_000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmp = mkdtempSync(path.join(tmpdir(), 'callout-desktop-e2e-'));
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  (' + detail + ')' : ''}`);
  return ok;
}

async function waitFor(label, read, ok, timeout = TIMEOUT) {
  const deadline = Date.now() + timeout;
  let last;
  while (Date.now() < deadline) {
    last = await read();
    if (ok(last)) return last;
    await sleep(250);
  }
  throw new Error(`timed out waiting for ${label}; last value: ${JSON.stringify(last)?.slice(0, 300)}`);
}

// ---- speech -------------------------------------------------------------------------------------------

function speechFile() {
  if (process.env.SPEECH) return process.env.SPEECH;
  const file = path.join(tmp, 'speech.wav');
  if (process.platform !== 'darwin') throw new Error('set SPEECH=/path/to/48k-speech.wav (macOS makes one with `say`)');
  execFileSync('say', ['-r', '190', '-o', file, '--data-format=LEI16@48000',
    'Two long, one B. Flash out. He is low, push him now. Smoke mid, I am rotating. Drop me a rifle please. Nice shot. Last one, short.']);
  return file;
}

// ---- the desktop side ------------------------------------------------------------------------------------

class Probe {
  constructor({ space, name, wav = null, meter = false, mode = 'voice' }) {
    this.name = name;
    this.meterFile = meter ? path.join(tmp, `${name}-${randomBytes(3).toString('hex')}.json`) : null;
    const args = ['--server', BASE_URL, '--space', space, '--name', name, '--seconds', '-1', '--mode', mode];
    if (wav) args.push('--wav', wav);
    if (this.meterFile) args.push('--meter', this.meterFile);
    this.proc = spawn(PROBE, args, { stdio: ['pipe', 'pipe', 'pipe'] });
    this.lines = [];
    this.chat = [];
    this.final = null;
    this.exited = new Promise((r) => this.proc.once('exit', r));
    let buf = '';
    this.proc.stdout.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        try {
          const j = JSON.parse(line);
          if (j.ev === 'chat') this.chat.push(j);
          else if (j.final) this.final = j;
          else this.lines.push(j);
        } catch { /* not ours */ }
      }
    });
    this.proc.stderr.on('data', (d) => process.env.DEBUG && process.stderr.write(`[${name}] ${d}`));
  }
  send(line) { this.proc.stdin.write(line + '\n'); }
  async state() {
    const before = this.lines.length;
    this.send('state');
    for (let i = 0; i < 40; i++) {
      if (this.lines.length > before) return this.lines[this.lines.length - 1];
      await sleep(50);
    }
    return null;
  }
  peers() { return this.state().then((s) => s?.peers ?? []); }
  async dump() {
    this.send('dump');
    await sleep(300);
    return JSON.parse(readFileSync(this.meterFile));
  }
  async quit() {
    this.send('quit');
    await Promise.race([this.exited, sleep(5000)]);
    this.proc.kill();
  }
}

/** Loudest 1 ms RMS in a meter trace, over the last `ms` milliseconds. */
const peak = (trace, ms = 4000) => trace.env.slice(-ms).reduce((a, b) => Math.max(a, b), 0);

// ---- the web side (same page instrumentation as latency.mjs) ------------------------------------------------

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

function instrument({ meter, wav, name }) {
  localStorage.setItem('callout.settings.v2', JSON.stringify({ nickname: name, cues: false, micAuto: false }));
  localStorage.setItem('callout.intro.v1', '1');
  localStorage.setItem('callout.onboarded.v1', '1');
  const log = (window.__meter = { in: { env: [], clock: [] }, out: { env: [], clock: [] } });
  const url = URL.createObjectURL(new Blob([meter], { type: 'text/javascript' }));
  const tap = async (ctx, side) => {
    await ctx.audioWorklet.addModule(url);
    const node = new AudioWorkletNode(ctx, 'meter');
    node.port.onmessage = ({ data }) => { log[side].env.push(...data.env); log[side].clock.push(...data.clock); };
    return node;
  };
  let stub = null;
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
      return dest.stream;
    })();
    return (await stub).clone();
  };
  const Native = window.RTCPeerConnection;
  window.RTCPeerConnection = class extends Native {
    constructor(...args) {
      super(...args);
      this.addEventListener('track', async ({ track }) => {
        const ctx = new AudioContext({ sampleRate: 48000, latencyHint: 0 });
        const node = await tap(ctx, 'out');
        ctx.createMediaStreamSource(new MediaStream([track])).connect(node).connect(ctx.destination);
      });
    }
  };
}

async function webJoin(browser, space, name, wavB64) {
  const ctx = await browser.newContext({ permissions: ['microphone'], viewport: { width: 1000, height: 700 } });
  await ctx.addInitScript(instrument, { meter: METER, wav: wavB64, name });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log(`[${name}] ${e.message}`));
  await page.goto(`${BASE_URL}/r/${space}`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: /^join$/i }).first().click();
  await waitFor(`${name} welcomed`, () => page.evaluate(() => window.__callout?.channels().length ?? 0).catch(() => 0), (n) => n > 0);
  return page;
}

const webPeers = (page) => page.evaluate(() => window.__callout.peers()).catch(() => []);
const webMeterReset = (page) =>
  page.evaluate(() => { for (const s of ['in', 'out']) Object.assign(window.__meter[s], { env: [], clock: [] }); });
const webMeter = (page) => page.evaluate(() => window.__meter);

const space = (p) => `${p}-${randomBytes(3).toString('hex')}`;
const launch = () => chromium.launch({ headless: true, args: ['--autoplay-policy=no-user-gesture-required', '--disable-features=WebRtcHideLocalIpsWithMdns'] });

/** Both sides see each other connected, and both hear the other's speech. */
async function bothWays(label, page, probe) {
  try {
    await waitFor(`${label}: connected`, async () => [await webPeers(page), await probe.peers()],
      ([w, d]) => w.length === 1 && w[0].connectionState === 'connected' && d.length === 1 && d[0].connected);
  } catch (e) {
    return check(`${label}: connected`, false, e.message);
  }
  await webMeterReset(page);
  probe.send('reset');
  await sleep(4000);
  const webHeard = peak((await webMeter(page)).out);
  const deskHeard = peak(await probe.dump().then((m) => m.out));
  const stats = (await webPeers(page))[0];
  const dstate = (await probe.peers())[0];
  check(`${label}: connected`, true, `web sees ${stats.type}, desktop sees ${dstate.route} ${dstate.delay_ms} ms`);
  check(`${label}: web hears desktop`, webHeard > 0.01, `peak ${webHeard.toFixed(3)}, ${stats.packetsReceived} packets`);
  check(`${label}: desktop hears web`, deskHeard > 0.01, `peak ${deskHeard.toFixed(3)}`);
  return true;
}

// ---- tests ----------------------------------------------------------------------------------------------------

async function interop(wav, wavB64) {
  const browser = await launch();
  try {
    // 1. web first, desktop second: the desktop offers.
    let sp = space('dw');
    const web = await webJoin(browser, sp, 'WebA', wavB64);
    const desk = new Probe({ space: sp, name: 'DeskA', wav, meter: true });
    await bothWays('web first, desktop offers', web, desk);

    // 2. moves. Each side moves in turn, so both directions of offering are exercised.
    const moveWeb = async (to) => { await web.evaluate((id) => window.__callout.moveTo(id), to); await waitFor(`web in ${to}`, () => web.evaluate(() => window.__callout.channel()), (c) => c === to); };
    const moveDesk = async (to) => { desk.send(`move ${to}`); await waitFor(`desktop in ${to}`, () => desk.state(), (s) => s?.channel === to); };
    await moveWeb('team-1');
    await moveDesk('team-1'); // the desktop is the newcomer: it offers
    await bothWays('after the desktop moved in', web, desk);
    await moveDesk('lobby');
    await moveWeb('lobby'); // the web is the newcomer: Chrome offers
    await bothWays('after the web moved in', web, desk);
    await desk.quit();
    await web.context().close();

    // 3. desktop first, web second: Chrome offers.
    sp = space('wd');
    const desk2 = new Probe({ space: sp, name: 'DeskB', wav, meter: true });
    await waitFor('desktop in room', () => desk2.state(), (s) => s?.phase === 'Room');
    const web2 = await webJoin(browser, sp, 'WebB', wavB64);
    await bothWays('desktop first, Chrome offers', web2, desk2);
    await desk2.quit();
    await web2.context().close();
  } finally {
    await browser.close();
  }
}

/** A raw protocol client, standing in for the web app's chat (the build under test has no chat UI). */
async function chat() {
  const sp = space('chat');
  const desk = new Probe({ space: sp, name: 'DeskC' });
  await waitFor('desktop in room', () => desk.state(), (s) => s?.phase === 'Room');
  const ws = new WebSocket(BASE_URL.replace(/^http/, 'ws') + '/ws', { headers: { Origin: BASE_URL } });
  const inbox = [];
  ws.onmessage = (e) => inbox.push(JSON.parse(e.data));
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('ws failed')); });
  ws.send(JSON.stringify({ t: 'join', space: sp, name: 'RawWeb', password: '', muted: false, deafened: false, channel: 'lobby' }));
  await waitFor('raw welcome', async () => inbox.find((m) => m.t === 'welcome'), Boolean);
  ws.send(JSON.stringify({ t: 'chat', text: 'hello from the web side' }));
  await waitFor('desktop got chat', async () => desk.chat.length, (n) => n > 0).catch(() => {});
  check('chat: web to desktop', desk.chat.some((c) => c.text === 'hello from the web side' && c.from === 'RawWeb'), JSON.stringify(desk.chat[0] ?? null));
  desk.send('chat hello from the desktop');
  await waitFor('raw got chat', async () => inbox.find((m) => m.t === 'chat' && m.text === 'hello from the desktop'), Boolean).catch(() => {});
  const got = inbox.find((m) => m.t === 'chat' && m.text === 'hello from the desktop');
  check('chat: desktop to web', !!got && got.name === 'DeskC', JSON.stringify(got ?? null));
  desk.send('sound ding');
  await waitFor('raw got sound', async () => inbox.find((m) => m.t === 'sound' && m.sound === 'ding'), Boolean).catch(() => {});
  check('soundboard: desktop sends a clip', !!inbox.find((m) => m.t === 'sound' && m.sound === 'ding'));
  ws.close();
  await desk.quit();
}

async function desktopToDesktop(wav) {
  const sp = space('dd');
  const a = new Probe({ space: sp, name: 'DeskD1', wav, meter: true });
  await waitFor('first in room', () => a.state(), (s) => s?.phase === 'Room');
  const b = new Probe({ space: sp, name: 'DeskD2', wav, meter: true });
  try {
    await waitFor('desktops connected', async () => [await a.peers(), await b.peers()],
      ([x, y]) => x.length === 1 && x[0].connected && y.length === 1 && y[0].connected);
  } catch (e) {
    return check('desktop <-> desktop: connected', false, e.message);
  }
  a.send('reset'); b.send('reset');
  await sleep(4000);
  const [ma, mb] = [await a.dump(), await b.dump()];
  check('desktop <-> desktop: connected', true);
  check('desktop <-> desktop: audio both ways', peak(ma.out) > 0.01 && peak(mb.out) > 0.01, `peaks ${peak(ma.out).toFixed(3)} / ${peak(mb.out).toFixed(3)}`);
  // Chat both ways, and the sound board.
  a.send('chat ping'); b.send('chat pong');
  await sleep(1500);
  check('desktop <-> desktop: chat both ways', a.chat.some((c) => c.text === 'pong') && b.chat.some((c) => c.text === 'ping'));
  await a.quit(); await b.quit();
}

// ---- delay ----------------------------------------------------------------------------------------------------------

async function measure(kind, wav, wavB64) {
  const sp = space('lat');
  let browser = null;
  let web = null;
  let talker, listener;
  try {
    if (kind === 'd2d') {
      listener = new Probe({ space: sp, name: 'Listener', meter: true });
      await waitFor('listener in room', () => listener.state(), (s) => s?.phase === 'Room');
      talker = new Probe({ space: sp, name: 'Talker', wav, meter: true });
    } else if (kind === 'w2d') {
      browser = await launch();
      listener = new Probe({ space: sp, name: 'Listener', meter: true });
      await waitFor('listener in room', () => listener.state(), (s) => s?.phase === 'Room');
      web = await webJoin(browser, sp, 'Talker', wavB64);
    } else {
      browser = await launch();
      web = await webJoin(browser, sp, 'Listener', '');
      talker = new Probe({ space: sp, name: 'Talker', wav, meter: true });
    }
    await waitFor('connected', async () => [web ? await webPeers(web) : null, await (talker ?? listener).peers()],
      ([w, d]) => (w === null || (w.length === 1 && w[0].connectionState === 'connected')) && d.length === 1 && d[0].connected, 40_000);
    await sleep(SETTLE_MS);
    (talker ?? listener).send('reset');
    if (talker && listener) listener.send('reset');
    if (web) await webMeterReset(web);
    await sleep(SECONDS * 1000);
    let mic, ear;
    if (kind === 'd2d') [mic, ear] = [(await talker.dump()).in, (await listener.dump()).out];
    else if (kind === 'w2d') [mic, ear] = [(await webMeter(web)).in, (await listener.dump()).out];
    else [mic, ear] = [(await talker.dump()).in, (await webMeter(web)).out];
    const delay = envelopeDelay(mic, ear);
    const peer = web ? (await webPeers(web))[0] : (await listener.peers())[0];
    return { ...delay, estimate: kind === 'w2d' ? peer?.delay_ms : peer?.delayMs ?? peer?.delay_ms };
  } finally {
    await Promise.all([talker?.quit(), listener?.quit()].filter(Boolean));
    await browser?.close().catch(() => {});
  }
}

async function latency(wav, wavB64) {
  const out = {};
  for (const [kind, label] of [['d2d', 'desktop -> desktop'], ['w2d', 'web -> desktop'], ['d2w', 'desktop -> web']]) {
    const rows = [];
    for (let i = 0; i < RUNS; i++) {
      try { rows.push(await measure(kind, wav, wavB64)); } catch (e) { console.log(`run failed: ${e.message}`); }
    }
    console.log(`\n${label}`);
    console.table(rows);
    const good = rows.filter((r) => r.match > 0.6);
    const d = good.map((r) => r.delayMs);
    out[label] = { n: good.length, median: median(d), min: Math.min(...d), max: Math.max(...d) };
    check(`${label}: delay measured`, good.length === rows.length && rows.length > 0, `${good.length}/${RUNS} runs lined up`);
  }
  console.log('\nmic to ear (ms), without the sound cards (about 10 ms each):');
  console.table(out);
}

// ---- main -----------------------------------------------------------------------------------------------------------

async function main() {
  const health = await fetch(`${BASE_URL}/healthz`).catch(() => null);
  if (!health?.ok) throw new Error(`Cannot reach Callout at ${BASE_URL}`);
  const wav = speechFile();
  const wavB64 = readFileSync(wav).toString('base64');
  if (ONLY !== 'latency') {
    await interop(wav, wavB64);
    await chat();
    await desktopToDesktop(wav);
  }
  if (ONLY !== 'interop') await latency(wav, wavB64);
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  return failed.length === 0;
}

main()
  .then((ok) => process.exit(ok ? 0 : 1))
  .catch((e) => { console.error(e); process.exit(1); })
  .finally(() => rmSync(tmp, { recursive: true, force: true }));
