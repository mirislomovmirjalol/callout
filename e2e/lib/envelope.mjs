// Lines up two loudness envelopes that were logged against the same wall clock.

export function median(values) {
  const s = [...values].sort((a, b) => a - b);
  return s.length ? s[s.length >> 1] : NaN;
}

/** One value per millisecond of wall clock. `clock` holds [Date.now(), sample index] pairs at 48 kHz. */
function onWallClock({ env, clock }) {
  // Audio threads run in bursts, so a block can only be stamped late, never early. The median is stable
  // and biases both ends equally.
  const first = clock[0][1];
  const origin = median(clock.map(([wall, n]) => wall - (n - first) / 48));
  return { origin, env };
}

/** Shift in ms that best maps `mic` onto `ear`, plus the correlation there (1 = identical). */
export function envelopeDelay(mic, ear) {
  const a = onWallClock(mic);
  const b = onWallClock(ear);
  const log = (v) => Math.max(-60, 20 * Math.log10(v + 1e-6));
  const x = a.env.map(log);
  const y = b.env.map(log);
  const offset = b.origin - a.origin;
  let best = { match: -1, delayMs: NaN };
  for (let lag = -20; lag <= 400; lag++) {
    let n = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0;
    for (let i = 0; i < x.length; i++) {
      const j = Math.round(i + lag - offset);
      if (j < 0 || j >= y.length) continue;
      n++; sx += x[i]; sy += y[j]; sxx += x[i] * x[i]; syy += y[j] * y[j]; sxy += x[i] * y[j];
    }
    if (n < 2000) continue;
    const match = (n * sxy - sx * sy) / Math.sqrt((n * sxx - sx * sx) * (n * syy - sy * sy));
    if (match > best.match) best = { match, delayMs: lag };
  }
  return { delayMs: best.delayMs, match: Math.round(best.match * 1000) / 1000 };
}
