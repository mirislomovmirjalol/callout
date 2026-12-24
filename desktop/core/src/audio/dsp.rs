//! The microphone chain: voice filter, level detector and gate, auto level and soft clip. A port of
//! web/public/worklets/gate.js and the filter / limiter nodes in web/src/lib/audio/audio.ts. Runs on the sender thread in
//! 10 ms frames, split into 1 ms sub-blocks so the gate reacts as fast as it does in the browser (128 samples).

pub const RATE: f32 = 48_000.0;
pub const FRAME: usize = 480;
/// The gate state machine runs on blocks of this many samples (1 ms).
const SUB: usize = 48;

const MAX_LOOKAHEAD_MS: f32 = 20.0;
const MAX_GAIN_DB: f32 = 24.0;
const AUTO_WINDOW_MS: f32 = 20.0;
const AUTO_FLOOR_DB: f32 = -60.0;
const AUTO_UP_TAU_S: f32 = 2.0;
const AUTO_DOWN_TAU_S: f32 = 1.0;
const AUTO_WARMUP_S: f32 = 2.0;
const AUTO_WARMUP_TAU_S: f32 = 0.5;
const AUTO_MEDIAN_STEP_DB: f32 = 0.15;
pub const AUTO_TARGET_DB: f32 = -18.0;

const SOFT_CLIP_KNEE: f32 = 0.6;
const SOFT_CLIP_CEILING: f32 = 0.98;

/// Linear up to the knee, then a tanh shoulder that approaches the ceiling smoothly.
#[inline]
pub fn soft_clip(x: f32) -> f32 {
    let a = x.abs();
    if a <= SOFT_CLIP_KNEE {
        return x;
    }
    let span = SOFT_CLIP_CEILING - SOFT_CLIP_KNEE;
    (SOFT_CLIP_KNEE + span * ((a - SOFT_CLIP_KNEE) / span).tanh()).copysign(x)
}

/// Direct form I biquad (RBJ cookbook).
#[derive(Clone, Copy, Default)]
pub struct Biquad {
    b0: f32,
    b1: f32,
    b2: f32,
    a1: f32,
    a2: f32,
    x1: f32,
    x2: f32,
    y1: f32,
    y2: f32,
}

impl Biquad {
    pub fn highpass(fc: f32, q: f32) -> Self {
        let w = 2.0 * std::f32::consts::PI * fc / RATE;
        let (cos, alpha) = (w.cos(), w.sin() / (2.0 * q));
        let a0 = 1.0 + alpha;
        Self {
            b0: (1.0 + cos) / 2.0 / a0,
            b1: -(1.0 + cos) / a0,
            b2: (1.0 + cos) / 2.0 / a0,
            a1: -2.0 * cos / a0,
            a2: (1.0 - alpha) / a0,
            ..Self::default()
        }
    }

    pub fn lowpass(fc: f32, q: f32) -> Self {
        let w = 2.0 * std::f32::consts::PI * fc / RATE;
        let (cos, alpha) = (w.cos(), w.sin() / (2.0 * q));
        let a0 = 1.0 + alpha;
        Self {
            b0: (1.0 - cos) / 2.0 / a0,
            b1: (1.0 - cos) / a0,
            b2: (1.0 - cos) / 2.0 / a0,
            a1: -2.0 * cos / a0,
            a2: (1.0 - alpha) / a0,
            ..Self::default()
        }
    }

    /// High shelf with a slope of 1 (the Web Audio `highshelf`).
    pub fn highshelf(fc: f32, gain_db: f32) -> Self {
        let a = 10f32.powf(gain_db / 40.0);
        let w = 2.0 * std::f32::consts::PI * fc / RATE;
        let (cos, sin) = (w.cos(), w.sin());
        let alpha = sin / 2.0 * 2.0f32.sqrt();
        let beta = 2.0 * a.sqrt() * alpha;
        let a0 = (a + 1.0) - (a - 1.0) * cos + beta;
        Self {
            b0: a * ((a + 1.0) + (a - 1.0) * cos + beta) / a0,
            b1: -2.0 * a * ((a - 1.0) + (a + 1.0) * cos) / a0,
            b2: a * ((a + 1.0) + (a - 1.0) * cos - beta) / a0,
            a1: 2.0 * ((a - 1.0) - (a + 1.0) * cos) / a0,
            a2: ((a + 1.0) - (a - 1.0) * cos - beta) / a0,
            ..Self::default()
        }
    }

