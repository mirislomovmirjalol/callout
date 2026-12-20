// Callout LAN e2e: two separate Chromium browsers on THIS machine join one space.
//
//   BASE_URL=http://127.0.0.1:8107 pnpm test:lan
//
// Asserts that the voice route between them is 'lan' (host/host over a private address or mDNS),
// and records how long the connection took (join click -> connectionState 'connected') and the
// delay estimate. It also reads the raw candidate-pair stats itself, so the check does not depend
// only on the app's own classifier.
//
// Env:
//   RUNS=3             repeat N times and print median / range
//   VARIANT=granted    granted  : microphone permission granted (what a real player has after clicking Allow)
//                      nopermission : no permission (Chrome hides host IPs behind mDNS .local names)
//                      rawflag  : permission + --disable-features=WebRtcHideLocalIpsWithMdns
//   SCENARIO=normal    normal   : untouched
//                      isolated : every remote host candidate is rewritten to an unreachable address, a rough
//                                 stand-in for club Wi-Fi client isolation (see README / report for what it can't model)
//   SERVER_RTT_MS=0    put a TCP proxy with this round-trip delay between the browsers and the signaling server, to
//                      see how setup time behaves when the server is far away (a tunnel is typically 40-100 ms)
//   PLAYBACK=native    native : volume 100 %, remote audio plays through the <audio> element
//                      boost  : volume 150 % for everyone, remote audio goes through WebAudio (GainNode)
//   JB_PROBE=1         after connecting, sample the jitter buffer for ~6 s (receiver.jitterBufferTarget read-back and
//                      getStats jitterBufferDelay / TargetDelay / MinimumDelay), per side
//   JB=default         force receiver.jitterBufferTarget to: default (leave the app's value), null, 0, 10, 20 ...
//   LAN_MATRIX=1       run every variant x scenario once and print one table (informational)
//
// The getUserMedia oscillator stub is kept (Chromium's fake capture device hangs on this Mac). The stub never
// asks Chrome for the microphone, so the candidate type is decided by the *permission grant* on the context,
// not by a live capture. Real Chrome behaves the same way for the grant (see report) but that is untested with a real mic.
import { chromium } from 'playwright';
import { randomBytes } from 'node:crypto';
import net from 'node:net';

const SERVER_URL = (process.env.BASE_URL || 'http://127.0.0.1:8080').replace(/\/$/, '');
const SERVER_RTT_MS = Number(process.env.SERVER_RTT_MS || 0);
let BASE_URL = SERVER_URL;

