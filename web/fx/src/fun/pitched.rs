//! Pitched fun voices: Demon (6), Chipmunk (7), Alien (8). All three sit on the time-domain `Shifter`
//! (about 9 ms mean delay at 48 kHz), so words stay as clear as the shifter keeps them.
//!
//! `Shifter::set_ratio` resets the tap phases, so it is only called from `configure` and `reset`, never per
//! block. The Alien vibrato is therefore a short modulated delay line behind the shifter instead.
//!
//! Everything starts at zero (`new` is all zero memory); real values are set in `configure`.
use crate::math::{self, soft, TAU};
use crate::shifter::Shifter;

const DL: usize = 4096;
const VIB: usize = 512;
const VMASK: usize = VIB - 1;

/// Zeroes a shifter's delay line and tap state (the shifter has no reset of its own).
fn wipe(s: &mut Shifter, ratio: f32) {
    for _ in 0..DL {
        s.feed(0.0);
    }
    s.set_ratio(ratio);
}

/// One-pole low-pass, `a` = 0 until configured.
#[derive(Clone, Copy)]
struct Pole {
    a: f32,
    z: f32,
}

impl Pole {
    const fn new() -> Self {
        Pole { a: 0.0, z: 0.0 }
    }
    fn set(&mut self, fs: f32, hz: f32) {
        let w = TAU * hz.min(fs * 0.45) / fs;
        self.a = w / (1.0 + w);
    }
    #[inline]
    fn tick(&mut self, x: f32) -> f32 {
        self.z = math::flush(self.z + self.a * (x - self.z));
        self.z
    }
}

#[inline]
fn limit(x: f32) -> f32 {
    math::clean(x).clamp(-1.0, 1.0)
}

/// Big evil voice: shifter at 0.62, a quieter octave-below layer (0.5, dark), body and gentle grit.
pub struct Demon {
    main: Shifter,
    sub: Shifter,
    sub_lp: Pole,
    body: Pole,
}

impl Demon {
    pub const MAIN: f32 = 0.62;
    pub const SUB: f32 = 0.5;

    pub const fn new() -> Self {
        Demon { main: Shifter::new(), sub: Shifter::new(), sub_lp: Pole::new(), body: Pole::new() }
    }

    pub fn configure(&mut self, fs: f32) {
        self.main.configure(fs);
        self.sub.configure(fs);
        self.main.set_ratio(Self::MAIN);
        self.sub.set_ratio(Self::SUB);
        self.sub_lp.set(fs, 700.0);
        self.body.set(fs, 220.0);
    }

    pub fn reset(&mut self) {
        wipe(&mut self.main, Self::MAIN);
        wipe(&mut self.sub, Self::SUB);
        self.sub_lp.z = 0.0;
        self.body.z = 0.0;
    }

    pub fn feed(&mut self, src: &[f32]) {
        for &x in src {
            self.main.feed(x);
            self.sub.feed(x);
        }
    }

    pub fn delay(&self) -> f32 {
        self.main.delay()
    }

    pub fn max_delay(&self) -> f32 {
        self.main.max_delay()
    }

    pub fn run(&mut self, src: &[f32], dst: &mut [f32]) {
        for (x, y) in src.iter().zip(dst.iter_mut()) {
            let x = math::clean(*x);
            let m = self.main.tick(x);
            let s = self.sub_lp.tick(self.sub.tick(x));
            let mix = m + 0.4 * s;
            let mix = mix + 0.5 * self.body.tick(mix);
            // Grit: blend a soft-clipped copy, kept mild so consonants stay clear.
            let g = soft(mix * 2.2) * 0.62;
            *y = limit(0.55 * (0.6 * mix + 0.55 * g));
        }
    }
}

/// Fast and bright: shifter at 1.85 plus a little air.
pub struct Chipmunk {
    sh: Shifter,
    lp: Pole,
}

impl Chipmunk {
    pub const RATIO: f32 = 1.85;

    pub const fn new() -> Self {
        Chipmunk { sh: Shifter::new(), lp: Pole::new() }
    }

    pub fn configure(&mut self, fs: f32) {
        self.sh.configure(fs);
        self.sh.set_ratio(Self::RATIO);
        self.lp.set(fs, 2500.0);
    }

