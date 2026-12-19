//! Voices that colour the sound: Megaphone (10), Underwater (11).
//! Everything is built from `math` plus the small helpers below; `new()` is all zero, real values go in `configure`.
use crate::math::{clean, cos, flush, sin, soft, Biquad, TAU};

/// A cutoff kept safely below Nyquist so every filter stays stable at 8 kHz.
fn hz_clamp(fs: f32, hz: f32) -> f32 {
    hz.min(fs * 0.45).max(20.0)
}

/// RBJ peaking filter (resonant bump). `a` is the amplitude (sqrt of the power gain).
#[derive(Clone, Copy)]
struct Peak {
    b0: f32,
    b1: f32,
    b2: f32,
    a1: f32,
    a2: f32,
    z1: f32,
    z2: f32,
}

impl Peak {
    const fn new() -> Self {
        Peak { b0: 0.0, b1: 0.0, b2: 0.0, a1: 0.0, a2: 0.0, z1: 0.0, z2: 0.0 }
    }

    fn make(fs: f32, hz: f32, q: f32, a: f32) -> Self {
        let w = TAU * hz_clamp(fs, hz) / fs;
        let (s, c) = (sin(w), cos(w));
        let alpha = s / (2.0 * q);
        let inv = 1.0 / (1.0 + alpha / a);
        Peak {
            b0: (1.0 + alpha * a) * inv,
            b1: -2.0 * c * inv,
            b2: (1.0 - alpha * a) * inv,
            a1: -2.0 * c * inv,
            a2: (1.0 - alpha / a) * inv,
            z1: 0.0,
            z2: 0.0,
        }
    }

    fn clear(&mut self) {
        self.z1 = 0.0;
        self.z2 = 0.0;
    }

    #[inline]
    fn tick(&mut self, x: f32) -> f32 {
        let y = self.b0 * x + self.z1;
        self.z1 = flush(self.b1 * x - self.a1 * y + self.z2);
        self.z2 = flush(self.b2 * x - self.a2 * y);
        y
    }
}

#[inline]
fn xorshift(s: &mut u32) -> f32 {
    *s ^= *s << 13;
    *s ^= *s >> 17;
    *s ^= *s << 5;
    (*s >> 8) as f32 * (1.0 / 16_777_216.0)
}

const HORN: usize = 256;

/// A police bullhorn: 500 Hz - 3.5 kHz at 24 dB/oct, a honk at 1.8 kHz, hard saturation, a tiny metallic horn comb.
pub struct Megaphone {
    hp: [Biquad; 2],
    lp: [Biquad; 2],
    honk: Peak,
    post: Biquad,
    horn: [f32; HORN],
    pos: usize,
    delay: usize,
    feedback: f32,
    drive: f32,
}

impl Megaphone {
    pub const fn new() -> Self {
        Megaphone {
            hp: [Biquad::new(); 2],
            lp: [Biquad::new(); 2],
            honk: Peak::new(),
            post: Biquad::new(),
            horn: [0.0; HORN],
            pos: 0,
            delay: 0,
            feedback: 0.0,
            drive: 0.0,
        }
    }

    pub fn configure(&mut self, fs: f32) {
        let hp = hz_clamp(fs, 500.0);
        let lp = hz_clamp(fs, 3500.0);
        self.hp = [Biquad::butter(fs, hp, true), Biquad::butter(fs, hp, true)];
        self.lp = [Biquad::butter(fs, lp, false), Biquad::butter(fs, lp, false)];
        self.honk = Peak::make(fs, 1800.0, 2.0, 1.6);
        self.post = Biquad::butter(fs, hz_clamp(fs, 4200.0), false);
        self.delay = ((0.0008 * fs) as usize).clamp(2, HORN - 1);
        self.feedback = 0.25;
        self.drive = 6.0;
        self.pos = 0;
        self.horn = [0.0; HORN];
    }

    pub fn reset(&mut self) {
        for f in self.hp.iter_mut().chain(self.lp.iter_mut()) {
            f.clear();
        }
        self.honk.clear();
        self.post.clear();
        self.horn = [0.0; HORN];
        self.pos = 0;
    }

    pub fn run(&mut self, src: &[f32], dst: &mut [f32]) {
        for (x, y) in src.iter().zip(dst.iter_mut()) {
            let mut v = clean(*x);
            for f in self.hp.iter_mut() {
                v = f.tick(v);
            }
            for f in self.lp.iter_mut() {
                v = f.tick(v);
            }
            v = self.honk.tick(v);
            // Short feedback comb: the metal of the horn.
            let back = self.horn[self.pos.wrapping_sub(self.delay) & (HORN - 1)];
            let c = flush(v + self.feedback * back);
            self.horn[self.pos & (HORN - 1)] = c;
            self.pos = self.pos.wrapping_add(1);
            // Hard drive, then smooth the corners so it is loud but not painful.
            let s = soft(c * self.drive) * 0.85;
            let o = self.post.tick(s);
            *y = clean(o).clamp(-0.98, 0.98);
        }
    }
}

const WATER: usize = 1024;