/** Delays every chunk by rtt/2 in each direction (order preserved). Only the upgrade/ws path matters for us. */
function delayProxy(target, rttMs) {
  const t = new URL(target);
  return new Promise((resolve) => {
    const server = net.createServer((client) => {
      const upstream = net.connect(Number(t.port || 80), t.hostname);
      const pipe = (from, to) => {
        from.on('data', (d) => setTimeout(() => to.writable && to.write(d), rttMs / 2));
        from.on('end', () => setTimeout(() => to.end(), rttMs / 2));
        from.on('error', () => to.destroy());
      };
      pipe(client, upstream);
      pipe(upstream, client);
    });
    server.listen(0, '127.0.0.1', () => resolve({ server, url: `http://127.0.0.1:${server.address().port}` }));
  });
}
const TIMEOUT_MS = 30_000;
const RUNS = Number(process.env.RUNS || 3);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- runs inside every page, before the app loads --------------------------------------------
function instrument({ scenario, opts }) {
  const t = { marks: {}, pcs: [], cands: [], remote: [] };
  window.__lan = t;
  const mark = (k) => {
    if (!(k in t.marks)) t.marks[k] = performance.now();
  };
  const unreachable = (sdpOrCand) =>
    sdpOrCand.replace(/(candidate:\S+ \d+ \w+ \d+ )(\S+)( \d+ typ host)/g, '$1192.0.2.55$3');

  document.addEventListener('click', () => mark('click'), true);

  const gum = navigator.mediaDevices.getUserMedia;
  navigator.mediaDevices.getUserMedia = async () => {
    if ('click' in t.marks) mark('gum_start'); // the lobby's own mic preview calls this before the click
    // Chromium's fake capture device hangs on some macOS setups; feed a generated tone as the mic instead.
    const ac = new AudioContext();
    const osc = ac.createOscillator();
    osc.frequency.value = 440;
    const g = ac.createGain();
    g.gain.value = 0.3;
    const d = ac.createMediaStreamDestination();
    osc.connect(g).connect(d);
    osc.start();
    if ('click' in t.marks) mark('gum_done');
    return d.stream;
  };
  void gum;

  const NativeWS = window.WebSocket;
  window.WebSocket = class extends NativeWS {
    constructor(...a) {
      super(...a);
      mark('ws_new');
      t.ws = this;
      this.addEventListener('open', () => mark('ws_open'));
      const send = this.send.bind(this);
      this.send = (d) => {
        if (typeof d === 'string' && d.includes('"t":"join"')) mark('join_sent');
        return send(d);
      };
      this.addEventListener('message', (e) => {
        if (typeof e.data === 'string' && e.data.includes('"t":"welcome"')) mark('welcome');
      });
    }
  };

  if (opts.volume) {
    localStorage.setItem('callout.settings.v2', JSON.stringify({ volumes: { Anna: opts.volume, Boris: opts.volume } }));
  }
  // Voice positions are on by default and two tabs on one machine count as one club (placed, not native): this test
  // is about the native and boosted paths, so it turns them off.
  localStorage.setItem('callout.features.v3', JSON.stringify({ positions: false }));
  if (opts.jb && opts.jb !== 'default' && window.RTCRtpReceiver) {
    const proto = RTCRtpReceiver.prototype;
    const d = Object.getOwnPropertyDescriptor(proto, 'jitterBufferTarget');
    if (d) {
      Object.defineProperty(proto, 'jitterBufferTarget', {
        configurable: true,
        get() { return d.get.call(this); },
        set(v) { d.set.call(this, opts.jb === 'null' ? null : Number(opts.jb)); },
      });
    }
  }

  const Native = window.RTCPeerConnection;
  window.RTCPeerConnection = class extends Native {
    constructor(...a) {
      super(...a);
      mark('pc_new');
      t.pcs.push(this);
      t.config = a[0] ? { ...a[0], iceServers: undefined } : null;
      this.addEventListener('icecandidate', (e) => {
        mark('first_candidate');
        if (e.candidate) {
          const c = e.candidate;
          t.cands.push({ at: performance.now(), type: c.type, address: c.address, proto: c.protocol, line: c.candidate });
        } else mark('gathering_done');
      });
      this.addEventListener('connectionstatechange', () => {
        if (this.connectionState === 'connected') mark('connected');
      });
      this.addEventListener('iceconnectionstatechange', () => {
        if (this.iceConnectionState === 'checking') mark('ice_checking');
        if (this.iceConnectionState === 'connected' || this.iceConnectionState === 'completed') mark('ice_connected');
      });
    }
    async setLocalDescription(d) {
      if (d && d.type === 'offer') mark('offer_set');
      return super.setLocalDescription(d);
    }
    async setRemoteDescription(d) {
      mark(d.type === 'offer' ? 'offer_received' : 'answer_received');
      if (scenario === 'isolated' && d.sdp) d = { type: d.type, sdp: unreachable(d.sdp) };
      return super.setRemoteDescription(d);
    }
    async addIceCandidate(c) {
      if (c && c.candidate) t.remote.push(c.candidate);
      if (scenario === 'isolated' && c && c.candidate) c = { ...(c.toJSON ? c.toJSON() : c), candidate: unreachable(c.candidate) };
      return super.addIceCandidate(c);
    }
  };
}

async function newPlayer(variant, scenario, name, space) {
  const opts = { volume: process.env.PLAYBACK === 'boost' ? 150 : 0, jb: process.env.JB || 'default' };
  const args = ['--autoplay-policy=no-user-gesture-required'];
  if (variant === 'rawflag') args.push('--disable-features=WebRtcHideLocalIpsWithMdns');
  const browser = await chromium.launch({ headless: true, args });
  const ctx = await browser.newContext({
    permissions: variant === 'nopermission' ? [] : ['microphone'],
    viewport: { width: 1000, height: 700 },
  });
  await ctx.addInitScript(instrument, { scenario, opts });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log(`[${name}] page error: ${e.message}`));
  await page.goto(`${BASE_URL}/r/${space}`, { waitUntil: 'domcontentloaded' });
  const input = page.locator('#nickname');
  await input.waitFor({ state: 'visible', timeout: 10_000 });
  await input.fill(name);
  return { browser, page, name };
}

const peers = (page) => page.evaluate(() => (window.__callout?.peers ? window.__callout.peers() : null)).catch(() => null);

