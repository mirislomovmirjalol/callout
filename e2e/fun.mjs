// Fun audio e2e: the voice changer and Replay (Rust/WebAssembly in AudioWorklets).
//
//   BASE_URL=http://127.0.0.1:8140 node fun.mjs
//
// - Voice changer: B hears A's tone at the ratio of the chosen voice (measured on B's side), switching back restores it,
//   the call never drops while switching, a noise-filter change and a mic change keep the voice, and leaving resets it.
// - Replay: after talk it plays on both sides; a person muted for me is absent from my replay; after silence it is
//   refused with a notice; the replay itself is never recorded into the ring.
// - WebKit: the worklet and the module start and render the same voices in Safari's engine.
import { chromium, webkit } from 'playwright';
import { randomBytes } from 'node:crypto';

const BASE_URL = (process.env.BASE_URL || 'http://127.0.0.1:8080').replace(/\/$/, '');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
function check(name, ok, detail = '') {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  (' + detail + ')' : ''}`);
  return ok;
}
async function until(fn, ms = 10_000, step = 100) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn().catch(() => undefined);
    if (v) return v;
    await sleep(step);
  }
  return false;
}

/** The microphone: one sine at `hz`, switched by window.__tone.set(gain). Settings that keep our test signal alone. */
const INIT = ({ hz, level, name }) => {
  localStorage.setItem('callout.settings.v2', JSON.stringify({ nickname: name, cues: false, micAuto: false, suppression: 'off', echoCancellation: false }));
  localStorage.setItem('callout.intro.v1', '1');
  localStorage.setItem('callout.onboarded.v1', '1');
  navigator.mediaDevices.getUserMedia = async () => {
    const ac = new AudioContext({ sampleRate: 48000 });
    const osc = ac.createOscillator();
    osc.frequency.value = hz;
    const gain = ac.createGain();
    gain.gain.value = level;
    const dest = ac.createMediaStreamDestination();
    osc.connect(gain).connect(dest);
    osc.start();
    window.__tone = { set: (g) => (gain.gain.value = g), hz };
    return dest.stream;
  };
  // What this page receives, read through a second context: pitch of the first remote voice.
  const Native = window.RTCPeerConnection;
  window.RTCPeerConnection = class extends Native {
    constructor(...args) {
      super(...args);
      this.addEventListener('track', ({ track }) => {
        if (window.__rx) return;
        const ctx = new AudioContext({ sampleRate: 48000 });
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 32768;
        const sink = ctx.createGain();
        sink.gain.value = 0;
        ctx.createMediaStreamSource(new MediaStream([track])).connect(analyser);
        analyser.connect(sink).connect(ctx.destination);
        window.__rx = { ctx, analyser };
      });
    }
  };
  /** Frequency of the received voice (zero crossings over 0.68 s) and its peak level. */
  window.__pitch = () => {
    const rx = window.__rx;
    if (!rx) return null;
    if (rx.ctx.state !== 'running') rx.ctx.resume();
    const x = new Float32Array(rx.analyser.fftSize);
    rx.analyser.getFloatTimeDomainData(x);
    let crossings = 0;
    let first = -1;
    let last = -1;
    let peak = 0;
    for (let i = 1; i < x.length; i++) {
      peak = Math.max(peak, Math.abs(x[i]));
      if (x[i - 1] <= 0 && x[i] > 0) {
        const at = i - 1 + -x[i - 1] / (x[i] - x[i - 1]);
        if (first < 0) first = at;
        last = at;
        crossings++;
      }
    }
    return crossings > 3 ? { hz: ((crossings - 1) * 48000) / (last - first), peak } : { hz: 0, peak };
  };
};

const chromiumBrowser = await chromium.launch({
  headless: true,
  args: ['--autoplay-policy=no-user-gesture-required', '--disable-features=WebRtcHideLocalIpsWithMdns'],
});

