// Main-thread cost of the phone deck while game data streams in: a fake room socket pushes a deck_state
// (5 squad members, ~90-point trails) at 4 Hz, as the PC does. Reports script and task time per second at 4x CPU throttle.
//   BASE_URL=http://127.0.0.1:5303 node perf-deck-feed.mjs
import { chromium, devices } from 'playwright';

const BASE_URL = (process.env.BASE_URL || 'http://127.0.0.1:5303').replace(/\/$/, '');
const SECONDS = Number(process.env.SECONDS || 12);
const RUNS = Number(process.env.RUNS || 3);
const TAB = process.env.TAB || 'game'; // 'game' or 'room': the tab on screen (the others stay mounted)
const median = (a) => [...a].sort((x, y) => x - y)[a.length >> 1];
const browser = await chromium.launch({ headless: true });

function fakeSocket({ tab }) {
  const Real = window.WebSocket;
  class Fake extends EventTarget {
    constructor(url) {
      super();
      this.url = url; this.readyState = 0; this.OPEN = 1;
      setTimeout(() => {
        this.readyState = 1; this.onopen?.({});
        this.emit({ t: 'deck_hello', token: 't'.repeat(20) });
        let n = 0, step = 0;
        const names = ['Me', 'Ana', 'Bo', 'Cy', 'Di'];
        const trails = names.map(() => []);
        setInterval(() => {
          step++; n++;
          const now = Date.now();
          const squad = names.map((name, i) => {
            const a = step / 8 + i, r = 300 + i * 90;
            trails[i].push({ x: Math.round(Math.cos(a) * r), y: Math.round(Math.sin(a) * r), z: 0, yaw: Math.round((a * 57) % 360), at: now });
            if (trails[i].length > 90) trails[i].shift();
            return { id: 'p' + i, name, color: i, me: i === 0, team: 'CT', alive: true, health: 100, money: 800, primary: 'ak47', trail: trails[i].slice(), diedAt: null, seen: now };
          });
          const me = { map: 'de_mirage', phase: 'live', round: 3, roundPhase: 'live', bomb: '', team: 'CT', ct: 1, t: 1, health: 100, armor: 100, helmet: true, defuseKit: false, money: 800 + step, flashed: 0, roundKills: 0, roundDamage: 0, kills: 0, assists: 0, deaths: 0, mvps: 0, alive: true, weapon: 'ak47', ammo: 30, reserve: 90, primary: 'ak47', secondary: 'glock', grenades: ['flash'], wins: [], mode: 'competitive', history: [], at: now };
          const people = names.map((name, i) => ({ id: 'p' + i, name, color: i, muted: false, deafened: false, ptt: false, away: false, me: i === 0, volume: 1, localMuted: false, ping: 20 }));
          this.emit({ t: 'deck_state', s: { v: 1, n, space: 'perf', selfId: 'p0', name: 'Me', channel: 'c1', channels: [{ id: 'c1', name: 'Lobby', people }], muted: false, deafened: false, away: false, mode: 'open', noise: 'off', micId: '', outputId: '', inputs: [], outputs: [], outputVolume: 1, cues: true, socket: 'open', ping: 20, sounds: [], look: { color: 0, glyph: 'bolt' }, notices: [], game: { me, squad, bomb: null, ago: 0, now, nades: [], clock: null }, rec: false } });
        }, 250);
      }, 50);
    }
    emit(o) { this.onmessage?.({ data: JSON.stringify(o) }); }
    send() {} close() { this.readyState = 3; }
  }
  Fake.OPEN = 1; Fake.CONNECTING = 0; Fake.CLOSED = 3;
  window.WebSocket = new Proxy(Real, { construct: (_t, a) => (String(a[0]).includes('/ws?') ? new Fake(a[0]) : new Real(...a)), get: (t, k) => (k === 'OPEN' ? 1 : t[k]) });
  window.__tab = tab;
}

const rows = [];
for (let i = 0; i < RUNS; i++) {
  const ctx = await browser.newContext({ ...devices['iPhone 15'] });
  await ctx.addInitScript(fakeSocket, { tab: TAB });
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await cdp.send('Performance.enable');
  await page.goto(`${BASE_URL}/d/perf/abcd1234`, { waitUntil: 'load' });
  await page.waitForTimeout(1500);
  if (TAB === 'room') await page.getByRole('tab', { name: /room/i }).click();
  await page.waitForTimeout(800);
  const get = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]));
  const a = await get();
  await page.waitForTimeout(SECONDS * 1000);
  const b = await get();
  const per = (k) => ((b[k] - a[k]) / SECONDS) * 1000;
  rows.push({ script: per('ScriptDuration'), task: per('TaskDuration'), layout: per('LayoutDuration'), style: per('RecalcStyleDuration'), nodes: b.Nodes });
  await ctx.close();
}
const f = (k) => median(rows.map((r) => r[k])).toFixed(0);
console.log(`Deck feed, tab=${TAB}, 4 Hz, 5 players, 4x CPU: script ${f('script')} ms/s, task ${f('task')} ms/s, layout ${f('layout')}, style ${f('style')}, DOM nodes ${f('nodes')}`);
await browser.close();