/// Talking underwater: a steep low-pass at 750 Hz, a wobbling short delay (pitch and level waver) and soft bubbles.
pub struct Underwater {
    lp: [Biquad; 2],
    buf: [f32; WATER],
    pos: usize,
    center: f32,
    depth: f32,
    ph: [f32; 3],
    inc: [f32; 3],
    gain: f32,
    // Voice gate for the bubbles.
    env: f32,
    release: f32,
    // Bubbles.
    rng: u32,
    wait: u32,
    wait_min: f32,
    wait_span: f32,
    bub_phase: f32,
    bub_inc: f32,
    bub_dinc: f32,
    bub_amp: f32,
    bub_decay: f32,
    bub_len: f32,
    fs: f32,
}

impl Underwater {
    pub const fn new() -> Self {
        Underwater {
            lp: [Biquad::new(); 2],
            buf: [0.0; WATER],
            pos: 0,
            center: 0.0,
            depth: 0.0,
            ph: [0.0; 3],
            inc: [0.0; 3],
            gain: 0.0,
            env: 0.0,
            release: 0.0,
            rng: 0,
            wait: 0,
            wait_min: 0.0,
            wait_span: 0.0,
            bub_phase: 0.0,
            bub_inc: 0.0,
            bub_dinc: 0.0,
            bub_amp: 0.0,
            bub_decay: 0.0,
            bub_len: 0.0,
            fs: 0.0,
        }
    }

    pub fn configure(&mut self, fs: f32) {
        let lp = hz_clamp(fs, 750.0);
        self.lp = [Biquad::butter(fs, lp, false), Biquad::butter(fs, lp, false)];
        // Mean delay 2.5 ms, swinging +-1.5 ms: never more than 4 ms.
        self.center = (0.0025 * fs).min((WATER - 8) as f32 * 0.6);
        self.depth = (0.0015 * fs).min(self.center);
        // Three slow, unrelated rates make the wobble irregular.
        self.inc = [TAU * 1.7 / fs, TAU * 0.61 / fs, TAU * 2.9 / fs];
        self.ph = [0.0, 1.3, 2.4];
        self.gain = 1.4;
        self.release = 1.0 - 1.0 / (0.12 * fs);
        self.rng = 0x2545_F491;
        self.fs = fs;
        self.wait_min = 0.15 * fs;
        self.wait_span = 0.45 * fs;
        self.wait = (self.wait_min + 0.5 * self.wait_span) as u32;
        self.bub_decay = 1.0 - 1.0 / (0.02 * fs);
        self.bub_len = 0.0;
        self.reset();
    }

    pub fn reset(&mut self) {
        for f in self.lp.iter_mut() {
            f.clear();
        }
        self.buf = [0.0; WATER];
        self.pos = 0;
        self.env = 0.0;
        self.bub_amp = 0.0;
        self.bub_phase = 0.0;
    }

    /// Mean added delay in samples.
    pub fn delay(&self) -> f32 {
        self.center
    }

    fn start_bubble(&mut self) {
        let fs = self.fs;
        let f0 = 280.0 + 360.0 * xorshift(&mut self.rng);
        let dur = 0.03 + 0.03 * xorshift(&mut self.rng);
        let top = TAU * hz_clamp(fs, f0 * 2.6) / fs;
        self.bub_inc = TAU * hz_clamp(fs, f0) / fs;
        self.bub_dinc = (top - self.bub_inc) / (dur * fs);
        self.bub_amp = 0.03 + 0.02 * xorshift(&mut self.rng);
        self.bub_phase = 0.0;
    }

    pub fn run(&mut self, src: &[f32], dst: &mut [f32]) {
        for (x, y) in src.iter().zip(dst.iter_mut()) {
            let x = clean(*x);
            let a = if x < 0.0 { -x } else { x };
            self.env = if a > self.env { a } else { self.env * self.release };

            let mut v = x;
            for f in self.lp.iter_mut() {
                v = f.tick(v);
            }
            v *= self.gain;
            self.buf[self.pos & (WATER - 1)] = v;

            // Wobbling delay line, linear interpolation.
            let mut m = 0.0;
            for i in 0..3 {
                self.ph[i] += self.inc[i];
                if self.ph[i] > TAU {
                    self.ph[i] -= TAU;
                }
            }
            m += 0.5 * sin(self.ph[0]) + 0.3 * sin(self.ph[1]) + 0.2 * sin(self.ph[2]);
            let d = (self.center + self.depth * m).clamp(0.0, (WATER - 4) as f32);
            let di = d as usize;
            let fr = d - di as f32;
            let s0 = self.buf[self.pos.wrapping_sub(di) & (WATER - 1)];
            let s1 = self.buf[self.pos.wrapping_sub(di + 1) & (WATER - 1)];
            self.pos = self.pos.wrapping_add(1);
            // Level wavers a little with the same wobble.
            let mut out = (s0 + fr * (s1 - s0)) * (1.0 + 0.12 * m);

            // Bubbles, only while the person is talking.
            if self.wait == 0 {
                if self.env > 0.004 && self.bub_amp < 1e-4 {
                    self.start_bubble();
                }
                self.wait = (self.wait_min + self.wait_span * xorshift(&mut self.rng)) as u32;
            } else {
                self.wait -= 1;
            }
            if self.bub_amp > 1e-4 {
                self.bub_phase += self.bub_inc;
                if self.bub_phase > TAU {
                    self.bub_phase -= TAU;
                }
                self.bub_inc = (self.bub_inc + self.bub_dinc).min(3.0);
                out += sin(self.bub_phase) * self.bub_amp;
                self.bub_amp *= self.bub_decay;
            } else {
                self.bub_amp = 0.0;
            }
            *y = clean(out).clamp(-1.0, 1.0);
        }
    }
}
