//! Voices that put you in a place: Stadium (9), Ghost (12).
//!
//!   9 Stadium  presence EQ, gentle compression, slapback echoes at 90 and 135 ms (low-passed, repeating) and a
//!              1.5 s diffuse tail well under the dry voice. The direct sound has no delay.
//!  12 Ghost    quiet high-passed dry voice with some air, a long dark tail (2.4 s) that floats through a slow
//!              wobbling chorus. The direct sound has no delay.
//!
//! Delay lines are fixed power-of-two arrays addressed with a mask, lengths are chosen for 48 kHz and scaled
//! (and clamped to the buffer) in `configure`. Everything is zero in `new`.
use crate::math::{self, flush, soft, Biquad, TAU};

/// Fast 2^x for x <= 0, only used in `configure`.
fn exp2_neg(x: f32) -> f32 {
    let x = x.clamp(-100.0, 0.0);
    let n = x as i32; // truncates toward zero
    let f = x - n as f32; // (-1, 0]
    let p = 1.0 + f * (0.693_147_2 + f * (0.240_226_5 + f * (0.055_504_1 + f * (0.009_618_1 + f * 0.001_333_4))));
    p * f32::from_bits(((n + 127) as u32) << 23)
}

/// A one-pole low-pass coefficient for `hz`.
fn lp_coef(fs: f32, hz: f32) -> f32 {
    let x = TAU * hz / fs;
    x / (1.0 + x)
}

/// Freeverb-like reverb: `C` parallel damped combs, then two series allpasses, all in one shared buffer.
struct Verb<const C: usize, const N: usize> {
    buf: [f32; N],
    cbase: [usize; C],
    clen: [usize; C],
    cpos: [usize; C],
    cg: [f32; C],
    cin: [f32; C],
    cfilt: [f32; C],
    abase: [usize; 2],
    alen: [usize; 2],
    apos: [usize; 2],
    damp: f32,
    norm: f32,
}

impl<const C: usize, const N: usize> Verb<C, N> {
    const fn new() -> Self {
        Verb {
            buf: [0.0; N],
            cbase: [0; C],
            clen: [0; C],
            cpos: [0; C],
            cg: [0.0; C],
            cin: [0.0; C],
            cfilt: [0.0; C],
            abase: [0; 2],
            alen: [0; 2],
            apos: [0; 2],
            damp: 0.0,
            norm: 0.0,
        }
    }

    /// `combs` and `aps` are lengths at 48 kHz, `t60` the decay time in seconds, `damp` 0..1 (higher is darker).
    fn configure(&mut self, fs: f32, combs: &[u32; C], aps: &[u32; 2], t60: f32, damp: f32) {
        let mut total = 0.0f32;
        for &l in combs.iter().chain(aps.iter()) {
            total += l as f32;
        }
        let s = (fs / 48_000.0).min((N as f32 - 8.0 * (C as f32 + 2.0)) / total);
        let mut at = 0usize;
        for i in 0..C {
            let l = ((combs[i] as f32 * s) as usize).max(2);
            self.cbase[i] = at;
            self.clen[i] = l;
            at += l;
            let g = exp2_neg(-9.965_784 * l as f32 / (fs * t60));
            self.cg[i] = g;
            self.cin[i] = math::sqrt(1.0 - g * g);
        }
        for i in 0..2 {
            let l = ((aps[i] as f32 * s) as usize).max(2);
            self.abase[i] = at;
            self.alen[i] = l;
            at += l;
        }
        self.damp = damp;
        self.norm = 1.0 / math::sqrt(C as f32);
    }

    fn reset(&mut self) {
        self.buf.fill(0.0);
        self.cpos = [0; C];
        self.apos = [0; 2];
        self.cfilt = [0.0; C];
    }

    #[inline]
    fn tick(&mut self, x: f32) -> f32 {
        let m = N - 1;
        let mut sum = 0.0;
        for i in 0..C {
            let p = self.cpos[i];
            let idx = (self.cbase[i] + p) & m;
            let y = self.buf[idx];
            self.cfilt[i] = flush(y + (self.cfilt[i] - y) * self.damp);
            self.buf[idx] = flush(x * self.cin[i] + self.cfilt[i] * self.cg[i]);
            self.cpos[i] = if p + 1 >= self.clen[i] { 0 } else { p + 1 };
            sum += y;
        }
        let mut v = sum * self.norm;
        for i in 0..2 {
            let p = self.apos[i];
            let idx = (self.abase[i] + p) & m;
            let b = self.buf[idx];
            self.buf[idx] = flush(v + b * 0.5);
            v = b - v;
            self.apos[i] = if p + 1 >= self.alen[i] { 0 } else { p + 1 };
        }
        v
    }
}

const ECHO: usize = 16_384;

pub struct Stadium {
    hp: Biquad,
    env: f32,
    gain: f32,
    rel: f32,
    att: f32,
    grel: f32,
    echo: [f32; ECHO],
    epos: usize,
    l1: usize,
    l2: usize,
    elp: f32,
    ecoef: f32,
    verb: Verb<4, 16_384>,
}

impl Stadium {
    pub const fn new() -> Self {
        Stadium {
            hp: Biquad::new(),
            env: 0.0,
            gain: 0.0,
            rel: 0.0,
            att: 0.0,
            grel: 0.0,
            echo: [0.0; ECHO],
            epos: 0,
            l1: 0,
            l2: 0,
            elp: 0.0,
            ecoef: 0.0,
            verb: Verb::new(),
        }
    }

