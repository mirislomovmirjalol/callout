// Callout channels e2e.
//
//   BASE_URL=http://127.0.0.1:8102 node channels.mjs
//
// A new space has the Lobby only, so the scripts make "Team 1" / "Team 2" first (lib/rooms.mjs).
// Part 1 (4 headless browsers): 2 people stay in the lobby, 2 move to team-1. Each pair is
// connected with audio flowing and NO peer connection exists across channels (we count the live
// RTCPeerConnections in every page, not just what the app reports). Then one person moves back
// and must reconnect to the lobby pair while the other is left alone.
// Part 2 (raw WebSockets in Node): fill a channel to 10; the 11th gets channel_full, both on
// join and on move.
import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeChannels } from './lib/rooms.mjs';

const BASE_URL = (process.env.BASE_URL || 'http://127.0.0.1:8080').replace(/\/$/, '');
const WS_URL = BASE_URL.replace(/^http/, 'ws') + '/ws';
const SHOTS = path.join(path.dirname(fileURLToPath(import.meta.url)), 'screenshots');
const TIMEOUT_MS = 30_000;
const space = `ch-${randomBytes(3).toString('hex')}`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function check(name, ok, detail = '') {
  results.push({ check: name, result: ok ? 'PASS' : 'FAIL', detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  (' + detail + ')' : ''}`);
  return ok;
}

// ---- browser helpers ---------------------------------------------------------------

const MIC_STUB = () => {
  // Chromium's fake capture device hangs on some macOS setups: feed a generated tone instead.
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
const PC_TRACKER = () => {
  // Remember every RTCPeerConnection the page creates so we can count the live ones.
  const Native = window.RTCPeerConnection;
  window.__pcs = [];
  window.RTCPeerConnection = class extends Native {
    constructor(...args) {
      super(...args);
      window.__pcs.push(this);
    }
  };
};

async function openPerson(browser, name) {
  const ctx = await browser.newContext({ permissions: ['microphone'], viewport: { width: 1000, height: 700 } });
  await ctx.addInitScript(MIC_STUB);
  await ctx.addInitScript(PC_TRACKER);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log(`[${name}] page error: ${e.message}`));
  await page.goto(`${BASE_URL}/r/${space}`, { waitUntil: 'domcontentloaded' });
  let input = page.getByPlaceholder(/name/i).first();
  if (!(await input.isVisible({ timeout: 5000 }).catch(() => false))) input = page.getByLabel(/name/i).first();
  if (!(await input.isVisible({ timeout: 2000 }).catch(() => false))) {
    input = page.locator('input[type="text"], input:not([type])').first();
  }
  await input.waitFor({ state: 'visible', timeout: 10_000 });
  await input.fill(name);
  const join = page.getByRole('button', { name: /^join$/i }).first();
  await join.waitFor({ state: 'visible', timeout: 10_000 });
  await join.click();
  // channel() already says 'lobby' while joining; the channel list only fills once the server welcomed us.
  await waitFor(`${name} welcomed`, () => channelsOf(page), (c) => Array.isArray(c) && c.length > 0);
  return { name, page };
}

const channelOf = (page) => page.evaluate(() => window.__callout?.channel() ?? null).catch(() => null);
const peersOf = (page) => page.evaluate(() => window.__callout?.peers() ?? null).catch(() => null);
const channelsOf = (page) => page.evaluate(() => window.__callout?.channels() ?? null).catch(() => null);
const livePcs = (page) =>
  page
    .evaluate(() => (window.__pcs ?? []).filter((pc) => pc.connectionState !== 'closed').length)
    .catch(() => -1);

async function waitFor(label, read, ok, timeout = TIMEOUT_MS) {
  const deadline = Date.now() + timeout;
  let last;
  while (Date.now() < deadline) {
    last = await read();
    if (ok(last)) return last;
    await sleep(250);
  }
  throw new Error(`timed out waiting for ${label}; last value: ${JSON.stringify(last)}`);
}

const names = (peers) => (peers ?? []).map((p) => p.name).sort();

/** Wait until each person sees exactly `expected[name]` as connected peers, then check audio flows. */
async function assertConnected(label, people, expected) {
  const by = Object.fromEntries(people.map((p) => [p.name, p]));
  const wanted = Object.entries(expected);
  const snapshot = async () => Promise.all(wanted.map(async ([n]) => [n, await peersOf(by[n].page)]));
  try {
    await waitFor(
      `${label}: peers connected`,
      snapshot,
      (all) =>
        all.every(([n, peers]) => {
          const want = expected[n];
          return (
            Array.isArray(peers) &&
            names(peers).join() === [...want].sort().join() &&
            peers.every((p) => p.connectionState === 'connected')
          );
        }),
    );
  } catch (e) {
    check(`${label}: connected`, false, e.message);
    return false;
  }
  check(`${label}: connected`, true, wanted.map(([n, w]) => `${n}<->${w.join('+') || 'nobody'}`).join(', '));

  const first = await snapshot();
  await sleep(2500);
  const second = await snapshot();
  const flowing = second.every(([n, peers], i) =>
    peers.every((p) => {
      const before = first[i][1].find((q) => q.id === p.id);
      return before && p.packetsReceived > before.packetsReceived;
    }),
  );
  const total = second.flatMap(([, peers]) => peers).length;
  check(`${label}: packets flowing`, flowing, `${total} links`);
  return flowing;
}

/** Nobody may hold a live RTCPeerConnection beyond their channel mates. */
async function assertNoCrossChannel(label, people, expected) {
  for (const { name, page } of people) {
    const live = await livePcs(page);
    const want = expected[name].length;
    check(`${label}: ${name} has ${want} live peer connection(s)`, live === want, `live=${live}`);
  }
}

async function assertChannelViews(label, people, layout) {
  // layout: { lobby: ['A','B'], 'team-1': ['C','D'] }; every page must agree.
  let ok = true;
  for (const { name, page } of people) {
    const view = await waitFor(
      `${label}: ${name} channel view`,
      () => channelsOf(page),
      (chs) =>
        Array.isArray(chs) &&
        Object.entries(layout).every(
          ([id, members]) => (chs.find((c) => c.id === id)?.members.map((m) => m.name).sort() ?? []).join() === [...members].sort().join(),
        ),
      10_000,
    ).catch(() => null);
    if (!view) ok = false;
  }
  check(`${label}: everyone sees ${JSON.stringify(layout)}`, ok);
}

async function moveAndWait(person, channel) {
  await person.page.evaluate((id) => window.__callout.moveTo(id), channel);
  await waitFor(`${person.name} moved to ${channel}`, () => channelOf(person.page), (c) => c === channel, 10_000);
}

// ---- part 1: browsers ------------------------------------------------------------------

async function browserPart() {
  const browser = await chromium.launch({
    headless: true,
    args: [
      '--use-fake-ui-for-media-stream',
      '--autoplay-policy=no-user-gesture-required',
      '--disable-features=WebRtcHideLocalIpsWithMdns',
    ],
  });
  const people = [];
  try {
    // Somebody makes Team 1, Alice joins (so the space stays alive), then the maker goes away.
    const maker = await makeChannels(BASE_URL, space, ['Team 1']);
    people.push(await openPerson(browser, 'Alice'));
    maker.close();
    for (const n of ['Bob', 'Carol', 'Dave']) people.push(await openPerson(browser, n));
    const [alice, bob, carol, dave] = people;
    check('everyone joins the lobby by default', (await Promise.all(people.map((p) => channelOf(p.page)))).every((c) => c === 'lobby'));

    // Carol and Dave leave for team-1 (while the four were still negotiating, on purpose).
    await moveAndWait(carol, 'team-1');
    await moveAndWait(dave, 'team-1');
    await assertChannelViews('after move', people, { lobby: ['Alice', 'Bob'], 'team-1': ['Carol', 'Dave'] });

    const pairs = { Alice: ['Bob'], Bob: ['Alice'], Carol: ['Dave'], Dave: ['Carol'] };
    await assertConnected('two pairs', people, pairs);
    await assertNoCrossChannel('two pairs', people, pairs);

    // Dave goes back to the lobby: he must reconnect to Alice and Bob; Carol is alone.
    await moveAndWait(dave, 'lobby');
    await assertChannelViews('after Dave returns', people, { lobby: ['Alice', 'Bob', 'Dave'], 'team-1': ['Carol'] });
    const trio = { Alice: ['Bob', 'Dave'], Bob: ['Alice', 'Dave'], Dave: ['Alice', 'Bob'], Carol: [] };
    await assertConnected('Dave back in lobby', people, trio);
    await assertNoCrossChannel('Dave back in lobby', people, trio);
    const carolPeers = await peersOf(carol.page);
    check('Carol is alone in team-1', carolPeers.length === 0);

    // The mover's old link to Carol is really gone from Alice/Bob's side too (already counted above),
    // and moving again with someone present works: Carol joins the lobby, all four meet.
    await moveAndWait(carol, 'lobby');
    const quad = { Alice: ['Bob', 'Carol', 'Dave'], Bob: ['Alice', 'Carol', 'Dave'], Carol: ['Alice', 'Bob', 'Dave'], Dave: ['Alice', 'Bob', 'Carol'] };
    await assertConnected('everyone in lobby', people, quad);
    await assertNoCrossChannel('everyone in lobby', people, quad);
  } finally {
    await mkdir(SHOTS, { recursive: true });
    for (const p of people) await p.page.screenshot({ path: path.join(SHOTS, `channels-${p.name}.png`) }).catch(() => {});
    await browser.close().catch(() => {});
  }
}

// ---- part 2: raw websockets --------------------------------------------------------------

function rawClient(label) {
  const ws = new WebSocket(WS_URL);
  const inbox = [];
  const waiters = [];
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    inbox.push(msg);
    waiters.splice(0).forEach((w) => w());
  };
  const opened = new Promise((res, rej) => {
    ws.onopen = res;
    ws.onerror = () => rej(new Error(`${label}: websocket error`));
  });
  const next = async (pred, ms = 5000) => {
    const deadline = Date.now() + ms;
    for (;;) {
      const i = inbox.findIndex(pred);
      if (i !== -1) return inbox.splice(i, 1)[0];
      const left = deadline - Date.now();
      if (left <= 0) throw new Error(`${label}: timed out waiting for a message`);
      await new Promise((res) => {
        waiters.push(res);
        setTimeout(res, left);
      });
    }
  };
  return {
    opened,
    next,
    send: (m) => ws.send(JSON.stringify(m)),
    close: () => ws.close(),
  };
}

async function rawPart() {
  const room = `full-${randomBytes(3).toString('hex')}`;
  const clients = [];
  try {
    for (let i = 0; i < 10; i++) {
      const c = rawClient(`p${i}`);
      await c.opened;
      c.send({ t: 'join', space: room, name: `P${i}`, password: '', muted: false, deafened: false, channel: i === 0 ? 'lobby' : 'team-2' });
      const w = await c.next((m) => m.t === 'welcome' || m.t === 'error');
      if (i === 0) {
        // The first one makes Team 2 (create_channel moves the maker in); the other nine join it by id.
        if (w.t !== 'welcome' || w.channels.length !== 1) throw new Error(`a new space should have only the Lobby: ${JSON.stringify(w)}`);
        c.send({ t: 'create_channel', name: 'Team 2' });
        const moved = await c.next((m) => m.t === 'moved' || m.t === 'error');
        if (moved.channel !== 'team-2') throw new Error(`Team 2 was not made as team-2: ${JSON.stringify(moved)}`);
      } else if (w.t !== 'welcome' || w.channel !== 'team-2') {
        throw new Error(`p${i} was not welcomed into team-2: ${JSON.stringify(w)}`);
      }
      clients.push(c);
    }
    check('10 raw clients fit in one channel', true);

    const eleventh = rawClient('p10');
    await eleventh.opened;
    eleventh.send({ t: 'join', space: room, name: 'P10', password: '', muted: false, deafened: false, channel: 'team-2' });
    const err = await eleventh.next((m) => m.t === 'welcome' || m.t === 'error');
    check('11th join into the full channel gets channel_full', err.t === 'error' && err.code === 'channel_full', JSON.stringify(err));

    // The same client can still enter the space through another channel, then bounce off on move.
    eleventh.send({ t: 'join', space: room, name: 'P10', password: '', muted: false, deafened: false, channel: 'lobby' });
    const w = await eleventh.next((m) => m.t === 'welcome' || m.t === 'error');
    check('11th client joins the lobby of the same space', w.t === 'welcome' && w.channel === 'lobby');
    const team2 = w.channels?.find((c) => c.id === 'team-2');
    check('snapshot shows team-2 with 10 people', team2?.peers.length === 10, `${team2?.peers.length}`);
    eleventh.send({ t: 'move', channel: 'team-2' });
    const moveErr = await eleventh.next((m) => m.t === 'error' || m.t === 'moved');
    check('move into the full channel gets channel_full', moveErr.t === 'error' && moveErr.code === 'channel_full', JSON.stringify(moveErr));

    // A slot frees up: the move now succeeds.
    clients[0].close();
    await eleventh.next((m) => m.t === 'space' && m.channels.find((c) => c.id === 'team-2').peers.length === 9);
    eleventh.send({ t: 'move', channel: 'team-2' });
    const ok = await eleventh.next((m) => m.t === 'error' || m.t === 'moved');
    check('move succeeds once someone leaves', ok.t === 'moved' && ok.channel === 'team-2', JSON.stringify(ok));
    eleventh.close();
  } finally {
    clients.forEach((c) => c.close());
  }
}

// ---- main ----------------------------------------------------------------------------------

async function main() {
  const res = await fetch(`${BASE_URL}/healthz`).catch((e) => {
    throw new Error(`Cannot reach Callout at ${BASE_URL} (${e.message})`);
  });
  if (!res.ok) throw new Error(`healthz: HTTP ${res.status}`);

  const parts = [['browsers', browserPart], ['raw websockets', rawPart]];
  for (const [label, fn] of parts) {
    try {
      await fn();
    } catch (e) {
      check(`${label} part ran to the end`, false, e.message);
    }
  }
  console.table(results);
  const failed = results.filter((r) => r.result === 'FAIL');
  if (failed.length) {
    console.error(`\nFAIL: ${failed.length} check(s) failed`);
    process.exit(1);
  }
  console.log('\nPASS: channels behave.');
  process.exit(0);
}

main().catch((e) => {
  console.error(`\nFAIL: ${e.message}`);
  process.exit(1);
});
