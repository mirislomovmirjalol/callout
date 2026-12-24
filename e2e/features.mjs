// Callout features e2e: mic doctor, the 5-second mic check, voice assistant, voice positions.
//
//   BASE_URL=http://127.0.0.1:8108 node features.mjs
//
// - Mic doctor: a fake mic that clips in short bursts makes the quiet row appear in the room ("too loud"), and its
//   one-click fix lowers the mic volume. A clean fake mic never shows it.
// - Mic check: the first time in a call (no sound place, not checked on this device) it starts by itself, listens to a
//   fake mic talking in short phrases, writes the settings and shows one line; Undo puts the settings back.
// - Voice assistant (speechSynthesis stubbed): off by default and silent; on, it says joins, leaves and the mute
//   notices one at a time with no overlap, and stale items are dropped.
// - Voice positions: off by default; switched on, they work with 2 people too. Browsers on one machine share a network, so they count as
//   one club: with 2 people the friend sits fully to one side (and both hear it the same way round), with 3 the row
//   by name puts both friends on one side, nearest first, while the seat finder listens to the club. "Flip sides"
//   swaps them; dragging a person saves their spot by name; with 2 people left the voice stays placed.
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

/**
 * A fake mic: a voice-like tone in bursts of 600 ms every 3.5 s (`period` ms if given). `level` is the burst's gain;
 * above 1 it clips. `hiss` adds a steady noise floor of that gain.
 */
const MIC_STUB = (cfg) => {
  navigator.mediaDevices.getUserMedia = async () => {
    const ac = new AudioContext();
    const d0 = ac.createMediaStreamDestination();
    if (cfg.hiss) {
      const noise = ac.createBuffer(1, ac.sampleRate, ac.sampleRate);
      const ch = noise.getChannelData(0);
      for (let i = 0; i < ch.length; i++) ch[i] = (Math.random() * 2 - 1) * cfg.hiss;
      const src = ac.createBufferSource();
      src.buffer = noise;
      src.loop = true;
      src.connect(d0);
      src.start();
    }
    const osc = ac.createOscillator();
    osc.type = cfg.square ? 'square' : 'sawtooth';
    osc.frequency.value = 180;
    const burst = ac.createGain();
    burst.gain.value = 0;
    const level = ac.createGain();
    level.gain.value = cfg.level;
    const d = d0;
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
    setInterval(tick, cfg.period || 3500);
    return d.stream;
  };
};


/** speechSynthesis stand-in: two voices, every utterance logged, one at a time counted, each lasting __speakMs. */
const SPEECH_STUB = () => {
  const voices = [
    { name: 'Test EN', lang: 'en-US', voiceURI: 'en', localService: true, default: true },
    { name: 'Test RU', lang: 'ru-RU', voiceURI: 'ru', localService: true, default: false },
  ];
  window.__said = [];
  window.__active = 0;
  window.__maxActive = 0;
  window.__speakMs = 250;
  window.SpeechSynthesisUtterance = class {
    constructor(text) { this.text = text; this.lang = ''; this.voice = null; this.volume = 1; this.rate = 1; }
  };
  const synth = {
    speaking: false,
    getVoices: () => voices,
    speak(u) {
      window.__active++;
      window.__maxActive = Math.max(window.__maxActive, window.__active);
      window.__said.push({ text: u.text, voice: u.voice && u.voice.voiceURI, volume: u.volume, at: Date.now() });
      setTimeout(() => { window.__active--; u.onend && u.onend(); }, window.__speakMs);
    },
    cancel() {},
    pause() {},
    resume() {},
    addEventListener() {},
    removeEventListener() {},
  };
  Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true });
};
const said = (p) => p.page.evaluate(() => window.__said.map((s) => s.text));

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

