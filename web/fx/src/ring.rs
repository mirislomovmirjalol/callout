//! Replay: a ring of the last 20 seconds of the room, mono, at half the sample rate (24 kHz for 48 kHz), and the
//! code that finds "the last 8 seconds of talking" in it: silence longer than 0.35 s is cut down, edges are faded.
//!
//! The storage is handed in by the caller (static arrays on WebAssembly, vectors in tests), so nothing here
//! allocates and nothing panics: every index is masked, every length is clamped.
use crate::math::{self, soft, TAU};

/// Frames in the ring (a power of two, so indexing is a mask). 2^19 frames are 21.8 s at 24 kHz.
pub const CAP: usize = 1 << 19;
/// Longest replay, in output frames: 8 s at 24 kHz plus the fades.
pub const OUT_CAP: usize = 8 * 24_000 + 2_400;
/// Analysis frames of 10 ms: 20 s and a little.
pub const FRAMES: usize = 2_100;
pub const KEEP_S: usize = 20;
const SEGMENTS: usize = 400;
const TAPS: usize = 23;

struct Half {
    h: [f32; TAPS],
    hist: [f32; 32],
    pos: usize,
    odd: bool,
}

impl Half {
    const fn new() -> Self {
        Half { h: [0.0; TAPS], hist: [0.0; 32], pos: 0, odd: false }
    }

    /// A 23-tap windowed-sinc low-pass at a quarter of the input rate (the half-band of a 2:1 decimator).
    fn configure(&mut self) {
        let mut sum = 0.0;
        for k in 0..TAPS {
            let m = k as f32 - 11.0;
            let sinc = if k == 11 { 1.0 } else { math::sin(math::PI * 0.5 * m) / (math::PI * 0.5 * m) };
            let win = 0.54 - 0.46 * math::cos(TAU * k as f32 / (TAPS as f32 - 1.0));
            self.h[k] = 0.5 * sinc * win;
            sum += self.h[k];
        }
        for k in 0..TAPS {
            self.h[k] /= sum;
        }
        self.hist = [0.0; 32];
        self.odd = false;
    }

    /// Takes one input sample; every second call returns one output sample.
    #[inline]
    fn push(&mut self, x: f32) -> Option<f32> {
        self.hist[self.pos & 31] = x;
        self.pos = self.pos.wrapping_add(1);
        self.odd = !self.odd;
        if !self.odd {
            return None;
        }
        let mut acc = 0.0;
        for k in 0..TAPS {
            acc += self.h[k] * self.hist[self.pos.wrapping_sub(1).wrapping_sub(k) & 31];
        }
        Some(acc)
    }
}

pub struct Ring<'a> {
    buf: &'a mut [i16],
    out: &'a mut [f32],
    energy: &'a mut [f32],
    flags: &'a mut [u8],
    total: u64,
    rate: u32,
    stages: u32,
    half: [Half; 2],
    /// Talking time found by the last `take`, in ms.
    talk_ms: u32,
    out_len: usize,
}

impl<'a> Ring<'a> {
    /// `buf.len()` must be a power of two. `energy` and `flags` must hold `FRAMES` entries, `out` `OUT_CAP`.
    pub fn new(buf: &'a mut [i16], out: &'a mut [f32], energy: &'a mut [f32], flags: &'a mut [u8]) -> Self {
        Ring { buf, out, energy, flags, total: 0, rate: 24_000, stages: 1, half: [Half::new(), Half::new()], talk_ms: 0, out_len: 0 }
    }

    pub fn init(&mut self, fs: f32) {
        // Two stages above 72 kHz, so the ring stays near 24 kHz.
        self.stages = if fs >= 72_000.0 { 2 } else { 1 };
        self.rate = (fs / (1u32 << self.stages) as f32) as u32;
        self.half[0].configure();
        self.half[1].configure();
        self.reset();
    }

    pub fn reset(&mut self) {
        self.total = 0;
        self.talk_ms = 0;
        self.out_len = 0;
    }

    /// Sample rate of the stored audio, and of what `take` returns.
    pub fn rate(&self) -> u32 {
        self.rate
    }

    pub fn out(&self) -> &[f32] {
        &self.out[..self.out_len.min(self.out.len())]
    }