/** Raw candidate pair stats, read straight from the browser. */
const rawRoute = (page) =>
  page.evaluate(async () => {
    const pc = window.__lan.pcs.find((p) => p.connectionState === 'connected') ?? window.__lan.pcs[0];
    if (!pc) return null;
    const rep = await pc.getStats();
    const all = [];
    rep.forEach((v) => all.push(v));
    const byId = new Map(all.map((s) => [s.id, s]));
    const transport = all.find((s) => s.type === 'transport' && s.selectedCandidatePairId);
    const pair = byId.get(transport?.selectedCandidatePairId);
    if (!pair) return null;
    const pick = (c) => c && { type: c.candidateType, address: c.address ?? c.ip ?? null, protocol: c.protocol, network: c.networkType ?? null, relayProtocol: c.relayProtocol ?? null }; 
    return { local: pick(byId.get(pair.localCandidateId)), remote: pick(byId.get(pair.remoteCandidateId)), rtt: pair.currentRoundTripTime };
  });

async function once(variant, scenario) {
  const space = `lan-${randomBytes(3).toString('hex')}`;
  const a = await newPlayer(variant, scenario, 'Anna', space);
  const b = await newPlayer(variant, scenario, 'Boris', space);
  const out = { variant, scenario };
  try {
    const join = (p) => p.page.getByRole('button', { name: /^join$/i }).first();
    await join(a).click();
    // Let Anna be fully in the room first: Boris (second) is the offerer, and his click time is the clock start.
    const deadline = Date.now() + TIMEOUT_MS;
    while (Date.now() < deadline && (await a.page.evaluate(() => window.__callout?.channel?.() ?? '')) === '') await sleep(50);
    await join(b).click();

    let last = null;
    while (Date.now() < deadline) {
      last = await Promise.all([peers(a.page), peers(b.page)]);
      const ok = last.every((p) => Array.isArray(p) && p.length === 1 && p[0].connectionState === 'connected' && p[0].type && p[0].delayMs !== null);
      if (ok) break;
      await sleep(250);
    }
    const [pa, pb] = last;
    const connected = [pa, pb].every((p) => Array.isArray(p) && p[0]?.connectionState === 'connected');
    out.connected = connected;
    if (!connected) {
      out.failure = 'did not connect within 30 s';
      out.marks = await b.page.evaluate(() => window.__lan.marks);
      return out;
    }
    out.type = pb[0].type;
    out.typeAnna = pa[0].type;
    out.delayMs = pb[0].delayMs;
    out.outputMs = pb[0].outputMs;
    out.playout = pb[0].playout;
    out.ping = pb[0].ping;
    out.raw = await rawRoute(b.page);
    const mk = await b.page.evaluate(() => window.__lan.marks);
    const mkA = await a.page.evaluate(() => window.__lan.marks);
    out.marks = mk;
    out.marksA = mkA;
    const c = mk.click;
    out.t = {
      toConnected: Math.round(mk.connected - c),
      audioReady: Math.round(mk.gum_done - c),
      wsOpen: Math.round(mk.ws_open - c),
      joinSent: Math.round(mk.join_sent - c),
      welcome: Math.round(mk.welcome - c),
      offer: Math.round(mk.offer_set - c),
      firstCand: Math.round(mk.first_candidate - c),
      iceConnected: Math.round(mk.ice_connected - c),
    };
    if (scenario === 'normal' && !process.env.PLAYBACK) {
      // Playout path: native <audio> by default, WebAudio only while boosted above 100 %, and back again.
      const els = () => b.page.evaluate(() => [...document.querySelectorAll('audio')].map((x) => ({ paused: x.paused, muted: x.muted, volume: Math.round(x.volume * 100) / 100 })));
      const native = await els();
      const row = b.page.getByRole('button', { name: /Anna/ }).first();
      await row.click();
      const slider = b.page.getByRole('slider').first();
      await slider.focus();
      await b.page.keyboard.press('End');
      await sleep(400);
      const boosted = await els();
      const label = await b.page.getByText('Boost adds delay').isVisible();
      await b.page.keyboard.press('Home');
      for (let i = 0; i < 20; i++) await b.page.keyboard.press('ArrowRight'); // 0 -> 100 in steps of 5
      await sleep(400);
      const back = await els();
      out.playoutCheck = { native, boosted, label, back };
    }
    if (process.env.JB_PROBE) {
      const snap = (page) =>
        page.evaluate(async () => {
          const pc = window.__lan.pcs[0];
          const rcv = pc.getReceivers().find((r) => r.track.kind === 'audio');
          const rep = await pc.getStats();
          let ib;
          rep.forEach((v) => v.type === 'inbound-rtp' && v.kind === 'audio' && (ib = v));
          return { target: rcv.jitterBufferTarget ?? null, hint: rcv.playoutDelayHint ?? null, d: ib.jitterBufferDelay, n: ib.jitterBufferEmittedCount, td: ib.jitterBufferTargetDelay, md: ib.jitterBufferMinimumDelay, jitter: ib.jitter };
        });
      if (process.env.JB_EVAL) {
        // experiment hook: run a snippet against every audio receiver (variable r) shortly after connecting
        for (const pg of [a.page, b.page]) await pg.evaluate(async (code) => { const r = window.__lan.pcs[0].getReceivers().find((x) => x.track.kind === 'audio'); await new Function('r', 'sleep', `return (async()=>{${code}})()`)(r, (ms) => new Promise((f) => setTimeout(f, ms))); }, process.env.JB_EVAL);
      }
      await sleep(2000);
      const s1 = await Promise.all([snap(a.page), snap(b.page)]);
      await sleep(5000);
      const s2 = await Promise.all([snap(a.page), snap(b.page)]);
      const avg = (x, y, k) => (y[k] !== undefined && x[k] !== undefined && y.n > x.n ? Math.round(((y[k] - x[k]) / (y.n - x.n)) * 10000) / 10 : null);
      out.jb = s1.map((x, i) => ({ readBack: s2[i].target, hint: s2[i].hint, bufferMs: avg(x, s2[i], 'd'), targetMs: avg(x, s2[i], 'td'), minMs: avg(x, s2[i], 'md'), jitterMs: Math.round((s2[i].jitter ?? 0) * 10000) / 10 }));
    }
    if (scenario === 'normal' && !process.env.NO_RESTART) {
      // Ask Boris (the offerer) to restart ICE the way a failing link would, and check the LAN path wins again.
      const bId = (await peers(a.page))[0].id;
      const ufrag = () => b.page.evaluate(() => /a=ice-ufrag:(\S+)/.exec(window.__lan.pcs[0].localDescription.sdp)?.[1]);
      const before = await ufrag();
      const t0 = Date.now();
      await a.page.evaluate((to) => window.__lan.ws.send(JSON.stringify({ t: 'signal', to, data: { restart: true, gen: 1 } })), bId);
      let after = before;
      while (Date.now() < t0 + 10_000 && after === before) {
        await sleep(25);
        after = await ufrag();
      }
      let state = null;
      while (Date.now() < t0 + 10_000) {
        state = await b.page.evaluate(() => window.__lan.pcs[0].connectionState + '/' + window.__lan.pcs[0].iceConnectionState);
        if (after !== before && /^connected\/(connected|completed)$/.test(state)) break;
        await sleep(25);
      }
      const restartMs = Date.now() - t0;
      await sleep(300); // let the stats poll pick up the new pair
      out.restart = { restarted: after !== before, ms: restartMs, state, route: (await peers(b.page))?.[0]?.type, raw: await rawRoute(b.page) };
    }
    out.localCands = (await b.page.evaluate(() => window.__lan.cands.map((x) => `${x.type}:${x.address}`)));
  } finally {
    await a.browser.close().catch(() => {});
    await b.browser.close().catch(() => {});
  }
  return out;
}

