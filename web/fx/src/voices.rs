//! The voice changer: six voices, switchable at any moment without a click.
//!
//!   0 Normal  the input, untouched
//!   1 Deep    pitch and formants x0.80
//!   2 Giant   pitch and formants x0.65
//!   3 High    pitch and formants x1.40
//!   4 Radio   300 to 3400 Hz, soft clipping, a little hiss only while somebody talks. No delay.
//!   5 Robot   ring modulation at 55 Hz with some dry voice and a short comb. No delay. Stays readable.
//!
//! A switch cross-fades over `XFADE_MS`: every voice keeps a gain, the new one rises, the others fall, the sum
//! stays one. Every voice has its own state, so any number of them can be fading at the same moment.
use crate::math::{self, clean, soft, Biquad, TAU};
use crate::shifter::Shifter;

pub const BLOCK: usize = 512;
pub const VOICES: usize = 6;
pub const XFADE_MS: f32 = 25.0;
const RATIOS: [f32; VOICES] = [1.0, 0.80, 0.65, 1.40, 1.0, 1.0];

pub struct Radio {
    hp: [Biquad; 2],
    lp: [Biquad; 2],
    env: f32,
    hiss: f32,
    release: f32,
    rise: f32,
    fall: f32,
    rng: u32,
    last: f32,
}

impl Radio {
    pub const fn new() -> Self {
        Radio {
            hp: [Biquad::new(); 2],
            lp: [Biquad::new(); 2],
            env: 0.0,
            hiss: 0.0,
            release: 0.0,
            rise: 0.0,
            fall: 0.0,
            rng: 0,
            last: 0.0,
        }
    }

    pub fn configure(&mut self, fs: f32) {
        self.hp = [Biquad::butter(fs, 320.0, true), Biquad::butter(fs, 320.0, true)];
        self.lp = [Biquad::butter(fs, 3300.0, false), Biquad::butter(fs, 3300.0, false)];
        self.release = 1.0 - 1.0 / (0.12 * fs);
        self.rise = 1.0 / (0.004 * fs);
        self.fall = 1.0 / (0.08 * fs);
    }

    pub fn reset(&mut self) {
        for f in self.hp.iter_mut().chain(self.lp.iter_mut()) {
            f.clear();
        }
        self.env = 0.0;
        self.hiss = 0.0;
        self.last = 0.0;
    }

    pub fn run(&mut self, src: &[f32], dst: &mut [f32]) {
        let release = self.release;
        for (x, y) in src.iter().zip(dst.iter_mut()) {
            let a = if *x < 0.0 { -*x } else { *x };
            self.env = if a > self.env { a } else { self.env * release };
            // Hiss follows the voice: it fades in within 4 ms and out within 80 ms, and is zero for silence.
            let target = if self.env > 0.004 { 1.0 } else { 0.0 };
            if target > self.hiss {
                self.hiss = (self.hiss + self.rise).min(1.0);
            } else {
                self.hiss = (self.hiss - self.fall).max(0.0);
            }
            let mut v = *x;
            for f in self.hp.iter_mut() {
                v = f.tick(v);
            }
            for f in self.lp.iter_mut() {
                v = f.tick(v);
            }
            let clipped = soft(v * 2.4) * 0.8;
            self.rng ^= self.rng << 13;
            self.rng ^= self.rng >> 17;
            self.rng ^= self.rng << 5;
            let n = (self.rng >> 8) as f32 * (1.0 / 8_388_608.0) - 1.0;
            // First difference: the hiss is bright, like a real receiver.
            let hiss = (n - self.last) * 0.5;
            self.last = n;
            *y = clipped + hiss * 0.02 * self.hiss;
        }
    }
}

pub struct Robot {
    phase: f32,
    step: f32,
    ybuf: [f32; 256],
    pos: usize,
    delay: usize,
}

impl Robot {
    pub const fn new() -> Self {
        Robot { phase: 0.0, step: 0.0, ybuf: [0.0; 256], pos: 0, delay: 0 }
    }

    pub fn configure(&mut self, fs: f32) {
        self.step = 55.0 / fs;
        self.delay = ((0.0021 * fs) as usize).clamp(8, 200);
    }

    pub fn reset(&mut self) {
        self.phase = 0.0;
        self.ybuf = [0.0; 256];
        self.pos = 0;
    }

    pub fn run(&mut self, src: &[f32], dst: &mut [f32]) {
        for (x, y) in src.iter().zip(dst.iter_mut()) {
            self.phase += self.step;
            if self.phase >= 1.0 {
                self.phase -= 1.0;
            }
            let carrier = math::sin(TAU * self.phase);
            let rm = *x * (0.38 + 0.82 * carrier);
            let past = self.ybuf[(self.pos + 256 - self.delay) & 255];
            let out = soft(rm + 0.45 * past);
            self.ybuf[self.pos & 255] = rm;
            self.pos = (self.pos + 1) & 255;
            *y = out * 0.9;
        }
    }
}

