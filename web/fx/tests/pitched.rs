//! Tests of the pitched fun voices (Demon, Chipmunk, Alien).
use callout_fx::fun::pitched::{Alien, Chipmunk, Demon};

trait V {
    fn cfg(&mut self, fs: f32);
    fn rst(&mut self);
    fn go(&mut self, src: &[f32], dst: &mut [f32]);
}
macro_rules! imp {
    ($t:ty) => {
        impl V for $t {
            fn cfg(&mut self, fs: f32) {
                self.configure(fs)
            }
            fn rst(&mut self) {
                self.reset()
            }
            fn go(&mut self, src: &[f32], dst: &mut [f32]) {
                self.run(src, dst)
            }
        }
    };
}
imp!(Demon);
imp!(Chipmunk);
imp!(Alien);

fn make(kind: usize, fs: f32) -> Box<dyn V> {
    let mut v: Box<dyn V> = match kind {
        0 => Box::new(Demon::new()),
        1 => Box::new(Chipmunk::new()),
        _ => Box::new(Alien::new()),
    };
    v.cfg(fs);
    v.rst();
    v
}

fn run(v: &mut dyn V, x: &[f32]) -> Vec<f32> {
    let mut out = vec![0.0; x.len()];
    for (s, d) in x.chunks(128).zip(out.chunks_mut(128)) {
        v.go(s, d);
    }
    out
}

/// A voiced test signal: harmonics of f0 with a speech-like falling spectrum and a slow level wobble.
fn voiced(fs: f32, f0: f32, secs: f32) -> Vec<f32> {
    let n = (fs * secs) as usize;
    (0..n)
        .map(|i| {
            let t = i as f32 / fs;
            let mut s = 0.0;
            for h in 1..=12 {
                let hf = f0 * h as f32;
                if hf < fs * 0.45 {
                    s += (6.2831853 * hf * t).sin() / (h as f32).powf(1.1);
                }
            }
            0.3 * s * (0.8 + 0.2 * (6.2831853 * 3.0 * t).sin())
        })
        .collect()
}

fn rms(x: &[f32]) -> f32 {
    (x.iter().map(|v| v * v).sum::<f32>() / x.len() as f32).sqrt()
}

/// Strongest normalised autocorrelation lag in [lo_hz, hi_hz], as a frequency.
fn pitch(x: &[f32], fs: f32, lo_hz: f32, hi_hz: f32) -> f32 {
    let (mut best, mut bl) = (-2.0f32, 0usize);
    let n = x.len();
    for lag in (fs / hi_hz) as usize..=(fs / lo_hz) as usize {
        let (mut d, mut a, mut b) = (0.0f64, 1e-9f64, 1e-9f64);
        for i in 0..n - lag {
            d += (x[i] * x[i + lag]) as f64;
            a += (x[i] * x[i]) as f64;
            b += (x[i + lag] * x[i + lag]) as f64;
        }
        let c = (d / (a * b).sqrt()) as f32;
        if c > best {
            best = c;
            bl = lag;
        }
    }
    fs / bl as f32
}

const FS: f32 = 48_000.0;

#[test]
fn ratios_land() {
    let f0 = 120.0;
    let x = voiced(FS, f0, 1.5);
    // Skip the first 0.5 s (shifter delay and settling); analyse 0.5 s.
    let seg = |y: &[f32]| y[24_000..48_000].to_vec();
    let c = run(&mut *make(1, FS), &x);
    let p = pitch(&seg(&c), FS, 150.0, 400.0);
    println!("chipmunk pitch {p} ratio {}", p / f0);
    assert!((p / f0 - 1.85).abs() < 0.12, "chipmunk ratio {}", p / f0);
    let d = run(&mut *make(0, FS), &x);
    let p = pitch(&seg(&d), FS, 50.0, 110.0);
    println!("demon pitch {p} ratio {}", p / f0);
    assert!((p / f0 - 0.62).abs() < 0.06, "demon ratio {}", p / f0);
    let a = run(&mut *make(2, FS), &x);
    let p = pitch(&seg(&a), FS, 100.0, 200.0);
    println!("alien pitch {p} ratio {}", p / f0);
    assert!((p / f0 - 1.12).abs() < 0.12, "alien ratio {}", p / f0);
}

#[test]
fn bounded_finite_and_loud_enough() {
    for fs in [8_000.0f32, 44_100.0, 48_000.0, 192_000.0] {
        let x = voiced(fs, 120.0, 1.0);
        for k in 0..3 {
            let y = run(&mut *make(k, fs), &x);
            assert!(y.iter().all(|v| v.is_finite()), "voice {k} fs {fs}");
            let peak = y.iter().fold(0.0f32, |m, v| m.max(v.abs()));
            assert!(peak <= 1.0, "voice {k} fs {fs} peak {peak}");
            let h = y.len() / 2;
            let ratio = rms(&y[h..]) / rms(&x[h..]);
            println!("voice {k} fs {fs} peak {peak:.2} rms ratio {ratio:.2}");
            assert!(ratio > 0.7 && ratio < 1.4, "voice {k} fs {fs} loudness ratio {ratio}");
        }
    }
}

#[test]
fn hot_input_stays_bounded() {
    let x: Vec<f32> = voiced(FS, 150.0, 0.5).iter().map(|v| v * 12.0).collect();
    for k in 0..3 {
        let y = run(&mut *make(k, FS), &x);
        assert!(y.iter().all(|v| v.is_finite() && v.abs() <= 1.0));
    }
}

#[test]
fn silence_is_silence() {
    for fs in [8_000.0f32, 48_000.0, 192_000.0] {
        for k in 0..3 {
            let mut v = make(k, fs);
            let x = voiced(fs, 120.0, 0.3);
            run(&mut *v, &x);
            let y = run(&mut *v, &vec![0.0; (fs * 1.5) as usize]);
            let tail = &y[(fs * 0.5) as usize..];
            assert!(tail.iter().all(|s| *s == 0.0 || s.abs() < 1e-6), "voice {k} fs {fs}");
            let y = run(&mut *make(k, fs), &vec![0.0; 4096]);
            assert!(y.iter().all(|s| *s == 0.0), "voice {k} fs {fs} from cold");
        }
    }
}

#[test]
fn reset_clears_state() {
    let x = voiced(FS, 120.0, 0.4);
    for k in 0..3 {
        let mut v = make(k, FS);
        let first = run(&mut *v, &x);
        v.rst();
        let second = run(&mut *v, &x);
        let diff = first.iter().zip(&second).fold(0.0f32, |m, (a, b)| m.max((a - b).abs()));
        assert!(diff < 1e-4, "voice {k} diff {diff}");
        v.rst();
        let z = run(&mut *v, &vec![0.0; 2000]);
        assert!(z.iter().all(|s| *s == 0.0), "voice {k} not silent after reset");
    }
}

#[test]
fn delays_are_small() {
    let mut d = Demon::new();
    d.configure(FS);
    let mut c = Chipmunk::new();
    c.configure(FS);
    let mut a = Alien::new();
    a.configure(FS);
    for (n, de, mx) in [("demon", d.delay(), d.max_delay()), ("chip", c.delay(), c.max_delay()), ("alien", a.delay(), a.max_delay())] {
        println!("{n}: delay {:.1} ms, max {:.1} ms", de / 48.0, mx / 48.0);
        assert!(de > 0.0 && mx >= de && mx / 48.0 < 25.0);
    }
    d.feed(&[0.0; 64]);
    c.feed(&[0.0; 64]);
    a.feed(&[0.0; 64]);
}
