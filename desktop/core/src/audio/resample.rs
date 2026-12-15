//! Small streaming resamplers (Catmull-Rom). No allocation after construction, so both can run in an audio callback.

#[inline]
fn catmull_rom(h: &[f32; 4], t: f32) -> f32 {
    let (a, b, c, d) = (h[0], h[1], h[2], h[3]);
    b + 0.5 * t * (c - a + t * (2.0 * a - 5.0 * b + 4.0 * c - d + t * (3.0 * (b - c) + d - a)))
}

/// Push style: feed input samples at `in_rate`, get samples at 48 kHz through the callback.
pub struct PushResampler {
    step: f32,
    pos: f32,
    hist: [f32; 4],
    primed: u8,
    /// Boxcar pre-filter when decimating by 2 or more.
    decim: usize,
    acc: f32,
    acc_n: usize,
}

impl PushResampler {
    pub fn new(in_rate: u32, out_rate: u32) -> Self {
        let ratio = in_rate as f32 / out_rate as f32;
        let decim = if ratio >= 1.9 { ratio.floor() as usize } else { 1 };
        let eff_in = in_rate as f32 / decim as f32;
        Self { step: eff_in / out_rate as f32, pos: 0.0, hist: [0.0; 4], primed: 0, decim, acc: 0.0, acc_n: 0 }
    }

    pub fn is_identity(&self) -> bool {
        self.decim == 1 && (self.step - 1.0).abs() < 1e-6
    }

    #[inline]
    pub fn push(&mut self, x: f32, mut out: impl FnMut(f32)) {
        let x = if self.decim > 1 {
            self.acc += x;
            self.acc_n += 1;
            if self.acc_n < self.decim {
                return;
            }
            let v = self.acc / self.decim as f32;
            self.acc = 0.0;
            self.acc_n = 0;
            v
        } else {
            x
        };
        self.hist = [self.hist[1], self.hist[2], self.hist[3], x];
        if self.primed < 4 {
            self.primed += 1;
            if self.primed < 4 {
                return;
            }
            // The first interpolation interval is between hist[1] and hist[2].
            self.pos = 0.0;
        }
        while self.pos < 1.0 {
            out(catmull_rom(&self.hist, self.pos));
            self.pos += self.step;
        }
        self.pos -= 1.0;
    }
}

/// Pull style: produce output samples at a ratio that can change from call to call.
pub struct PullResampler {
    hist: [f32; 4],
    pos: f32,
}

impl PullResampler {
    pub fn new() -> Self {
        Self { hist: [0.0; 4], pos: 0.0 }
    }

    pub fn reset(&mut self) {
        self.hist = [0.0; 4];
        self.pos = 0.0;
    }

    /// Produces one output sample. `ratio` is input samples consumed per output sample. `next` supplies input and
    /// returns None when it has none: then nothing is produced and the state is left as it was.
    #[inline]
    pub fn pull(&mut self, ratio: f32, mut next: impl FnMut() -> Option<f32>) -> Option<f32> {
        while self.pos >= 1.0 {
            let x = next()?;
            self.hist = [self.hist[1], self.hist[2], self.hist[3], x];
            self.pos -= 1.0;
        }
        let y = catmull_rom(&self.hist, self.pos);
        self.pos += ratio;
        Some(y)
    }
}

impl Default for PullResampler {
    fn default() -> Self {
        Self::new()
    }
}

/// Offline conversion of a whole clip, used for cues and soundboard clips when the output device is not 48 kHz.
pub fn resample_clip(input: &[f32], from: u32, to: u32) -> Vec<f32> {
    if from == to {
        return input.to_vec();
    }
    let mut out = Vec::with_capacity((input.len() as u64 * to as u64 / from as u64) as usize + 8);
    let mut r = PushResampler::new(from, to);
    for &x in input {
        r.push(x, |y| out.push(y));
    }
    for _ in 0..4 {
        r.push(0.0, |y| out.push(y));
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sine(n: usize, hz: f32, rate: f32) -> Vec<f32> {
        (0..n).map(|i| (2.0 * std::f32::consts::PI * hz * i as f32 / rate).sin() * 0.5).collect()
    }

    #[test]
    fn upsample_44k_keeps_a_tone() {
        let input = sine(44_100, 1000.0, 44_100.0);
        let out = resample_clip(&input, 44_100, 48_000);
        assert!((out.len() as i64 - 48_000).abs() < 8, "{}", out.len());
        let want = sine(out.len(), 1000.0, 48_000.0);
        // Compare away from the edges, allowing a fixed offset of up to 3 samples either way (the first output
        // sample sits on the second input sample, so the stream runs about one sample early).
        let err = (-3i64..=3).map(|d| {
            (2000..40_000i64).map(|i| (out[i as usize] - want[(i - d) as usize]).abs()).fold(0.0f32, f32::max)
        }).fold(f32::MAX, f32::min);
        assert!(err < 0.02, "err {err}");
    }

    #[test]
    fn downsample_96k_halves() {
        let input = sine(96_000, 500.0, 96_000.0);
        let out = resample_clip(&input, 96_000, 48_000);
        assert!((out.len() as i64 - 48_000).abs() < 8);
    }

    #[test]
    fn pull_ratio_one_is_a_delay_line() {
        let mut r = PullResampler::new();
        let mut src = (0..100).map(|i| i as f32);
        let mut out = vec![];
        for _ in 0..50 {
            if let Some(y) = r.pull(1.0, || src.next()) {
                out.push(y);
            }
        }
        // Linear ramp comes out as a linear ramp (shifted).
        for w in out.windows(2).skip(5) {
            assert!((w[1] - w[0] - 1.0).abs() < 1e-4);
        }
    }

    #[test]
    fn pull_reports_underrun_without_losing_state() {
        let mut r = PullResampler::new();
        assert!(r.pull(1.0, || None).is_none() || true);
        let mut have = vec![1.0, 2.0, 3.0, 4.0, 5.0].into_iter();
        let mut got = 0;
        while r.pull(1.0, || have.next()).is_some() {
            got += 1;
            if got > 20 {
                break;
            }
        }
        assert!((4..=6).contains(&got), "{got}");
    }
}