async function open(browser, space, name, hz, level = 0.3) {
  const ctx = await browser.newContext({ permissions: ['microphone'], viewport: { width: 1200, height: 800 } });
  await ctx.addInitScript(INIT, { hz, level, name });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log(`[${name}] page error: ${e.message}`));
  await page.goto(`${BASE_URL}/r/${space}`, { waitUntil: 'domcontentloaded' });
  const field = page.getByPlaceholder(/name/i).first();
  await page.getByRole('button', { name: /^join$/i }).first().waitFor();
  if (await field.count()) await field.fill(name);
  await page.getByRole('button', { name: /^join$/i }).first().click();
  await page.waitForFunction(() => window.__callout?.channels().length > 0, null, { timeout: 15_000 });
  return { name, page, ctx };
}

const space = (tag) => `${tag}-${randomBytes(3).toString('hex')}`;
const ev = (p, fn, arg) => p.page.evaluate(fn, arg);
const connected = (p, n) => until(async () => ev(p, (k) => window.__callout.peers().length === k && window.__callout.peers().every((x) => x.connectionState === 'connected'), n), 30_000);
const heard = async (p) => (await ev(p, () => window.__pitch())) ?? { hz: 0, peak: 0 };
const near = (got, want, tol = 0.04) => Math.abs(got / want - 1) <= tol;

/** Median of a few readings: one reading can land on a switch. */
async function pitchOf(p, n = 5) {
  const v = [];
  for (let i = 0; i < n; i++) {
    v.push((await heard(p)).hz);
    await sleep(120);
  }
  v.sort((a, b) => a - b);
  return v[v.length >> 1];
}