    #[inline]
    pub fn run(&mut self, x: f32) -> f32 {
        let y = self.b0 * x + self.b1 * self.x1 + self.b2 * self.x2 - self.a1 * self.y1 - self.a2 * self.y2;
        self.x2 = self.x1;
        self.x1 = x;
        self.y2 = self.y1;
        self.y1 = y;
        y
    }
}

/// Headset voice focus: ~100 Hz high-pass plus a gentle high shelf (VOICE_FOCUS in audio.ts).
pub struct VoiceFilter {
    hp: Biquad,
    shelf: Biquad,
}

impl VoiceFilter {
    pub fn new() -> Self {
        Self { hp: Biquad::highpass(100.0, std::f32::consts::FRAC_1_SQRT_2), shelf: Biquad::highshelf(5500.0, -4.0) }
    }
    #[inline]
    pub fn run(&mut self, x: f32) -> f32 {
        self.shelf.run(self.hp.run(x))
    }
}

impl Default for VoiceFilter {
    fn default() -> Self {
        Self::new()
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Mode {
    Voice,
    Ptt,
    Open,
}

#[derive(Clone, Copy, Debug)]
pub struct GateParams {
    pub threshold_db: f32,
    pub hysteresis_db: f32,
    pub hold_ms: f32,
    pub mode: Mode,
    pub ptt_held: bool,
    pub muted: bool,
    pub lookahead_ms: f32,
    pub auto_level: bool,
    pub mic_gain_db: f32,
}

impl Default for GateParams {
    fn default() -> Self {
        Self {
            threshold_db: -50.0,
            hysteresis_db: 4.0,
            hold_ms: 200.0,
            mode: Mode::Voice,
            ptt_held: false,
            muted: false,
            lookahead_ms: 5.0,
            auto_level: true,
            mic_gain_db: 0.0,
        }
    }
}

/// What the gate saw in the last frame.
#[derive(Clone, Copy, Debug, Default)]
pub struct GateReport {
    /// Peak of the voice-band detector, dBFS: the very value compared with the threshold.
    pub level_db: f32,
    /// The gate is passing audio.
    pub open: bool,
    pub speaking: bool,
    pub gain_db: f32,
}

pub struct Gate {
    hp: Biquad,
    lp: Biquad,
    power: f32,
    power_attack: f32,
    power_release: f32,
    detected: bool,
    hold_left_ms: f32,
    ptt_tail_ms: f32,
    prev_ptt: bool,
    gain: f32,
    ring: Vec<f32>,
    write: usize,
    // Auto level.
    gain_db: f32,
    gain_smooth: f32,
    gain_init: bool,
    est_db: Option<f32>,
    win_sum: f32,
    win_n: f32,
    speech_s: f32,
}

impl Default for Gate {
    fn default() -> Self {
        Self::new()
    }
}

impl Gate {
    pub fn new() -> Self {
        Self {
            hp: Biquad::highpass(300.0, std::f32::consts::FRAC_1_SQRT_2),
            lp: Biquad::lowpass(3000.0, std::f32::consts::FRAC_1_SQRT_2),
            power: 0.0,
            power_attack: 1.0 - (-1.0 / (RATE * 0.002)).exp(),
            power_release: 1.0 - (-1.0 / (RATE * 0.015)).exp(),
            detected: false,
            hold_left_ms: 0.0,
            ptt_tail_ms: 0.0,
            prev_ptt: false,
            gain: 0.0,
            ring: vec![0.0; (RATE * MAX_LOOKAHEAD_MS / 1000.0).ceil() as usize + 256],
            write: 0,
            gain_db: 0.0,
            gain_smooth: 1.0,
            gain_init: false,
            est_db: None,
            win_sum: 0.0,
            win_n: 0.0,
            speech_s: 0.0,
        }
    }

    /// Seeds the makeup gain (the starting point of auto level).
    pub fn set_gain_db(&mut self, db: f32) {
        self.gain_db = db.clamp(0.0, MAX_GAIN_DB);
    }

    /// Latency the gate adds in this mode, ms.
    pub fn latency_ms(p: &GateParams) -> f32 {
        if p.mode == Mode::Voice { p.lookahead_ms.clamp(0.0, MAX_LOOKAHEAD_MS) } else { 0.0 }
    }

    /// Processes `input` (any length, in place) and returns what the gate saw.
    pub fn process(&mut self, p: &GateParams, samples: &mut [f32]) -> GateReport {
        let mut report = GateReport { level_db: -120.0, ..GateReport::default() };
        let mut peak_all = 0.0f32;
        for chunk in samples.chunks_mut(SUB) {
            let r = self.process_sub(p, chunk);
            peak_all = peak_all.max(r.peak_power);
            report.open = r.passing;
            report.speaking = r.passing && self.detected;
        }
        report.level_db = if peak_all > 1e-12 { 10.0 * peak_all.log10() } else { -120.0 };
        report.gain_db = self.gain_db;
        report
    }

    fn process_sub(&mut self, p: &GateParams, block: &mut [f32]) -> SubReport {
        let frames = block.len();
        let block_ms = frames as f32 / RATE * 1000.0;

        // 1. Level detector: fast power envelope on the 300 Hz - 3 kHz band.
        let mut block_peak = self.power;
        let mut pw = self.power;
        for &x in block.iter() {
            let band = self.lp.run(self.hp.run(x));
            let sq = band * band;
            pw += (sq - pw) * if sq > pw { self.power_attack } else { self.power_release };
            block_peak = block_peak.max(pw);
        }
        self.power = pw;
        let level_db = if block_peak > 1e-12 { 10.0 * block_peak.log10() } else { -120.0 };

        // 2. Hysteresis and hold.
        let close_level = p.threshold_db - p.hysteresis_db;
        if !self.detected {
            if level_db >= p.threshold_db {
                self.detected = true;
                self.hold_left_ms = p.hold_ms;
            }
        } else if level_db >= close_level {
            self.hold_left_ms = p.hold_ms;
        } else {
            self.hold_left_ms -= block_ms;
            if self.hold_left_ms <= 0.0 {
                self.detected = false;
            }
        }

        // 3. Transmit decision.
        let passing = if p.muted {
            self.ptt_tail_ms = 0.0;
            false
        } else {
            match p.mode {
                Mode::Open => true,
                Mode::Ptt => {
                    if p.ptt_held {
                        self.ptt_tail_ms = 40.0;
                    } else if self.prev_ptt || self.ptt_tail_ms > 0.0 {
                        self.ptt_tail_ms = (self.ptt_tail_ms - block_ms).max(0.0);
                    }
                    p.ptt_held || self.ptt_tail_ms > 0.0
                }
                Mode::Voice => self.detected,
            }
        };
        self.prev_ptt = p.ptt_held;

        // 4. Gain with the look-ahead delay (voice mode only).
        let target = if passing { 1.0 } else { 0.0 };
        let up_ms = if p.mode == Mode::Ptt { 5.0 } else { 2.0 };
        let up_step = 1.0 / (RATE * up_ms / 1000.0);
        let down_step = 1.0 / (RATE * (if p.muted { 8.0 } else { 30.0 }) / 1000.0);
        let delay = if p.mode == Mode::Voice { (p.lookahead_ms.clamp(0.0, MAX_LOOKAHEAD_MS) * RATE / 1000.0).round() as usize } else { 0 };
        let size = self.ring.len();
        let speech = passing && !p.muted && self.gain > 0.95 && level_db >= close_level.max(AUTO_FLOOR_DB);
        let mut energy = 0.0f32;
        let mut g = self.gain;
        let mut w = self.write;
        for s in block.iter_mut() {
            self.ring[w] = *s;
            let r = if w >= delay { w - delay } else { w + size - delay };
            if g < target {
                g = (g + up_step).min(target);
            } else if g > target {
                g = (g - down_step).max(target);
            }
            let dry = self.ring[r];
            energy += dry * dry;
            *s = dry * g;
            w = if w + 1 == size { 0 } else { w + 1 };
        }
        self.gain = g;
        self.write = w;

        // 4b. Auto level on speech frames only, then the makeup gain and the soft clip.
        if p.auto_level && speech {
            self.win_sum += energy;
            self.win_n += frames as f32;
            if self.win_n >= RATE * AUTO_WINDOW_MS / 1000.0 {
                let win_s = self.win_n / RATE;
                let mean = self.win_sum / self.win_n;
                self.win_sum = 0.0;
                self.win_n = 0.0;
                if mean > 3e-8 {
                    let db = 10.0 * mean.log10();
                    let est = match self.est_db {
                        None => db,
                        Some(e) => e + AUTO_MEDIAN_STEP_DB * ((db - e) / 1.5).clamp(-1.0, 1.0),
                    };
                    self.est_db = Some(est);
                    let desired = (AUTO_TARGET_DB - est).clamp(0.0, MAX_GAIN_DB);
                    let tau = if self.speech_s < AUTO_WARMUP_S {
                        AUTO_WARMUP_TAU_S
                    } else if desired > self.gain_db {
                        AUTO_UP_TAU_S
                    } else {
                        AUTO_DOWN_TAU_S
                    };
                    self.gain_db += (desired - self.gain_db) * (1.0 - (-win_s / tau).exp());
                    self.speech_s += win_s;
                }
            }
        } else if !p.auto_level {
            self.gain_db = p.mic_gain_db.clamp(0.0, MAX_GAIN_DB);
        }
        let target_lin = 10f32.powf(self.gain_db / 20.0);
        if !self.gain_init {
            self.gain_smooth = target_lin;
            self.gain_init = true;
        }
        let k = 1.0 - (-1.0 / (RATE * 0.01)).exp();
        let mut s = self.gain_smooth;
        for x in block.iter_mut() {
            s += (target_lin - s) * k;
            *x = soft_clip(*x * s);
        }
        self.gain_smooth = s;

        SubReport { passing, peak_power: block_peak }
    }
}

struct SubReport {
    passing: bool,
    peak_power: f32,
}

/// Tracks the noise floor of the room with minimum statistics: the quietest 100 ms of the last few seconds in the
/// voice band. Decides whether noise suppression is worth running (Suppression::Auto).
pub struct NoiseFloor {
    hp: Biquad,
    lp: Biquad,
    acc: f32,
    n: usize,
    windows: [f32; 40],
    next: usize,
    filled: usize,
    on: bool,
    above_s: f32,
    below_s: f32,
    dwell_s: f32,
}

const FLOOR_ON_DB: f32 = -56.0;
const FLOOR_OFF_DB: f32 = -62.0;

impl Default for NoiseFloor {
    fn default() -> Self {
        Self::new()
    }
}

impl NoiseFloor {
    pub fn new() -> Self {
        Self {
            hp: Biquad::highpass(300.0, std::f32::consts::FRAC_1_SQRT_2),
            lp: Biquad::lowpass(3000.0, std::f32::consts::FRAC_1_SQRT_2),
            acc: 0.0,
            n: 0,
            windows: [f32::MAX; 40],
            next: 0,
            filled: 0,
            on: false,
            above_s: 0.0,
            below_s: 0.0,
            dwell_s: 100.0,
        }
    }

    pub fn floor_db(&self) -> Option<f32> {
        if self.filled < 10 {
            return None;
        }
        let min = self.windows.iter().take(self.filled).fold(f32::MAX, |a, &b| a.min(b));
        Some(if min > 1e-12 { 10.0 * min.log10() } else { -120.0 })
    }

    /// Feeds the RAW microphone signal (before suppression). Returns whether suppression should be on.
    pub fn feed(&mut self, samples: &[f32]) -> bool {
        for &x in samples {
            let b = self.lp.run(self.hp.run(x));
            self.acc += b * b;
            self.n += 1;
            if self.n == 4800 {
                self.windows[self.next] = self.acc / 4800.0;
                self.next = (self.next + 1) % self.windows.len();
                self.filled = (self.filled + 1).min(self.windows.len());
                self.acc = 0.0;
                self.n = 0;
                self.tick(0.1);
            }
        }
        self.on
    }

    fn tick(&mut self, dt: f32) {
        self.dwell_s += dt;
        let Some(db) = self.floor_db() else { return };
        if db > FLOOR_ON_DB {
            self.above_s += dt;
            self.below_s = 0.0;
        } else if db < FLOOR_OFF_DB {
            self.below_s += dt;
            self.above_s = 0.0;
        } else {
            self.above_s = 0.0;
            self.below_s = 0.0;
        }
        if !self.on && self.above_s >= 1.5 && self.dwell_s >= 10.0 {
            self.on = true;
            self.dwell_s = 0.0;
        } else if self.on && self.below_s >= 8.0 && self.dwell_s >= 10.0 {
            self.on = false;
            self.dwell_s = 0.0;
        }
    }
}

#[inline]
pub fn to_i16(x: f32) -> i16 {
    (x * 32767.0).round().clamp(-32768.0, 32767.0) as i16
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tone(len: usize, amp: f32, hz: f32, start: usize) -> Vec<f32> {
        (0..len).map(|i| amp * (2.0 * std::f32::consts::PI * hz * (i + start) as f32 / RATE).sin()).collect()
    }

    fn rms(x: &[f32]) -> f32 {
        (x.iter().map(|v| v * v).sum::<f32>() / x.len() as f32).sqrt()
    }

    #[test]
    fn soft_clip_is_linear_then_bounded() {
        assert_eq!(soft_clip(0.3), 0.3);
        assert!(soft_clip(10.0) <= 0.98 + 1e-6);
        assert!(soft_clip(-10.0) >= -0.98 - 1e-6);
        assert!(soft_clip(0.7) > 0.6 && soft_clip(0.7) < 0.7);
    }

    #[test]
    fn gate_opens_on_speech_and_closes_after_hold() {
        let mut gate = Gate::new();
        let p = GateParams { auto_level: false, ..GateParams::default() };
        // 1 s of silence stays closed.
        let mut silence = vec![0.0; 48_000];
        let r = gate.process(&p, &mut silence);
        assert!(!r.open);
        // Speech-band tone at -20 dBFS opens it, and the audio comes through.
        let mut loud = tone(9600, 0.1, 1000.0, 0);
        let r = gate.process(&p, &mut loud);
        assert!(r.open && r.speaking);
        assert!(rms(&loud[6000..]) > 0.05);
        // After the tone stops, it stays open through the hold time ...
        let mut quiet = vec![0.0; 4800];
        assert!(gate.process(&p, &mut quiet).open);
        // ... and closes after it.
        let mut quiet = vec![0.0; 24_000];
        let r = gate.process(&p, &mut quiet);
        assert!(!r.open);
        assert!(rms(&quiet[20_000..]) < 1e-4);
    }

    #[test]
    fn ptt_gates_on_the_key_and_keeps_a_short_tail() {
        let mut gate = Gate::new();
        let mut p = GateParams { mode: Mode::Ptt, auto_level: false, ..GateParams::default() };
        let mut buf = tone(480, 0.1, 1000.0, 0);
        assert!(!gate.process(&p, &mut buf).open);
        p.ptt_held = true;
        let mut buf = tone(4800, 0.1, 1000.0, 0);
        assert!(gate.process(&p, &mut buf).open);
        p.ptt_held = false;
        let mut buf = tone(48, 0.1, 1000.0, 0);
        assert!(gate.process(&p, &mut buf).open, "tail");
        let mut buf = tone(2400, 0.1, 1000.0, 0);
        assert!(!gate.process(&p, &mut buf).open);
    }

    #[test]
    fn mute_wins_even_in_open_mode() {
        let mut gate = Gate::new();
        let p = GateParams { mode: Mode::Open, muted: true, ..GateParams::default() };
        let mut buf = tone(4800, 0.2, 500.0, 0);
        assert!(!gate.process(&p, &mut buf).open);
        assert!(rms(&buf[2400..]) < 1e-4);
    }

    #[test]
    fn auto_level_lifts_quiet_speech_towards_the_target() {
        let mut gate = Gate::new();
        let p = GateParams { mode: Mode::Open, auto_level: true, ..GateParams::default() };
        let mut last = 0.0;
        for i in 0..400 {
            let mut buf = tone(480, 0.03, 700.0, i * 480);
            let r = gate.process(&p, &mut buf);
            last = r.gain_db;
        }
        // 0.03 amplitude sine is about -30 dBFS rms; target -18.
        assert!(last > 6.0 && last <= 24.0, "gain {last}");
    }

    #[test]
    fn noise_floor_switches_with_hysteresis() {
        let mut nf = NoiseFloor::new();
        let noise = |amp: f32, n: usize| -> Vec<f32> { (0..n).map(|i| amp * (((i * 7919) % 2001) as f32 / 1000.0 - 1.0)).collect() };
        // A quiet room (-75 dBFS) stays off.
        for _ in 0..200 {
            assert!(!nf.feed(&noise(0.0002, 4800)));
        }
        // A loud room (broadband ~-40 dBFS) turns it on after a while.
        let mut on = false;
        for _ in 0..300 {
            on = nf.feed(&noise(0.03, 4800));
        }
        assert!(on);
        // And back off once it is quiet for long enough.
        for _ in 0..400 {
            on = nf.feed(&noise(0.0002, 4800));
        }
        assert!(!on);
    }

    #[test]
    fn highshelf_attenuates_highs() {
        let mut f = VoiceFilter::new();
        let x = tone(9600, 0.5, 10_000.0, 0);
        let y: Vec<f32> = x.iter().map(|&v| f.run(v)).collect();
        assert!(rms(&y[4800..]) < rms(&x[4800..]) * 0.8);
        let mut f = VoiceFilter::new();
        let x = tone(9600, 0.5, 1000.0, 0);
        let y: Vec<f32> = x.iter().map(|&v| f.run(v)).collect();
        assert!((rms(&y[4800..]) / rms(&x[4800..]) - 1.0).abs() < 0.1);
    }
}