    pub fn reset(&mut self) {
        wipe(&mut self.sh, Self::RATIO);
        self.lp.z = 0.0;
    }

    pub fn feed(&mut self, src: &[f32]) {
        for &x in src {
            self.sh.feed(x);
        }
    }

    pub fn delay(&self) -> f32 {
        self.sh.delay()
    }

    pub fn max_delay(&self) -> f32 {
        self.sh.max_delay()
    }

    pub fn run(&mut self, src: &[f32], dst: &mut [f32]) {
        for (x, y) in src.iter().zip(dst.iter_mut()) {
            let v = self.sh.tick(math::clean(*x));
            let bright = v + 0.4 * (v - self.lp.tick(v));
            *y = limit(bright * 0.95);
        }
    }
}

/// Otherworldly: shifter at 1.12, a 5.5 Hz vibrato of about +-3 % pitch (modulated delay), and a light
/// 300 Hz ring modulation blended in.
pub struct Alien {
    sh: Shifter,
    buf: [f32; VIB],
    w: usize,
    /// Vibrato centre delay and depth, in samples.
    centre: f32,
    depth: f32,
    lfo: f32,
    lfo_step: f32,
    ring: f32,
    ring_step: f32,
}

impl Alien {
    pub const RATIO: f32 = 1.12;
    const VIB_HZ: f32 = 5.5;
    const VIB_PITCH: f32 = 0.03;
    const RING_HZ: f32 = 300.0;
    const RING_MIX: f32 = 0.35;

    pub const fn new() -> Self {
        Alien {
            sh: Shifter::new(),
            buf: [0.0; VIB],
            w: 0,
            centre: 0.0,
            depth: 0.0,
            lfo: 0.0,
            lfo_step: 0.0,
            ring: 0.0,
            ring_step: 0.0,
        }
    }

    pub fn configure(&mut self, fs: f32) {
        self.sh.configure(fs);
        self.sh.set_ratio(Self::RATIO);
        // Delay swing d(t) = A sin(wt) gives a pitch deviation of A * w / fs.
        self.depth = (Self::VIB_PITCH / (TAU * Self::VIB_HZ) * fs).clamp(1.0, 200.0);
        self.centre = self.depth + 2.0;
        self.lfo_step = Self::VIB_HZ / fs;
        self.ring_step = Self::RING_HZ / fs;
    }

    pub fn reset(&mut self) {
        wipe(&mut self.sh, Self::RATIO);
        self.buf = [0.0; VIB];
        self.w = 0;
        self.lfo = 0.0;
        self.ring = 0.0;
    }

    pub fn feed(&mut self, src: &[f32]) {
        for &x in src {
            self.sh.feed(x);
        }
    }

    pub fn delay(&self) -> f32 {
        self.sh.delay() + self.centre
    }

    pub fn max_delay(&self) -> f32 {
        self.sh.max_delay() + self.centre + self.depth
    }

    pub fn run(&mut self, src: &[f32], dst: &mut [f32]) {
        for (x, y) in src.iter().zip(dst.iter_mut()) {
            let v = self.sh.tick(math::clean(*x));
            self.buf[self.w & VMASK] = v;
            self.w = self.w.wrapping_add(1);
            let d = (self.centre + self.depth * math::sin(TAU * self.lfo)).clamp(1.0, (VIB - 4) as f32);
            let di = d as usize;
            let f = d - di as f32;
            // Newest sample is at w - 1.
            let a = self.buf[self.w.wrapping_sub(1).wrapping_sub(di) & VMASK];
            let b = self.buf[self.w.wrapping_sub(2).wrapping_sub(di) & VMASK];
            let vib = a + f * (b - a);
            self.lfo += self.lfo_step;
            if self.lfo >= 1.0 {
                self.lfo -= 1.0;
            }
            self.ring += self.ring_step;
            if self.ring >= 1.0 {
                self.ring -= 1.0;
            }
            let car = math::sin(TAU * self.ring);
            let out = vib * (1.0 - Self::RING_MIX + Self::RING_MIX * car);
            *y = limit(math::soft(out * 1.3));
        }
    }
}
