//! Time-domain pitch shifter: two read taps sweep a delay line, cross-faded by a raised cosine, and every time a
//! tap is silent it is moved to the spot whose waveform best lines up with the other tap (the splice of WSOLA
//! and PSOLA). On voiced speech that makes the splices land on the same phase of the pitch cycle, so there is no
//! beating, and it adds a fixed, small delay instead of the 40 to 100 ms a frequency-domain shifter needs.
//!
//! A ratio below 1 lowers pitch and the vocal tract formants together (a bigger voice), above 1 raises both.
//!
//! Delay: the taps sit `dc` samples behind the input on average (9.2 ms at 48 kHz) and never more than
//! `max_delay()` (18.4 ms). A short window with a wide search range beat a long window with a narrow one in the
//! `explore_splice_settings` test: on a 100 Hz voice a cycle is 480 samples, so the search must reach 280.
use crate::math::{self, TAU};

const DL: usize = 4096;
const MASK: usize = DL - 1;

pub struct Shifter {
    dl: [f32; DL],
    w: usize,
    /// +1: delay grows (pitch down); -1: delay shrinks (pitch up).
    dir: f32,
    /// Phase advance per sample, |1 - ratio| / wlen.
    inc: f32,
    /// Length of one cross-fade window, in samples of delay.
    wlen: f32,
    /// Mean delay.
    dc: f32,
    /// How far a tap may be moved to find a better splice.
    srad: i32,
    /// How many past samples are compared.
    clen: i32,
    phase: [f32; 2],
    off: [f32; 2],
}

impl Shifter {
    pub const fn new() -> Self {
        Shifter {
            dl: [0.0; DL],
            w: 0,
            dir: 0.0,
            inc: 0.0,
            wlen: 0.0,
            dc: 0.0,
            srad: 0,
            clen: 0,
            phase: [0.0, 0.0],
            off: [0.0, 0.0],
        }
    }

    /// Sets the geometry for a sample rate (everything starts at zero so the static lives in zeroed memory, not
    /// in the .wasm file). Call `set_ratio` after.
    pub fn configure(&mut self, fs: f32) {
        let s = (fs / 48_000.0).clamp(0.25, 2.0);
        self.wlen = 320.0 * s;
        self.srad = (280.0 * s) as i32;
        self.clen = (320.0 * s) as i32;
        self.dc = self.wlen * 0.5 + self.srad as f32 + 3.0;
    }

    /// For experiments: window length, search radius and comparison length, in samples.
    pub fn configure_custom(&mut self, wlen: f32, srad: i32, clen: i32) {
        self.wlen = wlen;
        self.srad = srad;
        self.clen = clen;
        self.dc = wlen * 0.5 + srad as f32 + 3.0;
    }

    pub fn set_ratio(&mut self, ratio: f32) {
        let r = ratio.clamp(0.4, 2.5);
        self.dir = if r < 1.0 { 1.0 } else { -1.0 };
        self.inc = (if r < 1.0 { 1.0 - r } else { r - 1.0 }) / self.wlen;
        self.phase = [0.0, 0.5];
        self.off = [0.0, 0.0];
    }

    /// Mean added delay in samples.
    pub fn delay(&self) -> f32 {
        self.dc
    }

    /// Largest added delay in samples.
    pub fn max_delay(&self) -> f32 {
        self.dc + self.wlen * 0.5 + self.srad as f32
    }

    /// Keeps the delay line warm while this shifter is not producing sound.
    #[inline]
    pub fn feed(&mut self, x: f32) {
        self.dl[self.w & MASK] = x;
        self.w = self.w.wrapping_add(1);
    }

    #[inline]
    fn at(&self, back: usize) -> f32 {
        // back = 0 is the newest sample.
        self.dl[self.w.wrapping_sub(1).wrapping_sub(back) & MASK]
    }

    /// The input at a fractional delay (cubic interpolation). `d` must be at least 2.
    #[inline]
    fn read(&self, d: f32) -> f32 {
        let d = d.clamp(2.0, (DL - 8) as f32);
        let di = d as usize;
        let t = 1.0 - (d - di as f32);
        // Samples at delays di+1 (older), di, di-1, di-2 (newer) are y[-1], y0, y1, y2 around the point.
        let ym1 = self.at(di + 2);
        let y0 = self.at(di + 1);
        let y1 = self.at(di);
        let y2 = self.at(di.saturating_sub(1));
        let c1 = 0.5 * (y1 - ym1);
        let c2 = ym1 - 2.5 * y0 + 2.0 * y1 - 0.5 * y2;
        let c3 = 0.5 * (y2 - ym1) + 1.5 * (y0 - y1);
        ((c3 * t + c2) * t + c1) * t + y0
    }

    #[inline]
    fn weight(phase: f32) -> f32 {
        0.5 - 0.5 * math::cos(TAU * phase)
    }

    #[inline]
    fn delay_of(&self, i: usize) -> f32 {
        self.dc + self.off[i] + self.dir * (self.phase[i] - 0.5) * self.wlen
    }

    /// Normalised correlation of the `clen` samples before delay `a` with those before delay `b`.
    fn score(&self, a: i32, b: i32) -> f32 {
        let (mut dot, mut ea, mut eb) = (0.0f32, 1e-9f32, 1e-9f32);
        let mut k = 0;
        while k < self.clen {
            let x = self.at((a + k) as usize);
            let y = self.at((b + k) as usize);
            dot += x * y;
            ea += x * x;
            eb += y * y;
            k += 2;
        }
        dot * math::sqrt(1.0 / (ea * eb))
    }

    /// Tap `i` has just wrapped (its weight is zero). Move it to the delay that matches tap `1 - i` best.
    fn realign(&mut self, i: usize) {
        let j = 1 - i;
        let nominal = self.dc + self.dir * (self.phase[i] - 0.5) * self.wlen;
        let centre = (nominal + 0.5) as i32;
        let reference = (self.delay_of(j) + 0.5) as i32;
        let lo = (centre - self.srad).max(3);
        let hi = centre + self.srad;
        let mut best = centre.clamp(lo, hi);
        let mut best_score = -2.0f32;
        let mut c = lo;
        // Coarse pass in steps of two, then look at the neighbours of the winner.
        while c <= hi {
            let s = self.score(c, reference) - 0.02 * ((c - centre).abs() as f32) / (self.srad as f32);
            if s > best_score {
                best_score = s;
                best = c;
            }
            c += 2;
        }
        for c in [best - 1, best + 1] {
            if c >= lo && c <= hi {
                let s = self.score(c, reference) - 0.02 * ((c - centre).abs() as f32) / (self.srad as f32);
                if s > best_score {
                    best_score = s;
                    best = c;
                }
            }
        }
        // Silence or noise gives no usable match: stay at the nominal spot.
        if best_score < 0.1 {
            best = centre.clamp(lo, hi);
        }
        self.off[i] = best as f32 - nominal;
    }

    /// One sample in, one shifted sample out.
    #[inline]
    pub fn tick(&mut self, x: f32) -> f32 {
        self.feed(x);
        let w0 = Self::weight(self.phase[0]);
        let y = w0 * self.read(self.delay_of(0)) + (1.0 - w0) * self.read(self.delay_of(1));
        for i in 0..2 {
            self.phase[i] += self.inc;
            if self.phase[i] >= 1.0 {
                self.phase[i] -= 1.0;
                self.realign(i);
            }
        }
        y
    }
}