    pub fn out_len(&self) -> usize {
        self.out_len
    }

    pub fn talk_ms(&self) -> u32 {
        self.talk_ms
    }

    /// Frames stored so far, capped at the ring size.
    pub fn stored(&self) -> usize {
        (self.total.min(self.cap() as u64)) as usize
    }

    fn cap(&self) -> usize {
        self.buf.len().min(CAP)
    }

    #[inline]
    fn store(&mut self, y: f32) {
        // A gentle knee above 0.7 so the sum of several loud voices does not crack.
        let a = if y < 0.0 { -y } else { y };
        let v = if a <= 0.7 { y } else { (0.7 + 0.3 * soft((a - 0.7) * (1.0 / 0.3))) * if y < 0.0 { -1.0 } else { 1.0 } };
        let mask = self.cap().wrapping_sub(1);
        let at = (self.total as usize) & mask;
        if let Some(slot) = self.buf.get_mut(at) {
            *slot = (math::clean(v) * 32767.0) as i16;
        }
        self.total = self.total.wrapping_add(1);
    }

    /// Adds mono input at the engine's sample rate.
    pub fn write(&mut self, input: &[f32]) {
        for &x in input {
            let x = math::clean(x);
            match self.half[0].push(x) {
                None => {}
                Some(a) => {
                    if self.stages == 1 {
                        self.store(a);
                    } else if let Some(b) = self.half[1].push(a) {
                        self.store(b);
                    }
                }
            }
        }
    }

    #[inline]
    fn frame_samples(&self) -> usize {
        ((self.rate / 100) as usize).max(1)
    }

    /// Frame `k` counted from the newest: its samples are `[total - f*(k+1), total - f*k)`.
    fn sample_at(&self, index: usize) -> i16 {
        // `index` counts back from the newest sample: 0 is the newest.
        let mask = self.cap().wrapping_sub(1);
        let at = (self.total as usize).wrapping_sub(1).wrapping_sub(index) & mask;
        self.buf.get(at).copied().unwrap_or(0)
    }