try {
  // ---------------------------------------------------------------- voice changer
  {
    const room = space('vox');
    const a = await open(chromiumBrowser, room, 'Anvar', 250);
    const b = await open(chromiumBrowser, room, 'Bobur', 330, 0);
    await connected(a, 1);
    await connected(b, 1);
    await until(async () => (await heard(b)).peak > 0.05, 10_000);
    await sleep(1500);
    const base = await pitchOf(b);
    check('voice: normal is the tone that was sent', near(base, 250), `${base.toFixed(1)} Hz`);
    const normalNodes = await ev(a, () => window.__callout.voiceFx());
    check('voice: starts on Normal', normalNodes.voice === 'normal' && normalNodes.ok);

    const stats = () => ev(b, () => window.__callout.peers()[0].packetsReceived);
    for (const [id, ratio] of [['deep', 0.8], ['giant', 0.65], ['high', 1.4], ['chipmunk', 1.85]]) {
      const before = await stats();
      await ev(a, (v) => window.__callout.setVoiceFx(v), id);
      await sleep(1200);
      const got = await pitchOf(b);
      check(`voice: ${id} is x${ratio} on the other side`, near(got, 250 * ratio), `${got.toFixed(1)} Hz, wanted ${(250 * ratio).toFixed(1)}`);
      // The packet count is refreshed every 2 s (peer.ts STATS_INTERVAL_MS), so wait for the next refresh.
      let after = before;
      await until(async () => (after = await stats()) > before + 20, 3_000);
      check(`voice: the call keeps flowing while switching to ${id}`, after > before + 20, `${after - before} packets`);
    }
    // The other voices are heard, finite and loud enough to pass the gate. Demon mixes a sub-octave layer, so its
    // zero-crossing pitch is not a clean x0.62 and it only gets this check.
    for (const id of ['radio', 'robot', 'demon', 'alien', 'stadium', 'megaphone', 'underwater', 'ghost']) {
      await ev(a, (v) => window.__callout.setVoiceFx(v), id);
      await sleep(1200);
      const heardNow = await heard(b);
      check(`voice: ${id} is heard`, heardNow.peak > 0.02 && heardNow.peak <= 1, `peak ${heardNow.peak.toFixed(3)}`);
    }
    // Rapid clicking never leaves the node in the wrong state.
    for (const id of ['deep', 'normal', 'high', 'normal', 'giant', 'robot', 'deep']) ev(a, (v) => window.__callout.setVoiceFx(v), id);
    await sleep(1800);
    const settled = await pitchOf(b);
    check('voice: after rapid clicks the last choice wins', near(settled, 200) && (await ev(a, () => window.__callout.voiceFx().voice)) === 'deep', `${settled.toFixed(1)} Hz`);

    // The voice survives a noise filter change and a mic change.
    await ev(a, () => window.__callout.patchSettings({ suppression: 'browser' }));
    await sleep(2500);
    check('voice: survives a noise filter change', near(await pitchOf(b), 200), `${(await pitchOf(b)).toFixed(1)} Hz`);
    await ev(a, () => window.__callout.patchSettings({ echoCancellation: true }));
    await sleep(2500);
    check('voice: survives a mic change', near(await pitchOf(b), 200), `${(await pitchOf(b)).toFixed(1)} Hz`);
    check('voice: the call is still connected', await connected(b, 1));

    // Back to Normal restores the tone, and leaving resets the choice.
    await ev(a, () => window.__callout.setVoiceFx('normal'));
    await sleep(1200);
    check('voice: switching back restores the tone', near(await pitchOf(b), 250), `${(await pitchOf(b)).toFixed(1)} Hz`);
    await ev(a, () => window.__callout.setVoiceFx('giant'));
    await sleep(800);
    await ev(a, () => window.__callout.leave());
    await sleep(500);
    const afterLeave = await ev(a, () => window.__callout.voiceFx());
    check('voice: leaving resets it to Normal', afterLeave.voice === 'normal', JSON.stringify(afterLeave));
    await a.ctx.close();
    await b.ctx.close();
  }

  // ---------------------------------------------------------------- replay
  {
    const room = space('rep');
    const a = await open(chromiumBrowser, room, 'Anvar', 300);
    const b = await open(chromiumBrowser, room, 'Bobur', 700);
    const c = await open(chromiumBrowser, room, 'Chori', 1100);
    for (const p of [a, b, c]) await connected(p, 2);
    // Bobur has muted Chori for himself.
    await ev(b, () => window.__callout.patchSettings({ localMutes: { Chori: true } }));
    await until(async () => (await Promise.all([a, b, c].map((p) => ev(p, () => window.__callout.replay.state().ready)))).every(Boolean), 15_000);
    check('replay: the ring runs only with people in the channel and learns there is talk', (await ev(a, () => window.__callout.replay.state())).active);

    const sounds = (p) => ev(p, () => window.__callout.sounds().filter((s) => s.sound === 'replay'));
    await ev(a, () => window.__callout.replay.request());
    const both = await until(async () => (await Promise.all([a, b, c].map(async (p) => (await sounds(p)).some((s) => s.played)))).every(Boolean), 8000);
    check('replay: plays on every side after talk', both);
    check('replay: the card draws its echo', await b.page.locator('.vline-echo[data-on] path[d^="M"]').waitFor({ state: 'attached', timeout: 4000 }).then(() => true, () => false));
    check('replay: the chat says who did it', await until(async () => ev(b, () => window.__callout.chat().some((m) => m.kind === 'replay' && m.name === 'Anvar' && m.d.secs > 0)), 4000));
    check('replay: the sound log says who pressed it', (await sounds(b))[0]?.name === 'Anvar');
    const noticeB = await ev(b, () => window.__callout.notices());
    check('replay: notice names the person', noticeB.includes('Anvar replayed that'), noticeB.join('|'));
    const lastA = await ev(a, () => window.__callout.replay.last());
    check('replay: up to 8 s of talking, mono, 24 kHz', lastA && lastA.rate === 24000 && lastA.samples <= 8.1 * 24000 && lastA.samples > 24000, JSON.stringify(lastA));
    const [a300, a700, a1100] = await ev(a, () => window.__callout.replay.energies([300, 700, 1100]));
    const [b300, b700, b1100] = await ev(b, () => window.__callout.replay.energies([300, 700, 1100]));
    check('replay: everyone is in my replay, me included', a300 > 1e-4 && a700 > 1e-4 && a1100 > 1e-4, `${a300.toExponential(1)} ${a700.toExponential(1)} ${a1100.toExponential(1)}`);
    check('replay: a person I muted is absent from it', b300 > 1e-4 && b700 > 1e-4 && b1100 < 0.01 * b300, `${b300.toExponential(1)} ${b700.toExponential(1)} ${b1100.toExponential(1)}`);

    // "Mute their sounds" for who pressed it.
    await ev(b, () => window.__callout.patchSettings({ soundMutes: { Chori: true } }));
    const countB = (await sounds(b)).length;
    await ev(c, () => window.__callout.replay.request());
    await until(async () => (await sounds(a)).length >= 2, 8000);
    await sleep(500);
    const lastB = (await sounds(b)).at(-1);
    check('replay: obeys "Mute their sounds" for who pressed it', (await sounds(b)).length === countB + 1 && lastB.played === false && lastB.name === 'Chori');
    check('replay: others still hear it', (await sounds(a)).at(-1).played === true);
    await ev(b, () => window.__callout.patchSettings({ soundMutes: {} }));

    // Silence: nothing to replay, and the replay played earlier is not recorded.
    for (const p of [a, b, c]) await ev(p, () => window.__tone.set(0));
    const replayedAt = Date.now();
    await sleep(600);
    await ev(a, () => window.__callout.replay.request()); // the ring still has the talk from a moment ago
    await until(async () => (await sounds(b)).length >= 3, 6000);
    await sleep(Math.max(0, 11_000 - (Date.now() - replayedAt)));
    const idle = await ev(a, () => window.__callout.replay.state());
    check('replay: the tile goes quiet once the talk is older than 8 s, replays are not recorded', idle.ready === false && idle.talkMs < 1000, JSON.stringify(idle));
    const before = (await sounds(a)).length;
    await ev(a, () => window.__callout.replay.request());
    await sleep(1500);
    check('replay: refused after silence, with a notice', (await sounds(a)).length === before && (await ev(a, () => window.__callout.notices())).includes('Nothing to replay yet'));
    // Talk again and it is back.
    await ev(a, () => window.__tone.set(0.3));
    check('replay: available again after new talk', await until(() => ev(a, () => window.__callout.replay.state().ready), 6000));
    for (const p of [a, b, c]) await p.ctx.close();
  }

  // ---------------------------------------------------------------- chat tools
  {
    const room = space('chat');
    const a = await open(chromiumBrowser, room, 'Anvar', 300, 0);
    const b = await open(chromiumBrowser, room, 'Bobur', 500, 0);
    const c = await open(chromiumBrowser, room, 'Chori', 700, 0);
    const all = [a, b, c];
    for (const p of all) await connected(p, 2);
    const lines = (p, kind) => ev(p, (k) => window.__callout.chat().filter((m) => m.kind === k), kind);
    const same = (xs) => xs.every((x) => x !== undefined && x === xs[0]);
    const idOf = (p, name) => ev(p, (n) => window.__callout.peers().find((x) => x.name === n).id, name);
    const menu = async (p, item) => {
      await p.page.getByRole('button', { name: 'Poll, pick a player, flip a coin' }).click();
      await p.page.getByRole('menuitem', { name: item }).click();
    };

    // Quick words: a hold opens them and is not also a tap.
    const bobur = `.person[data-p="${await idOf(a, 'Bobur')}"]`;
    const box = await a.page.locator(`${bobur} .pc`).boundingBox();
    const at = { pointerType: 'touch', clientX: box.x + box.width / 2, clientY: box.y + box.height / 2, bubbles: true };
    await a.page.dispatchEvent(bobur, 'pointerdown', at);
    await sleep(600);
    await a.page.dispatchEvent(bobur, 'pointerup', at);
    await a.page.dispatchEvent(bobur, 'click');
    const words = a.page.getByRole('menu', { name: 'Quick words for Bobur' });
    check('word: holding a circle opens the words', await words.waitFor({ timeout: 2000 }).then(() => true, () => false));
    check('word: and does not open the person tray', (await a.page.locator('.tr-person').count()) === 0);
    await words.getByRole('menuitem', { name: 'ns' }).click();
    for (const p of [b, c]) {
      check(`word: it pops over the circle for ${p.name}`, await p.page.locator('.fun-react', { hasText: 'ns' }).waitFor({ timeout: 4000 }).then(() => true, () => false));
    }
    const word = (await lines(c, 'word'))[0];
    check('word: and lands in the chat with a readable text', word?.d.toName === 'Bobur' && word.text === 'to Bobur: ns', JSON.stringify(word));

    // Poll: votes, a changed vote, closes by itself.
    await menu(a, 'Poll: eco or force?');
    const opt = (p, name) => p.page.locator('.fun-poll .fun-opt', { hasText: name });
    await opt(b, 'Eco').waitFor();
    await opt(b, 'Eco').click();
    await opt(c, 'Eco').click();
    await opt(c, 'Force').click();
    const tally = async (p) => `${await opt(p, 'Eco').locator('.n').innerText()}-${await opt(p, 'Force').locator('.n').innerText()}`;
    check('poll: everyone sees the same votes, one each', await until(async () => (await Promise.all(all.map(tally))).every((t) => t === '1-1'), 5000), (await Promise.all(all.map(tally))).join(' '));
    await opt(a, 'Eco').click();
    check('poll: closes by itself and the winner stays lit', await until(async () => (await opt(b, 'Eco').isDisabled()) && (await opt(b, 'Eco').getAttribute('aria-pressed')) === 'true' && (await opt(b, 'Force').getAttribute('aria-pressed')) === 'false', 20_000, 500));

    // Pick and coin: the same for everyone.
    await menu(a, 'Pick a player');
    check('pick: the ring stops on someone for everyone', (await Promise.all(all.map((p) => p.page.locator('.fun-chip').waitFor({ timeout: 8000 }).then(() => true, () => false)))).every(Boolean));
    const picked = await Promise.all(all.map(async (p) => (await lines(p, 'pick'))[0]?.d.to));
    check('pick: the same person on every side', same(picked), picked.join(' '));
    await menu(b, 'Flip a coin');
    await until(async () => (await Promise.all(all.map(async (p) => (await lines(p, 'coin')).length))).every(Boolean), 5000);
    const sides = await Promise.all(all.map(async (p) => (await lines(p, 'coin'))[0]?.d.side));
    check('coin: the same side on every side', same(sides) && ['CT', 'T'].includes(sides[0]), sides.join(' '));
    for (const p of all) await p.ctx.close();
  }

  // ---------------------------------------------------------------- Safari's engine
  {
    const wk = await webkit.launch({ headless: true });
    const page = await (await wk.newContext()).newPage();
    await page.goto(`${BASE_URL}/healthz`);
    const out = await page.evaluate(async (base) => {
      const bytes = await (await fetch(base + '/worklets/fx.wasm')).arrayBuffer();
      const module = await WebAssembly.compile(bytes);
      const result = {};
      for (const [voice, via] of [[1, 'module'], [1, 'bytes'], [3, 'module']]) {
        const ctx = new OfflineAudioContext(1, 48000, 48000);
        await ctx.audioWorklet.addModule(base + '/worklets/fx.js');
        const osc = new OscillatorNode(ctx, { frequency: 200 });
        const node = new AudioWorkletNode(ctx, 'callout-fx', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1], channelCount: 1, channelCountMode: 'explicit', processorOptions: { bytes, module: via === 'module' ? module : null, voice } });
        osc.connect(node).connect(ctx.destination);
        osc.start();
        const x = (await ctx.startRendering()).getChannelData(0).slice(12000, 44000);
        let zc = 0;
        for (let i = 1; i < x.length; i++) if (x[i - 1] <= 0 && x[i] > 0) zc++;
        result[`${voice}/${via}`] = zc / (x.length / 48000);
      }
      return result;
    }, BASE_URL);
    check('webkit: Deep and High render through the worklet, module and bytes', near(out['1/module'], 160, 0.03) && near(out['1/bytes'], 160, 0.03) && near(out['3/module'], 280, 0.03), JSON.stringify(out));
    await wk.close();
  }
} catch (err) {
  failed++;
  console.log('FAIL  fun.mjs crashed:', err);
} finally {
  await chromiumBrowser.close().catch(() => {});
}

console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed');
process.exit(failed ? 1 : 0);