pub struct Fx {
    fs: f32,
    xfade_step: f32,
    cur: usize,
    gain: [f32; VOICES],
    /// One shifter per pitch voice (voices 1 to 3).
    shifters: [Shifter; 3],
    radio: Radio,
    robot: Robot,
    src: [f32; BLOCK],
    bufs: [[f32; BLOCK]; VOICES],
}

impl Fx {
    /// Everything is zero here and `init` sets the real values, so the static is zero-filled memory and the
    /// .wasm file does not carry a copy of it.
    pub const fn new() -> Self {
        Fx {
            fs: 0.0,
            xfade_step: 0.0,
            cur: 0,
            gain: [0.0; VOICES],
            shifters: [Shifter::new(), Shifter::new(), Shifter::new()],
            radio: Radio::new(),
            robot: Robot::new(),
            src: [0.0; BLOCK],
            bufs: [[0.0; BLOCK]; VOICES],
        }
    }

    pub fn init(&mut self, fs: f32) {
        let fs = if fs.is_finite() { fs.clamp(8_000.0, 192_000.0) } else { 48_000.0 };
        self.fs = fs;
        self.xfade_step = 1.0 / (XFADE_MS * 0.001 * fs);
        for (i, s) in self.shifters.iter_mut().enumerate() {
            s.configure(fs);
            s.set_ratio(RATIOS[i + 1]);
        }
        self.radio.configure(fs);
        self.robot.configure(fs);
        self.radio.rng = 0x1234_5679;
        self.cur = 0;
        self.gain = [1.0, 0.0, 0.0, 0.0, 0.0, 0.0];
    }

    pub fn voice(&self) -> usize {
        self.cur
    }

    /// True when nothing but the current voice is running (no cross-fade in progress).
    pub fn settled(&self) -> bool {
        self.gain[self.cur] >= 1.0
    }

    /// Mean delay the current voice adds, in samples.
    pub fn delay(&self) -> f32 {
        if (1..=3).contains(&self.cur) {
            self.shifters[0].delay()
        } else {
            0.0
        }
    }

    pub fn max_delay(&self) -> f32 {
        if (1..=3).contains(&self.cur) {
            self.shifters[0].max_delay()
        } else {
            0.0
        }
    }

    pub fn set_voice(&mut self, v: usize) {
        if v >= VOICES || v == self.cur {
            return;
        }
        // A voice that is not running starts from a clean state; one that is still fading out just rises again.
        if self.gain[v] <= 0.0 {
            match v {
                1..=3 => self.shifters[v - 1].set_ratio(RATIOS[v]),
                4 => self.radio.reset(),
                5 => self.robot.reset(),
                _ => {}
            }
        }
        self.cur = v;
    }

    /// Processes `io` in place (at most BLOCK frames; longer input is cut).
    pub fn process(&mut self, io: &mut [f32]) {
        let n = io.len().min(BLOCK);
        let io = &mut io[..n];
        for x in io.iter_mut() {
            *x = clean(*x).clamp(-1.0, 1.0);
        }
        if self.cur == 0 && self.gain[0] >= 1.0 {
            // Normal: nothing to do except to keep the shifters warm.
            for s in self.shifters.iter_mut() {
                for x in io.iter() {
                    s.feed(*x);
                }
            }
            return;
        }
        self.src[..n].copy_from_slice(io);

        let mut running = [false; VOICES];
        for (v, r) in running.iter_mut().enumerate() {
            *r = self.gain[v] > 0.0 || v == self.cur;
        }
        for v in 0..VOICES {
            let (src, dst) = (&self.src[..n], &mut self.bufs[v][..n]);
            match v {
                0 => dst.copy_from_slice(src),
                1..=3 => {
                    let s = &mut self.shifters[v - 1];
                    if running[v] {
                        for (x, y) in src.iter().zip(dst.iter_mut()) {
                            *y = s.tick(*x);
                        }
                    } else {
                        for x in src.iter() {
                            s.feed(*x);
                        }
                    }
                }
                4 if running[4] => self.radio.run(src, dst),
                5 if running[5] => self.robot.run(src, dst),
                _ => {}
            }
        }

        for i in 0..n {
            let mut sum = 0.0f32;
            let mut mix = 0.0f32;
            for v in 0..VOICES {
                if !running[v] {
                    continue;
                }
                let target = if v == self.cur { 1.0 } else { 0.0 };
                let g = &mut self.gain[v];
                if *g < target {
                    *g = (*g + self.xfade_step).min(target);
                } else if *g > target {
                    *g = (*g - self.xfade_step).max(target);
                }
                sum += *g;
                mix += *g * self.bufs[v][i];
            }
            io[i] = clean(mix / sum.max(1e-6)).clamp(-1.0, 1.0);
        }
    }
}
