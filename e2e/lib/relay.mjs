// A UDP relay between two browsers on this machine, so a test can give the call a bad network.
//
// Each page only ever learns the relay's address for the other page: the page's addIceCandidate is wrapped
// (latency.mjs does it in its init script) so every remote candidate goes through `candidate()` here, which keeps
// one UDP IPv4 host candidate per side and rewrites it to point at the relay. ICE, DTLS and SRTP still run end to end; the
// relay only moves packets, after a random delay of 0..jitterMs each.
//
//   const relay = await createRelay({ jitterMs: 25, reorder: false })
//   await context.exposeBinding('__relayCandidate', (_src, line) => relay.candidate('a', line))
//   ...
//   relay.report() -> per direction: RTP packets seen, the gaps between them as they arrived, and what was added
//   relay.close()
//
// jitterMs  each packet waits a uniform random 0..jitterMs before it is sent on
// reorder   false: a packet never overtakes the one before it (it waits for it); true: every packet is delayed on
//           its own, so packets can arrive out of order
import dgram from 'node:dgram';

const now = () => Number(process.hrtime.bigint()) / 1e6;

function percentile(sorted, q) {
  if (!sorted.length) return null;
  return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
}

/** RTP (not RTCP, STUN or DTLS): version 2 and a payload type outside RTCP's 192..223. SRTP leaves this header readable. */
function rtpHeader(buf) {
  if (buf.length < 12 || buf[0] >> 6 !== 2) return null;
  const pt = buf[1] & 0x7f;
  if (pt >= 64 && pt <= 95) return null;
  return { seq: buf.readUInt16BE(2), ts: buf.readUInt32BE(4), size: buf.length };
}

export async function createRelay({ jitterMs = 0, reorder = false } = {}) {
  const open = () =>
    new Promise((resolve) => {
      const s = dgram.createSocket('udp4');
      s.bind(0, '0.0.0.0', () => resolve(s));
    });
  // `toward[x]` is what page x talks to; packets that arrive there leave from the other socket toward the other page.
  const toward = { a: await open(), b: await open() };
  const real = { a: null, b: null };
  const stats = { a: [], b: [] };
  const last = { a: 0, b: 0 };
  const other = { a: 'b', b: 'a' };
  const pending = new Set();
  let closed = false;

  for (const from of ['a', 'b']) {
    toward[from].on('message', (msg, rinfo) => {
      const to = other[from];
      // The first packets can come from a page's other sockets (other interfaces); only the candidate it kept counts.
      if (!real[to] || !real[from] || rinfo.port !== real[from].port) return;
      const t = now();
      const rtp = rtpHeader(msg);
      const wait = jitterMs > 0 ? Math.random() * jitterMs : 0;
      let at = t + wait;
      if (!reorder) at = Math.max(at, last[from]);
      last[from] = at;
      if (rtp) stats[from].push({ t, ...rtp, added: at - t });
      const send = () => {
        if (!closed) toward[to].send(msg, real[to].port, real[to].address);
      };
      if (at - t < 0.05) return send();
      const timer = setTimeout(() => {
        pending.delete(timer);
        send();
      }, at - t);
      pending.add(timer);
    });
  }

  return {
    /**
     * Page `side` ('a' or 'b') was handed one of the other page's candidates. Returns the line to give the
     * browser instead, or null to drop it. Only one UDP IPv4 host candidate per page is used.
     */
    candidate(side, line) {
      const m = /^(a=)?candidate:(\S+) (\d+) (udp) (\d+) (\d+\.\d+\.\d+\.\d+) (\d+) typ host/i.exec(line);
      if (!m) return null;
      const from = other[side];
      const address = m[6];
      const port = Number(m[7]);
      if (real[from] && (real[from].address !== address || real[from].port !== port)) return null;
      real[from] = { address, port };
      // Page `side` must send to the socket that forwards to `from`: that is toward[side].
      return line.replace(`${address} ${port} typ host`, `${address} ${toward[side].address().port} typ host`);
    },
    /** Per direction ('a' means packets from page a): arrival gaps of RTP packets and the delay the relay added. */
    report() {
      const out = {};
      for (const from of ['a', 'b']) {
        const rows = stats[from];
        if (rows.length < 3) continue;
        const gaps = [];
        for (let i = 1; i < rows.length; i++) gaps.push(rows[i].t - rows[i - 1].t);
        gaps.sort((x, y) => x - y);
        const added = rows.map((r) => r.added).sort((x, y) => x - y);
        // How late each packet was compared with a perfectly even sender at its RTP clock (min = 0).
        const late = rows.map((r) => r.t - (r.ts - rows[0].ts) / 48);
        const min = Math.min(...late);
        const lateness = late.map((x) => x - min).sort((x, y) => x - y);
        out[from] = {
          packets: rows.length,
          gapP10: +percentile(gaps, 0.1).toFixed(2),
          gapP50: +percentile(gaps, 0.5).toFixed(2),
          gapP90: +percentile(gaps, 0.9).toFixed(2),
          burstPct: Math.round((gaps.filter((g) => g < 3).length / gaps.length) * 1000) / 10,
          sendLateP50: +percentile(lateness, 0.5).toFixed(1),
          sendLateP95: +percentile(lateness, 0.95).toFixed(1),
          sendLateMax: +lateness[lateness.length - 1].toFixed(1),
          addedP50: +percentile(added, 0.5).toFixed(1),
          addedMax: +added[added.length - 1].toFixed(1),
        };
      }
      return out;
    },
    /** The logged RTP packets from page `from`: arrival time (ms), seq, RTP timestamp, size, delay added. */
    packets(from) {
      return stats[from];
    },
    /** Forget what was logged so far (call it when the measured window starts). */
    reset() {
      stats.a = [];
      stats.b = [];
    },
    close() {
      // Packets still waiting for their delay are dropped with the sockets.
      closed = true;
      for (const timer of pending) clearTimeout(timer);
      toward.a.close();
      toward.b.close();
    },
  };
}
