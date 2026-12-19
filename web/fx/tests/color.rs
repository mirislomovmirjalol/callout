//! Tests of the colour voices: Megaphone and Underwater.
use callout_fx::fun::color::{Megaphone, Underwater};

const RATES: [f32; 4] = [8_000.0, 44_100.0, 48_000.0, 192_000.0];

fn mega(fs: f32) -> Box<Megaphone> {
    let mut m = Box::new(Megaphone::new());
    m.configure(fs);
    m
}
fn water(fs: f32) -> Box<Underwater> {
    let mut m = Box::new(Underwater::new());
    m.configure(fs);
    m
}

fn tone(fs: f32, hz: f32, amp: f32, n: usize) -> Vec<f32> {
    (0..n).map(|i| amp * (std::f32::consts::TAU * hz * i as f32 / fs).sin()).collect()
}

/// A voice-like signal: harmonics of f0 up to 3 kHz.
fn voiced(fs: f32, n: usize, amp: f32) -> Vec<f32> {
    let mut v = vec![0.0f32; n];
    let mut h = 1.0;
    while 120.0 * h < 3000.0f32.min(fs * 0.45) {
        for (i, s) in v.iter_mut().enumerate() {
            *s += (std::f32::consts::TAU * 120.0 * h * i as f32 / fs).sin() / h;
        }
        h += 1.0;
    }
    let p = v.iter().fold(0.0f32, |a, b| a.max(b.abs()));
    v.iter().map(|s| s * amp / p).collect()
}

fn blocks(input: &[f32], mut f: impl FnMut(&[f32], &mut [f32])) -> Vec<f32> {
    let mut out = vec![0.0; input.len()];
    for (s, d) in input.chunks(128).zip(out.chunks_mut(128)) {
        f(s, d);
    }
    out
}

fn rms(x: &[f32]) -> f32 {
    let t = &x[x.len() / 2..];
    (t.iter().map(|v| v * v).sum::<f32>() / t.len() as f32).sqrt()
}
fn peak(x: &[f32]) -> f32 {
    x.iter().fold(0.0f32, |a, b| a.max(b.abs()))
}

#[test]
fn finite_and_bounded_at_all_rates() {
    for &fs in &RATES {
        let n = (fs * 1.0) as usize;
        for amp in [0.05f32, 0.5, 1.0] {
            let input = voiced(fs, n, amp);
            let mut m = mega(fs);
            let o = blocks(&input, |s, d| m.run(s, d));
            assert!(o.iter().all(|v| v.is_finite()), "mega nan at {fs}");
            assert!(peak(&o) <= 1.0, "mega peak {} at {fs}", peak(&o));
            let mut w = water(fs);
            let o = blocks(&input, |s, d| w.run(s, d));
            assert!(o.iter().all(|v| v.is_finite()), "water nan at {fs}");
            assert!(peak(&o) <= 1.0, "water peak at {fs}");
        }
    }
}

#[test]
fn silence_gives_silence() {
    for &fs in &RATES {
        let z = vec![0.0f32; (fs * 3.0) as usize];
        let mut m = mega(fs);
        assert!(blocks(&z, |s, d| m.run(s, d)).iter().all(|v| *v == 0.0));
        let mut w = water(fs);
        assert!(blocks(&z, |s, d| w.run(s, d)).iter().all(|v| *v == 0.0), "bubbles in silence at {fs}");
    }
}

#[test]
fn bubbles_only_follow_speech_and_are_quiet() {
    let fs = 48_000.0;
    let mut w = water(fs);
    let mut input = voiced(fs, (fs * 2.0) as usize, 0.3);
    input.extend(vec![0.0; (fs * 3.0) as usize]);
    let o = blocks(&input, |s, d| w.run(s, d));
    // Long after speech ends (envelope released + any bubble finished + delay) it is exactly silent.
    let tail = &o[(fs * 2.8) as usize..];
    assert!(tail.iter().all(|v| v.abs() < 1e-4), "tail not silent, peak {}", peak(tail));
}

#[test]
fn megaphone_is_narrow_band() {
    let fs = 48_000.0;
    let n = fs as usize;
    let g = |hz: f32| {
        let mut m = mega(fs);
        rms(&blocks(&tone(fs, hz, 0.3, n), |s, d| m.run(s, d)))
    };
    let mid = g(1700.0);
    assert!(mid > 0.1, "mid too quiet {mid}");
    assert!(g(200.0) < 0.3 * mid, "200 Hz not attenuated: {} vs {mid}", g(200.0));
    assert!(g(8000.0) < 0.3 * mid, "8 kHz not attenuated");
}

#[test]
fn underwater_is_low_passed_and_keeps_level() {
    let fs = 48_000.0;
    let n = fs as usize;
    let g = |hz: f32| {
        let mut w = water(fs);
        rms(&blocks(&tone(fs, hz, 0.3, n), |s, d| w.run(s, d)))
    };
    let low = g(300.0);
    assert!(g(3000.0) < 0.1 * low, "3 kHz not attenuated: {} vs {low}", g(3000.0));
    // Level of voiced speech comparable to the input (within 6 dB).
    let input = voiced(fs, n, 0.3);
    let mut w = water(fs);
    let o = blocks(&input, |s, d| w.run(s, d));
    let r = rms(&o) / rms(&input);
    assert!(r > 0.5 && r < 2.0, "level ratio {r}");
}

#[test]
fn underwater_delay_is_small() {
    for &fs in &RATES {
        let w = water(fs);
        assert!(w.delay() / fs <= 0.004, "delay too long at {fs}");
        assert!(w.delay() > 0.0);
    }
}

#[test]
fn reset_works() {
    let fs = 48_000.0;
    let input = voiced(fs, 20_000, 0.5);
    let mut m = mega(fs);
    let a = blocks(&input, |s, d| m.run(s, d));
    m.reset();
    let b = blocks(&input, |s, d| m.run(s, d));
    assert_eq!(a, b);
    let mut w = water(fs);
    let _ = blocks(&input, |s, d| w.run(s, d));
    w.reset();
    let z = vec![0.0f32; 4096];
    assert!(blocks(&z, |s, d| w.run(s, d)).iter().all(|v| *v == 0.0));
}

#[test]
fn new_is_all_zero_bytes() {
    fn zero<T>(t: &T) -> bool {
        let p = t as *const T as *const u8;
        (0..std::mem::size_of::<T>()).all(|i| unsafe { *p.add(i) } == 0)
    }
    assert!(zero(&Megaphone::new()));
    assert!(zero(&Underwater::new()));
}