    /// Finds the last `max_ms` of talking. With `copy` it also writes it to `out`. Returns the talking time in ms
    /// (0 when there is none) and sets `talk_ms` and `out_len`.
    pub fn take(&mut self, max_ms: u32, copy: bool) -> u32 {
        self.talk_ms = 0;
        self.out_len = 0;
        let f = self.frame_samples();
        let frames = (self.stored() / f).min(FRAMES).min(self.energy.len()).min(self.flags.len());
        if frames == 0 {
            return 0;
        }

        // Loudness of every 10 ms frame, newest first, and a histogram of it in steps of 2 dB.
        let mut hist = [0u16; 64];
        for k in 0..frames {
            let mut sum = 0.0f32;
            for i in 0..f {
                let s = self.sample_at(k * f + i) as f32 * (1.0 / 32768.0);
                sum += s * s;
            }
            let e = sum / f as f32;
            self.energy[k] = e;
            // 10*log10(e) is about 3.01*log2(e). Bin 0 is -126 dB, bin 63 is 0 dB.
            let db = 3.0103 * log2(e + 1e-13);
            let bin = ((db + 126.0) * 0.5).clamp(0.0, 63.0) as usize;
            hist[bin] = hist[bin].saturating_add(1);
        }
        // The quiet floor is the 20th percentile; talking must be 12 dB above it, and at least -52 dBFS. The floor counts
        // only up to -48 dBFS, so a room where everybody talks all the time is not mistaken for noise.
        let mut seen = 0usize;
        let mut floor_db = -126.0f32;
        for (b, n) in hist.iter().enumerate() {
            seen += *n as usize;
            if seen * 5 >= frames {
                floor_db = b as f32 * 2.0 - 126.0;
                break;
            }
        }
        let thr_db = (floor_db + 12.0).clamp(-52.0, -36.0);
        let thr = pow10(thr_db * 0.1);
        for k in 0..frames {
            self.flags[k] = (self.energy[k] > thr) as u8;
        }
        // Words start and end softly: keep 3 frames before a voiced frame and 5 after.
        let mut hold = 0u8;
        for k in (0..frames).rev() {
            if self.flags[k] == 1 {
                hold = 5;
            } else if hold > 0 {
                self.flags[k] = 2;
                hold -= 1;
            }
        }
        hold = 0;
        for k in 0..frames {
            if self.flags[k] == 1 {
                hold = 3;
            } else if hold > 0 && self.flags[k] == 0 {
                self.flags[k] = 2;
                hold -= 1;
            }
        }
        // From here on 0 is silence and anything else is talking.

        let Some(newest) = (0..frames).find(|&k| self.flags[k] != 0) else {
            return 0;
        };
        let target = (max_ms as usize / 10).max(1);
        // A short tail after the last word, so it does not end on a hard cut.
        let first = newest - newest.min(8);

        // Walk back in time (frame numbers grow), keeping talk and short pauses and cutting a silence longer than
        // 0.35 s down to 10 frames on each side. `segs` holds [newer, older) frame ranges, newest first.
        let mut segs = [(0usize, 0usize); SEGMENTS];
        let mut n = 0usize;
        let mut kept = 0usize;
        let mut k = first;
        let mut open = first;
        while k < frames && kept < target && n + 1 < SEGMENTS {
            if self.flags[k] != 0 {
                kept += 1;
                k += 1;
                continue;
            }
            let mut e = k;
            while e < frames && self.flags[e] == 0 {
                e += 1;
            }
            if e >= frames {
                break; // only silence is older than this: nothing more to play
            }
            if e - k <= 35 {
                kept += e - k;
                k = e;
            } else {
                segs[n] = (open, k + 10);
                n += 1;
                kept += 20;
                open = e - 10;
                k = e;
            }
        }
        segs[n] = (open, k.min(frames));
        n += 1;
        // Drop whatever is over the target from the oldest end.
        let mut total: usize = segs[..n].iter().map(|s| s.1.saturating_sub(s.0)).sum();
        let mut s = n;
        while total > target && s > 0 {
            s -= 1;
            let len = segs[s].1.saturating_sub(segs[s].0);
            let cut = (total - target).min(len);
            segs[s].1 -= cut;
            total -= cut;
        }
        let mut talk_frames = 0usize;
        for &(a, b) in &segs[..n] {
            for k in a..b.min(frames) {
                talk_frames += (self.flags[k] == 1) as usize;
            }
        }
        self.talk_ms = (talk_frames * 10) as u32;
        if !copy {
            return self.talk_ms;
        }

        // Oldest segment first.
        let fade = f; // 10 ms
        let mut at = 0usize;
        for s in (0..n).rev() {
            let (a, b) = segs[s];
            if b <= a {
                continue;
            }
            let from = b * f; // samples back from the newest: the older edge
            let len = (b - a) * f;
            if at + len > self.out.len() {
                break;
            }
            for i in 0..len {
                let v = self.sample_at(from - 1 - i) as f32 * (1.0 / 32768.0);
                let up = if i < fade { i as f32 / fade as f32 } else { 1.0 };
                let down = if len - 1 - i < fade { (len - 1 - i) as f32 / fade as f32 } else { 1.0 };
                self.out[at + i] = v * up * down;
            }
            at += len;
        }
        self.out_len = at;
        self.talk_ms
    }
}

/// log2 within about 0.09, from the exponent and mantissa bits.
fn log2(x: f32) -> f32 {
    let b = x.to_bits();
    let e = ((b >> 23) & 0xff) as i32 - 127;
    let m = f32::from_bits((b & 0x007f_ffff) | 0x3f80_0000) - 1.0;
    e as f32 + m * (1.0 + 0.346 * (1.0 - m))
}

/// 10^x for the small range used here (-13 .. 0), by repeated squaring of 10^0.25.
fn pow10(x: f32) -> f32 {
    let mut y = 1.0f32;
    let mut e = x;
    let q = 1.778_279_4f32; // 10^0.25
    while e <= -0.25 {
        y /= q;
        e += 0.25;
    }
    // 10^e for e in (-0.25, 0], second-order series of exp(e ln 10)
    let t = e * 2.302_585_1;
    y * (1.0 + t + 0.5 * t * t + t * t * t * (1.0 / 6.0))
}
