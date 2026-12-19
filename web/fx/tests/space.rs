//! Tests of the Stadium and Ghost voices.
use callout_fx::fun::space::{Ghost, Stadium};

trait V {
    fn make(fs: f32) -> Box<Self>;
    fn go(&mut self, s: &[f32], d: &mut [f32]);
    fn rst(&mut self);
}
impl V for Stadium {
    fn make(fs: f32) -> Box<Self> {
        let mut v = Box::new(Stadium::new());
        v.configure(fs);
        v
    }
    fn go(&mut self, s: &[f32], d: &mut [f32]) {
        self.run(s, d)
    }
    fn rst(&mut self) {
        self.reset()
    }
}
impl V for Ghost {
    fn make(fs: f32) -> Box<Self> {
        let mut v = Box::new(Ghost::new());
        v.configure(fs);
        v
    }
    fn go(&mut self, s: &[f32], d: &mut [f32]) {
        self.run(s, d)
    }
    fn rst(&mut self) {
        self.reset()
    }
}

fn process<T: V>(v: &mut T, input: &[f32]) -> Vec<f32> {
    let mut out = vec![0.0; input.len()];
    for (s, d) in input.chunks(128).zip(out.chunks_mut(128)) {
        v.go(s, d);
    }
    out
}

fn noise(n: usize, amp: f32) -> Vec<f32> {
    let mut r = 0x9e37_79b9u32;
    (0..n)
        .map(|_| {
            r ^= r << 13;
            r ^= r >> 17;
            r ^= r << 5;
            ((r >> 8) as f32 / 8_388_608.0 - 1.0) * amp
        })
        .collect()
}

/// Speech-like: noise-ish tone bursts.
fn speechy(n: usize, fs: f32) -> Vec<f32> {
    let nz = noise(n, 0.1);
    (0..n)
        .map(|i| {
            let t = i as f32 / fs;
            let gate = if (t * 2.0).fract() < 0.6 { 1.0 } else { 0.0 };
            gate * (0.3 * (6.2831853 * 180.0 * t).sin() + 0.15 * (6.2831853 * 900.0 * t).sin() + nz[i])
        })
        .collect()
}

fn rms(x: &[f32]) -> f32 {
    (x.iter().map(|v| v * v).sum::<f32>() / x.len() as f32).sqrt()
}

fn finite_bounded<T: V>() {
    for fs in [8_000.0, 44_100.0, 48_000.0, 192_000.0] {
        let mut v = T::make(fs);
        let loud: Vec<f32> = noise(fs as usize, 1.0);
        let out = process(&mut *v, &loud);
        assert!(out.iter().all(|x| x.is_finite() && x.abs() <= 1.0), "fs {fs}");
        let sp = speechy(fs as usize * 2, fs);
        let out = process(&mut *v, &sp);
        assert!(out.iter().all(|x| x.is_finite() && x.abs() <= 1.0), "fs {fs}");
    }
}

fn silence_after_tail<T: V>() {
    for fs in [8_000.0, 44_100.0, 48_000.0, 192_000.0] {
        let mut v = T::make(fs);
        let n = fs as usize;
        let mut input = speechy(n, fs);
        input.extend(vec![0.0; n * 5]);
        let out = process(&mut *v, &input);
        let tail = &out[n + n * 4 + n / 2..];
        let peak = tail.iter().fold(0.0f32, |a, b| a.max(b.abs()));
        assert!(peak < 1e-6, "fs {fs} tail peak {peak}");
        // And it did make a tail.
        let early = rms(&out[n + n / 10..n + n / 2]);
        assert!(early > 1e-4, "fs {fs} early tail {early}");
        // Pure silence in, exact silence out.
        let mut w = T::make(fs);
        let z = process(&mut *w, &vec![0.0; 4096]);
        assert!(z.iter().all(|&x| x == 0.0));
    }
}

fn zero_latency<T: V>() {
    for fs in [8_000.0, 48_000.0, 192_000.0] {
        let mut v = T::make(fs);
        let mut input = vec![0.0; 4096];
        input[0] = 0.5;
        let out = process(&mut *v, &input);
        assert!(out[0].abs() > 0.05, "fs {fs} first sample {}", out[0]);
    }
}

fn reset_clears<T: V>() {
    let fs = 48_000.0;
    let mut v = T::make(fs);
    process(&mut *v, &noise(48_000, 0.5));
    v.rst();
    let out = process(&mut *v, &vec![0.0; 8192]);
    assert!(out.iter().all(|&x| x == 0.0));
}

fn loudness<T: V>() {
    let fs = 48_000.0;
    let mut v = T::make(fs);
    let input = speechy(fs as usize * 4, fs);
    let out = process(&mut *v, &input);
    let (a, b) = (rms(&input), rms(&out));
    let r = b / a;
    assert!(r > 0.5 && r < 1.6, "rms ratio {r}");
}

#[test]
fn stadium() {
    finite_bounded::<Stadium>();
    silence_after_tail::<Stadium>();
    zero_latency::<Stadium>();
    reset_clears::<Stadium>();
    loudness::<Stadium>();
}

#[test]
fn ghost() {
    finite_bounded::<Ghost>();
    silence_after_tail::<Ghost>();
    zero_latency::<Ghost>();
    reset_clears::<Ghost>();
    loudness::<Ghost>();
}

#[test]
fn echoes_are_there() {
    let fs = 48_000.0;
    let mut v = Stadium::make(fs);
    let mut input = vec![0.0; 24_000];
    input[0] = 0.5;
    let out = process(&mut *v, &input);
    let at = |c: f32| out[(c * fs) as usize - 30..(c * fs) as usize + 30].iter().fold(0.0f32, |a, b| a.max(b.abs()));
    assert!(at(0.09) > 0.02 && at(0.135) > 0.02);
}