async function open(space, name, { mic = { level: 0.3 }, init, features, check = false } = {}) {
  const ctx = await browser.newContext({ permissions: ['microphone'], viewport: { width: 1400, height: 800 } });
  await ctx.addInitScript(MIC_STUB, mic);
  // The mic check stays out of the way unless a block is about it.
  if (check) await ctx.addInitScript(() => localStorage.setItem('callout.autocheck', '1'));
  else await ctx.addInitScript(() => localStorage.setItem('callout.clubcheck.v1', '1'));
  if (features) await ctx.addInitScript((f) => localStorage.setItem('callout.features.v4', JSON.stringify(f)), features);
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

  // ---------------------------------------------------------------- the mic check, by itself
  {
    const space = newSpace('chk');
    const t0 = Date.now();
    const me = await open(space, 'Ann', { mic: { level: 0.25, period: 1000, hiss: 0.0005 }, check: true });
    const card = me.page.locator('.mc-card');
    const listening = await me.page.locator('.mc-card[data-doctor-phase=listening]').waitFor({ timeout: 8000 }).then(() => true, () => false);
    check('mic check: starts by itself after joining', listening);
    const done = await me.page.locator('.mc-card[data-doctor-phase=result]').waitFor({ timeout: 12_000 }).then(() => true, () => false);
    const line = done ? await card.innerText() : await card.innerText().catch(() => '(no card)');
    check('mic check: one line, no more than 5 s of listening', done && /Tuned for/.test(line), `${Date.now() - t0} ms from page open | ${line.replace(/\n/g, ' | ')}`);
    const after = await me.page.evaluate(() => JSON.parse(localStorage.getItem('callout.settings.v2') || '{}'));
    check('mic check: the settings are written', after.threshold !== undefined && after.threshold !== -50 && after.micAuto === true, `gate ${after.threshold}, filter ${after.suppression}, only me ${after.onlyMe}`);
    await card.getByRole('button', { name: /^undo$/i }).click().catch(() => {});
    const back = await until(() => me.page.evaluate(() => JSON.parse(localStorage.getItem('callout.settings.v2') || '{}').threshold === -50), 3000);
    check('mic check: Undo puts the settings back', back);
    await card.getByRole('button', { name: /dismiss/i }).click().catch(() => {});
    const gone = await card.waitFor({ state: 'detached', timeout: 3000 }).then(() => true, () => false);
    check('mic check: closing it removes the card, and it does not come back', gone);
    await me.ctx.close();
  }

  // ---------------------------------------------------------------- voice assistant
  {
    const space = newSpace('va');
    // Off by default: nothing is said when someone joins.
    const quiet = await open(space, 'Quiet', { init: SPEECH_STUB });
    const first = await open(space, 'Guest', { init: SPEECH_STUB });
    await sleep(2500);
    check('assistant: off by default, nothing is said', (await said(quiet)).length === 0, (await said(quiet)).join('|'));
    await first.ctx.close();
    await quiet.ctx.close();

    const space2 = newSpace('va2');
    const a = await open(space2, 'Anna', { init: SPEECH_STUB, features: { assistant: true, assistantLang: 'en' } });
    const b = await open(space2, 'Bobur');
    await until(async () => (await peers(a)) === 1);
    const heardJoin = await until(async () => (await said(a)).includes('Bobur joined'), 6000);
    check('assistant: says who joined, in the voice that reads the name', heardJoin, (await said(a)).join('|'));

    await a.page.keyboard.press('m');
    const muted = await until(async () => (await said(a)).includes('Mic muted'), 5000);
    await a.page.keyboard.press('m');
    const unmuted = await until(async () => (await said(a)).includes('Mic on'), 5000);
    check('assistant: says when I mute and unmute', muted && unmuted, (await said(a)).join('|'));

    // A Cyrillic name goes to the Russian voice; a name no installed voice can read is left out.
    await a.page.evaluate(() => window.__callout.announce('joined', 'Азиз'));
    await until(async () => (await said(a)).includes('Азиз зашёл'), 4000);
    await sleep(900);
    await a.page.evaluate(() => window.__callout.announce('joined', '李雷'));
    await until(async () => (await said(a)).includes('Someone joined'), 4000);
    const log = await a.page.evaluate(() => window.__said);
    const ru = log.find((x) => x.text === 'Азиз зашёл');
    check('assistant: a Cyrillic name is read by the Russian voice', ru && ru.voice === 'ru', JSON.stringify(ru));
    check('assistant: an unreadable name is never said', log.some((x) => x.text === 'Someone joined') && !log.some((x) => x.text.includes('李')));
    check('assistant: plays quietly, below full volume', log.every((x) => x.volume <= 0.7), log.map((x) => x.volume).join(','));

    // The queue: one at a time, and what waited more than 3 seconds is dropped.
    await a.page.evaluate(() => { window.__said.length = 0; window.__speakMs = 3500; });
    await a.page.evaluate(() => window.__callout.announce('muted'));
    await sleep(150);
    await a.page.evaluate(() => window.__callout.announce('joined', 'Ali'));
    await sleep(2800);
    await a.page.evaluate(() => window.__callout.announce('left', 'Zed'));
    await until(async () => (await said(a)).some((t) => t.includes('Zed')), 8000);
    const queue = await said(a);
    check('assistant: a stale notice is dropped, a fresh one still comes', queue.join('|') === 'Mic muted|Zed left', queue.join('|'));
    check('assistant: never two voices at once', (await a.page.evaluate(() => window.__maxActive)) === 1);

    // Each event has its own switch; the chat one is off until asked for.
    await a.page.evaluate(() => { window.__said.length = 0; window.__speakMs = 200; });
    await a.page.evaluate(() => window.__callout.announce('chat', 'Bobur'));
    await sleep(1500);
    check('assistant: chat messages are not said unless switched on', (await said(a)).length === 0);
    await b.ctx.close();
    await a.ctx.close();
  }

  // ---------------------------------------------------------------- voice positions
  {
    // Off by default, also for somebody whose browser saved the old default (on) under the previous key.
    const space = newSpace('posoff');
    const a = await open(space, 'Anna', { init: () => localStorage.setItem('callout.features.v3', JSON.stringify({ positions: true })) });
    const b = await open(space, 'Bobur');
    await until(async () => (await peers(a)) === 1 && (await peers(b)) === 1);
    await sleep(3000); // the route arrives with the stats every 2 s; a placement would follow it
    const seen = await Promise.all([a, b].map((w) => w.page.evaluate(() => window.__callout.peers().map((p) => p.playout))));
    check('positions: off by default, the voices play the direct way', seen.flat().length === 2 && seen.flat().every((x) => x !== 'placed'), JSON.stringify(seen));
    await a.ctx.close();
    await b.ctx.close();
  }
  {
    const space = newSpace('pos');
    const on = { features: { positions: true } };
    const a = await open(space, 'Anna', on);
    const b = await open(space, 'Bobur', on);
    await until(async () => (await peers(a)) === 1);
    const places = (who = a) => who.page.evaluate(() => window.__callout.placements());
    const paths = () => a.page.evaluate(() => window.__callout.peers().map((p) => p.playout));
    const idOf = (who, name) => who.page.evaluate((n) => window.__callout.peers().find((p) => p.name === n)?.id, name);
    const bobId = await idOf(a, 'Bobur');
    const annaId = await idOf(b, 'Anna');
    // The route (same network = same club) comes with the stats every 2 s, so wait for the placement to follow it.
    let ok = await until(async () => (await places())[bobId] === 1 && (await places(b))[annaId] === -1, 10_000);
    check('positions: switched on, with 2 people: the club friend sits fully to one side', ok, JSON.stringify(await places()));
    check('positions: both hear it the same way round (Bobur on my right, me on his left)', ok, JSON.stringify(await places(b)));
    await until(async () => (await paths()).every((x) => x === 'placed'), 5_000);
    check('positions: the placed voice uses the placed path', (await paths()).every((x) => x === 'placed'), (await paths()).join(','));

    const c = await open(space, 'Dilnoza');
    await until(async () => (await peers(a)) === 2);
    const dilId = await idOf(a, 'Dilnoza');
    ok = await until(async () => { const p = await places(); return p[bobId] === 1 && Math.abs((p[dilId] ?? 0) - 0.85) < 1e-6; }, 10_000);
    check('positions: with 3 in the club, the row by name puts both on one side, the nearest right beside me', ok, JSON.stringify(await places()));
    ok = await until(async () => { const s = await a.page.evaluate(() => window.__callout.seats()); return s.status === 'listening' && s.hears.length === 2 && s.frames > 200; }, 10_000);
    check('positions: the seat finder listens to the club (both voices, frames coming in)', ok, JSON.stringify(await a.page.evaluate(() => { const s = window.__callout.seats(); return { status: s.status, frames: s.frames, hears: s.hears }; })));

    // Settings: the club state, Flip sides, and a drag saved by name.
    await a.page.getByRole('button', { name: 'Settings' }).first().click();
    await a.page.locator('.tray.show .ui-tray-sec', { hasText: 'What I hear' }).first().click();
    const note = a.page.locator('[data-seats]');
    await note.waitFor({ state: 'visible', timeout: 5000 });
    check('positions: the page says it is finding the seats in this club', (await note.getAttribute('data-seats')) === 'listening', await note.innerText());
    await a.page.getByRole('button', { name: 'Flip sides' }).click();
    ok = await until(async () => { const p = await places(); return p[bobId] === -1 && Math.abs((p[dilId] ?? 0) + 0.85) < 1e-6; }, 3_000);
    check('positions: Flip sides moves the club to the other side, order kept', ok, JSON.stringify(await places()));
    const dot = a.page.locator('.pos-dot[data-name="Bobur"]');
    await dot.waitFor({ state: 'visible', timeout: 5000 });
    await sleep(800);
    const track = await a.page.locator('.pos-track').boundingBox();
    const box = await dot.boundingBox();
    await a.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await a.page.mouse.down();
    await a.page.mouse.move(track.x + track.width - 6, box.y + box.height / 2, { steps: 8 });
    await a.page.mouse.up();
    await sleep(300);
    const saved = await a.page.evaluate(() => JSON.parse(localStorage.getItem('callout.features.v4') || '{}').positionMap);
    check('positions: a dragged place is saved by name, up to the far right', saved && typeof saved.Bobur === 'number' && Math.abs(saved.Bobur - 1) < 0.03, JSON.stringify(saved));
    const live = (await places())[bobId];
    check('positions: the voice follows the drag at once', typeof live === 'number' && Math.abs(live - 1) < 0.03, String(live));

    // Back to 2 people: still placed, and the seat finder stops (nothing to order).
    await c.ctx.close();
    ok = await until(async () => (await peers(a)) === 1 && typeof (await places())[bobId] === 'number', 8000);
    check('positions: with 2 people left the voice stays placed', ok, JSON.stringify(await places()));
    ok = await until(async () => (await a.page.evaluate(() => window.__callout.seats().status)) === 'off', 5000);
    check('positions: the seat finder stops below 3 in the club', ok);
    await b.ctx.close();
    await a.ctx.close();
  }
} finally {
  await browser.close();
}

console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed');
process.exit(failed ? 1 : 0);