    pub fn configure(&mut self, fs: f32) {
        self.hp = Biquad::butter(fs, 2_200.0, true);
        self.rel = 1.0 - 1.0 / (0.25 * fs);
        self.att = (1.0 / (0.004 * fs)).min(1.0);
        self.grel = 1.0 / (0.18 * fs);
        let l2 = ((0.135 * fs) as usize).min(ECHO - 8);
        self.l2 = l2.max(2);
        self.l1 = (l2 * 2 / 3).max(1);
        self.ecoef = lp_coef(fs, 2_800.0);
        self.verb.configure(fs, &[1687, 1601, 1491, 1422], &[556, 441], 1.5, 0.3);
        self.gain = 1.0;
    }

    pub fn reset(&mut self) {
        self.hp.clear();
        self.env = 0.0;
        self.gain = 1.0;
        self.echo.fill(0.0);
        self.epos = 0;
        self.elp = 0.0;
        self.verb.reset();
    }

    pub fn run(&mut self, src: &[f32], dst: &mut [f32]) {
        let m = ECHO - 1;
        for (x, y) in src.iter().zip(dst.iter_mut()) {
            let x = math::clean(*x);
            // Presence: a little of the high band on top.
            let v = x + 0.4 * self.hp.tick(x);
            // Gentle 2:1 compression above 0.25 with a past-only envelope, so nothing is delayed.
            let a = if v < 0.0 { -v } else { v };
            self.env = flush(if a > self.env { self.env + (a - self.env) * self.att } else { self.env * self.rel });
            let target = if self.env > 0.25 { math::sqrt(0.25 / self.env) } else { 1.0 };
            if target < self.gain {
                self.gain += (target - self.gain) * self.att;
            } else {
                self.gain = (self.gain + self.grel).min(target);
            }
            let d = v * self.gain;
            // Slapbacks: taps at 90 and 135 ms, the 135 ms one feeds back through a low-pass.
            let e1 = self.echo[self.epos.wrapping_sub(self.l1) & m];
            let e2 = self.echo[self.epos.wrapping_sub(self.l2) & m];
            self.elp = flush(self.elp + (e2 - self.elp) * self.ecoef);
            self.echo[self.epos] = flush(d + self.elp * 0.38);
            self.epos = (self.epos + 1) & m;
            let e = 0.20 * e1 + 0.24 * e2;
            let r = self.verb.tick(0.5 * d + 0.5 * e) * 0.16;
            *y = soft(d + e + r);
        }
    }
}

const CHO: usize = 1024;

pub struct Ghost {
    hp: Biquad,
    air: Biquad,
    verb: Verb<6, 32_768>,
    cho: [f32; CHO],
    w: usize,
    ph: [f32; 2],
    inc: [f32; 2],
    base: f32,
    depth: f32,
}

impl Ghost {
    pub const fn new() -> Self {
        Ghost {
            hp: Biquad::new(),
            air: Biquad::new(),
            verb: Verb::new(),
            cho: [0.0; CHO],
            w: 0,
            ph: [0.0; 2],
            inc: [0.0; 2],
            base: 0.0,
            depth: 0.0,
        }
    }

    pub fn configure(&mut self, fs: f32) {
        self.hp = Biquad::butter(fs, 260.0, true);
        self.air = Biquad::butter(fs, 3_500.0, true);
        self.verb.configure(fs, &[1687, 1601, 1491, 1422, 1277, 1116], &[556, 441], 2.4, 0.55);
        let k = (1.0f32).min(1_000.0 / (0.0065 * fs));
        self.base = 0.0045 * fs * k;
        self.depth = 0.0018 * fs * k;
        self.inc = [0.37 / fs, 0.61 / fs];
        self.ph = [0.0, 0.31];
    }

    pub fn reset(&mut self) {
        self.hp.clear();
        self.air.clear();
        self.verb.reset();
        self.cho.fill(0.0);
        self.w = 0;
    }

    #[inline]
    fn tap(&self, d: f32) -> f32 {
        let m = CHO - 1;
        let di = d as usize;
        let fr = d - di as f32;
        let a = self.cho[self.w.wrapping_sub(di) & m];
        let b = self.cho[self.w.wrapping_sub(di + 1) & m];
        a + (b - a) * fr
    }

    pub fn run(&mut self, src: &[f32], dst: &mut [f32]) {
        for (x, y) in src.iter().zip(dst.iter_mut()) {
            let x = math::clean(*x);
            let h = self.hp.tick(x);
            let air = self.air.tick(x);
            // Dry: reduced, thin, with extra air.
            let dry = 0.5 * h + 0.35 * air;
            // Wet: dark tail, then two slowly wobbling taps.
            let r = self.verb.tick(h * 0.8);
            self.w = (self.w + 1) & (CHO - 1);
            self.cho[self.w] = flush(r);
            for i in 0..2 {
                self.ph[i] += self.inc[i];
                if self.ph[i] >= 1.0 {
                    self.ph[i] -= 1.0;
                }
            }
            let t1 = self.tap(self.base + self.depth * math::sin(TAU * self.ph[0]));
            let t2 = self.tap(self.base * 1.2 + self.depth * math::sin(TAU * self.ph[1]));
            *y = soft(dry + 0.5 * (t1 + t2) * 1.1);
        }
    }
}