const median = (xs) => {
  const s = [...xs].sort((x, y) => x - y);
  return s.length ? s[Math.floor(s.length / 2)] : NaN;
};

async function main() {
  try {
    const res = await fetch(`${SERVER_URL}/healthz`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
  } catch (e) {
    throw new Error(`Cannot reach Callout at ${BASE_URL} (${e.message}).`);
  }

  if (SERVER_RTT_MS > 0) {
    const proxy = await delayProxy(SERVER_URL, SERVER_RTT_MS);
    BASE_URL = proxy.url;
    console.log(`signaling server behind a ${SERVER_RTT_MS} ms round-trip delay proxy`);
  }

  if (process.env.LAN_MATRIX) {
    const rows = [];
    for (const scenario of ['normal', 'isolated'])
      for (const variant of ['granted', 'nopermission', 'rawflag']) {
        const r = await once(variant, scenario);
        rows.push({
          variant,
          scenario,
          route: r.type ?? 'FAILED',
          pair: r.raw ? `${r.raw.local.type}/${r.raw.remote.type}` : '-',
          localAddr: r.raw?.local.address ?? '-',
          remoteAddr: r.raw?.remote.address ?? '-',
          toConnectedMs: r.t?.toConnected ?? '-',
          delayMs: r.delayMs ?? '-',
        });
      }
    console.table(rows);
    process.exit(0);
  }

  const variant = process.env.VARIANT || 'granted';
  const scenario = process.env.SCENARIO || 'normal';
  const results = [];
  for (let i = 0; i < RUNS; i++) {
    const r = await once(variant, scenario);
    results.push(r);
    console.log(`run ${i + 1}/${RUNS}: ${r.connected ? `${r.type} in ${r.t.toConnected} ms, delay ${r.delayMs} ms` : 'FAILED ' + r.failure}`);
  }

  console.table(
    results.map((r, i) => ({
      run: i + 1,
      route: r.type ?? 'FAILED',
      pair: r.raw ? `${r.raw.local.type}/${r.raw.remote.type}` : '-',
      local: r.raw?.local.address ?? '-',
      remote: r.raw?.remote.address ?? '-',
      'audio ready': r.t?.audioReady,
      'ws open': r.t?.wsOpen,
      'join sent': r.t?.joinSent,
      welcome: r.t?.welcome,
      offer: r.t?.offer,
      'to connected (ms)': r.t?.toConnected,
      'delay (ms)': r.delayMs,
    })),
  );
  const ok = results.filter((r) => r.connected);
  if (ok.length) {
    const tc = ok.map((r) => r.t.toConnected);
    const dl = ok.map((r) => r.delayMs);
    console.log(
      `\nvariant=${variant} scenario=${scenario}  time-to-connected: median ${median(tc)} ms (min ${Math.min(...tc)}, max ${Math.max(...tc)})  delay: median ${median(dl)} ms (min ${Math.min(...dl)}, max ${Math.max(...dl)})`,
    );
    if (ok[0].restart) {
      const rs = ok.map((r) => r.restart.ms);
      console.log(`ICE restart: route after = ${[...new Set(ok.map((r) => r.restart.route))].join(',')}, restart-to-connected median ${median(rs)} ms (min ${Math.min(...rs)}, max ${Math.max(...rs)}; includes the 25 ms poll)`);
    }
    if (ok[0].jb) {
      console.log(`playback=${process.env.PLAYBACK || 'native'} jb=${process.env.JB || 'default'}  (both sides, avg over a 5 s window)`);
      console.table(ok.flatMap((r, i) => r.jb.map((j, side) => ({ run: i + 1, side: side ? 'Boris' : 'Anna', ...j, app_delayMs: r.delayMs, outputMs: r.outputMs, playout: r.playout }))));
    }
    console.log(`first run local candidates: ${ok[0].localCands.join(', ')}`);
  }

  const failures = [];
  if (scenario === 'normal') {
    for (const [i, r] of results.entries()) {
      if (!r.connected) failures.push(`run ${i + 1}: did not connect`);
      else {
        if (r.type !== 'lan') failures.push(`run ${i + 1}: app route is '${r.type}', expected 'lan' (raw pair ${r.raw?.local.type}/${r.raw?.remote.type} ${r.raw?.local.address} -> ${r.raw?.remote.address})`);
        if (r.typeAnna !== 'lan') failures.push(`run ${i + 1}: the other side reports '${r.typeAnna}', expected 'lan'`);
        const okTypes = r.raw && ['host', 'prflx'].includes(r.raw.local.type) && ['host', 'prflx'].includes(r.raw.remote.type);
        if (!okTypes) failures.push(`run ${i + 1}: raw selected pair is not host/prflx on both ends`);
        if (r.delayMs === null) failures.push(`run ${i + 1}: no delay estimate`);
        const pc = r.playoutCheck;
        if (pc) {
          const e0 = pc.native[0], e1 = pc.boosted[0], e2 = pc.back[0];
          if (!(pc.native.length === 1 && !e0.paused && !e0.muted && e0.volume === 1)) failures.push(`run ${i + 1}: default playout is not an unmuted native <audio>: ${JSON.stringify(pc.native)}`);
          if (!(e1 && e1.muted && pc.label)) failures.push(`run ${i + 1}: above 100 % the element should be muted (WebAudio boost) and show the label: ${JSON.stringify(pc.boosted)} label=${pc.label}`);
          if (!(e2 && !e2.paused && !e2.muted && e2.volume === 1)) failures.push(`run ${i + 1}: back at 100 % playout did not return to native: ${JSON.stringify(pc.back)}`);
        }
        if (r.restart && !(r.restart.restarted && r.restart.route === 'lan')) failures.push(`run ${i + 1}: after an ICE restart: restarted=${r.restart.restarted} route=${r.restart.route} state=${r.restart.state}`);
      }
    }
  } else if (!ok.length) failures.push('isolated scenario did not connect at all');
  if (failures.length) {
    console.error('\nFAIL:\n  ' + failures.join('\n  '));
    process.exit(1);
  }
  console.log(scenario === 'normal' ? '\nPASS: route is LAN.' : '\nDONE (informational).');
  process.exit(0);
}

main().catch((e) => {
  console.error(`\nFAIL: ${e.message}`);
  process.exit(1);
});
