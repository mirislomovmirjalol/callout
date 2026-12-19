//! Tests of the voice changer and the Replay ring with synthetic signals. Run with `cargo test --release`
//! (debug works too, only slower).
use callout_fx::ring::{Ring, CAP, FRAMES, OUT_CAP};
use callout_fx::voices::Fx;

const FS: f32 = 48_000.0;
const VOICES: usize = 13;
const NAMES: [&str; VOICES] = [
    "normal", "deep", "giant", "high", "radio", "robot", "demon", "chipmunk", "alien", "stadium", "megaphone", "underwater", "ghost",
];

fn fx(fs: f32) -> Box<Fx> {
    let mut f = Box::new(Fx::new());
    f.init(fs);
    f
}

/// Runs a signal through the voice changer in blocks of 128 frames; `switches` lists (frame, voice) changes.
fn run(f: &mut Fx, input: &[f32], voice: usize, switches: &[(usize, usize)]) -> Vec<f32> {
    f.set_voice(voice);
    let mut out = Vec::with_capacity(input.len());
    let mut block = [0.0f32; 128];
    for (b, chunk) in input.chunks(128).enumerate() {
        for &(at, v) in switches {
            if at / 128 == b {
                f.set_voice(v);
            }
        }
        let n = chunk.len();
        block[..n].copy_from_slice(chunk);
        f.process(&mut block[..n]);
        out.extend_from_slice(&block[..n]);
    }
    out
}

/// A voice-like signal: harmonics of `f0` falling off as 1/h up to 4 kHz, peak `amp`.
fn voiced(f0: f32, n: usize, amp: f32) -> Vec<f32> {
    let mut v: Vec<f32> = (0..n)
        .map(|i| {
            let t = i as f32 / FS;
            let mut s = 0.0;
            let mut h = 1.0;
            while h * f0 < 4000.0 {
                s += (std::f32::consts::TAU * h * f0 * t).sin() / h;
                h += 1.0;
            }
            s
        })
        .collect();
    let peak = v.iter().fold(0.0f32, |a, &x| a.max(x.abs()));
    v.iter_mut().for_each(|x| *x *= amp / peak);
    v
}

struct Lcg(u32);
impl Lcg {
    fn next(&mut self) -> f32 {
        self.0 = self.0.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        (self.0 >> 8) as f32 / 8_388_608.0 - 1.0
    }
}

/// Pitch of a periodic signal by normalised autocorrelation, in Hz, taken from the middle of `x`.
fn pitch(x: &[f32]) -> f32 {
    pitch_q(x).0
}

/// Pitch and how periodic the signal is there (1 is perfectly periodic).
fn pitch_q(x: &[f32]) -> (f32, f32) {
    let start = x.len() / 3;
    let win = 4096;
    let seg = &x[start..start + win + 1200];
    let lo = (FS / 700.0) as usize;
    let hi = (FS / 60.0) as usize;
    let mut r = vec![0.0f32; hi + 2];
    for lag in lo..=hi {
        let (mut d, mut a, mut b) = (0.0f32, 1e-9f32, 1e-9f32);
        for i in 0..win {
            d += seg[i] * seg[i + lag];
            a += seg[i] * seg[i];
            b += seg[i + lag] * seg[i + lag];
        }
        r[lag] = d / (a * b).sqrt();
    }
    let top = r[lo..=hi].iter().cloned().fold(-1.0f32, f32::max);
    let lag = (lo..=hi).find(|&l| r[l] >= 0.93 * top && r[l] >= r[l - 1] && r[l] >= r[l + 1]).unwrap();
    // parabolic refinement
    let (a, b, c) = (r[lag - 1], r[lag], r[lag + 1]);
    let shift = 0.5 * (a - c) / (a - 2.0 * b + c);
    (FS / (lag as f32 + shift), top)
}

/// RMS envelope in steps of `hop` frames, window `win` frames.
fn envelope(x: &[f32], hop: usize, win: usize) -> Vec<f32> {
    (0..x.len().saturating_sub(win) / hop)
        .map(|k| {
            let s = &x[k * hop..k * hop + win];
            (s.iter().map(|v| v * v).sum::<f32>() / win as f32).sqrt()
        })
        .collect()
}

/// Lag (in envelope steps) at which `b` best matches `a`, and the correlation there. Positive: b is later.
fn best_lag(a: &[f32], b: &[f32], max_lag: usize) -> (i32, f32) {
    let mut best = (0, -2.0f32);
    for lag in -(max_lag as i32)..=max_lag as i32 {
        let (mut d, mut ea, mut eb) = (0.0f32, 1e-12f32, 1e-12f32);
        for i in 0..a.len() {
            let j = i as i32 + lag;
            if j < 0 || j as usize >= b.len() {
                continue;
            }
            d += a[i] * b[j as usize];
            ea += a[i] * a[i];
            eb += b[j as usize] * b[j as usize];
        }
        let c = d / (ea * eb).sqrt();
        if c > best.1 {
            best = (lag, c);
        }
    }
    best
}

#[test]
fn pitch_ratio_is_right_for_male_and_female_voices() {
    for (voice, ratio) in [(1usize, 0.80f32), (2, 0.65), (3, 1.40)] {
        for f0 in [100.0f32, 140.0, 200.0, 260.0] {
            let mut f = fx(FS);
            let input = voiced(f0, 48_000, 0.4);
            let out = run(&mut f, &input, voice, &[]);
            let got = pitch(&out);
            let want = f0 * ratio;
            let err = (got / want - 1.0).abs();
            println!("{} f0 {f0}: wanted {want:.1} got {got:.1} ({:.1}%)", NAMES[voice], err * 100.0);
            assert!(err < 0.04, "{} at {f0} Hz: wanted {want:.1} Hz, got {got:.1} Hz", NAMES[voice]);
        }
    }
}

#[test]
fn a_pure_tone_stays_a_clean_tone() {
    // Zero crossings give the frequency; a stable amplitude shows the splices do not beat.
    for (voice, ratio) in [(1usize, 0.80f32), (2, 0.65), (3, 1.40)] {
        let mut f = fx(FS);
        let input: Vec<f32> = (0..48_000).map(|i| 0.5 * (std::f32::consts::TAU * 220.0 * i as f32 / FS).sin()).collect();
        let out = run(&mut f, &input, voice, &[]);
        let seg = &out[12_000..44_000];
        let crossings = seg.windows(2).filter(|w| w[0] <= 0.0 && w[1] > 0.0).count() as f32;
        let hz = crossings / (seg.len() as f32 / FS);
        assert!((hz / (220.0 * ratio) - 1.0).abs() < 0.03, "{}: {hz} Hz", NAMES[voice]);
        let env = envelope(seg, 480, 480);
        let (lo, hi) = env.iter().fold((9.0f32, 0.0f32), |(l, h), &e| (l.min(e), h.max(e)));
        assert!(lo > 0.6 * hi, "{}: level wanders between {lo} and {hi}", NAMES[voice]);
    }
}

#[test]
fn nothing_goes_wrong_with_hostile_input() {
    let mut rng = Lcg(7);
    for voice in 0..VOICES {
        let mut f = fx(FS);
        f.set_voice(voice);
        let mut block = [0.0f32; 128];
        for b in 0..3000 {
            for (i, x) in block.iter_mut().enumerate() {
                *x = match (b + i) % 97 {
                    0 => f32::NAN,
                    1 => f32::INFINITY,
                    2 => f32::NEG_INFINITY,
                    3 => 1e30,
                    4 => -1e30,
                    _ => rng.next() * 2.0,
                };
            }
            f.process(&mut block);
            for &y in &block {
                assert!(y.is_finite() && y.abs() <= 1.0, "{} gave {y}", NAMES[voice]);
            }
            if b % 400 == 399 {
                f.set_voice((voice + b / 400) % VOICES);
            }
        }
    }
}

#[test]
fn silence_in_gives_silence_out() {
    for voice in 0..VOICES {
        let mut f = fx(FS);
        let out = run(&mut f, &vec![0.0; 48_000], voice, &[]);
        let peak = out.iter().fold(0.0f32, |a, &x| a.max(x.abs()));
        assert!(peak == 0.0, "{}: silence became {peak}", NAMES[voice]);
    }
    // After a voice has spoken, the room goes quiet again: the radio's hiss must go with the voice.
    let mut f = fx(FS);
    let mut input = voiced(150.0, 24_000, 0.4);
    input.extend(vec![0.0; 72_000]);
    for voice in 1..VOICES {
        let out = run(&mut f, &input, voice, &[]);
        let tail = &out[out.len() - 24_000..];
        let peak = tail.iter().fold(0.0f32, |a, &x| a.max(x.abs()));
        // A room may ring on (Ghost has a 2.4 s tail, still 0.04 after 3 s of a loud voice); everything else is dead quiet.
        let limit = if matches!(voice, 9 | 12) { 0.08 } else { 1e-4 };
        assert!(peak < limit, "{}: {peak} left after the talking stopped", NAMES[voice]);
    }
}

/// Largest step between neighbouring samples.
fn max_step(x: &[f32]) -> f32 {
    x.windows(2).fold(0.0f32, |a, w| a.max((w[1] - w[0]).abs()))
}

#[test]
fn switching_voices_never_clicks() {
    let input = voiced(130.0, 48_000 * 4, 0.5);
    // What each voice does by itself sets the limit for "a click".
    let mut steady = 0.0f32;
    for voice in 0..VOICES {
        let mut f = fx(FS);
        let out = run(&mut f, &input, voice, &[]);
        steady = steady.max(max_step(&out[24_000..]));
    }
    // Every ordered pair, switched mid-speech, and then rapid-fire switching every 7 ms.
    for from in 0..VOICES {
        for to in 0..VOICES {
            let mut f = fx(FS);
            let out = run(&mut f, &input, from, &[(96_000, to)]);
            let step = max_step(&out[90_000..110_000]);
            assert!(step <= steady * 1.5 + 0.02, "{} -> {}: step {step} against {steady}", NAMES[from], NAMES[to]);
        }
    }
    let mut f = fx(FS);
    let switches: Vec<(usize, usize)> = (0..400).map(|k| (48_000 + k * 336, (k * 5 + 1) % VOICES)).collect();
    let out = run(&mut f, &input, 0, &switches);
    let step = max_step(&out[40_000..]);
    assert!(step <= steady * 1.5 + 0.02, "rapid switching: step {step} against {steady}");
}

/// Short, short, long, "flash": three tone bursts and a hiss-vowel-hiss word, in silence between.
fn callout() -> (Vec<f32>, Vec<(f32, f32)>) {
    let mut x = vec![0.0f32; (0.2 * FS) as usize];
    let mut marks = Vec::new();
    let mut rng = Lcg(3);
    let mut add = |x: &mut Vec<f32>, ms: f32, kind: u8| {
        let n = (ms * 0.001 * FS) as usize;
        let start = x.len();
        let f0 = 130.0;
        for i in 0..n {
            let t = (start + i) as f32 / FS;
            let edge = ((i.min(n - 1 - i)) as f32 / (0.008 * FS)).min(1.0);
            let mut v = 0.0;
            if kind == 0 {
                let mut h = 1.0;
                while h * f0 < 3500.0 {
                    v += (std::f32::consts::TAU * h * f0 * t).sin() / h;
                    h += 1.0;
                }
                v *= 0.12;
            } else {
                v = rng.next() * 0.25;
            }
            x.push(v * edge);
        }
        marks.push((start as f32 / FS, (start + n) as f32 / FS));
    };
    let gap = |x: &mut Vec<f32>, ms: f32| x.extend(vec![0.0; (ms * 0.001 * FS) as usize]);
    add(&mut x, 90.0, 0);
    gap(&mut x, 110.0);
    add(&mut x, 90.0, 0);
    gap(&mut x, 110.0);
    add(&mut x, 320.0, 0);
    gap(&mut x, 260.0);
    add(&mut x, 110.0, 1); // "f"
    add(&mut x, 150.0, 0); // "la"
    add(&mut x, 120.0, 1); // "sh"
    gap(&mut x, 300.0);
    (x, marks)
}

/// Starts and ends of the loud stretches of an envelope (hop 1 ms), in seconds, merged over gaps under 40 ms.
fn stretches(env: &[f32], level: f32) -> Vec<(f32, f32)> {
    let mut v: Vec<(f32, f32)> = Vec::new();
    let mut start = None;
    for (i, &e) in env.iter().enumerate() {
        let on = e > level;
        match (on, start) {
            (true, None) => start = Some(i),
            (false, Some(s)) => {
                v.push((s as f32 * 0.001, i as f32 * 0.001));
                start = None;
            }
            _ => {}
        }
    }
    let mut merged: Vec<(f32, f32)> = Vec::new();
    for s in v {
        match merged.last_mut() {
            Some(last) if s.0 - last.1 < 0.04 => last.1 = s.1,
            _ => merged.push(s),
        }
    }
    merged
}

#[test]
fn a_callout_stays_recognisable_in_every_voice() {
    let (input, _) = callout();
    let env_in = envelope(&input, 48, 96);
    let truth = stretches(&env_in, 0.02);
    // short, short, long, then f-la-sh as one word
    assert_eq!(truth.len(), 4, "{truth:?}");
    for voice in 0..VOICES {
        let mut f = fx(FS);
        let out = run(&mut f, &input, voice, &[]);
        let env = envelope(&out, 48, 96);
        let (lag, corr) = best_lag(&env_in, &env, 30);
        let level = 0.35 * env.iter().cloned().fold(0.0f32, f32::max).min(0.4);
        let got = stretches(&env, level.max(0.01));
        println!("{}: envelope match {corr:.3} at {lag} ms, stretches {got:?}", NAMES[voice]);
        // Room and water voices smear the beats on purpose, so they only have to follow the talking; the rest keep the beats.
        let room = matches!(voice, 9 | 11 | 12);
        assert!(corr > if room { 0.5 } else if voice >= 6 { 0.8 } else { 0.85 }, "{}: envelope match only {corr}", NAMES[voice]);
        if room {
            continue;
        }
        assert_eq!(got.len(), 4, "{}: {} beats instead of 4: {got:?}", NAMES[voice], got.len());
        for (g, t) in got.iter().zip(truth.iter()) {
            let (dur_g, dur_t) = (g.1 - g.0, t.1 - t.0);
            assert!((dur_g - dur_t).abs() < 0.04, "{}: a beat of {dur_t:.3} s became {dur_g:.3} s", NAMES[voice]);
        }
    }
}

#[test]
fn the_added_delay_is_what_we_say_it_is() {
    let (input, _) = callout();
    let env_in = envelope(&input, 48, 96);
    for voice in 0..VOICES {
        let mut f = fx(FS);
        let out = run(&mut f, &input, voice, &[]);
        let (lag, _) = best_lag(&env_in, &envelope(&out, 48, 96), 40);
        let measured_ms = lag as f32;
        let said_ms = f.delay() / FS * 1000.0;
        println!("{}: measured {measured_ms} ms, mean {said_ms:.1} ms, worst {:.1} ms", NAMES[voice], f.max_delay() / FS * 1000.0);
        match voice {
            1..=3 | 6..=8 | 11 => {
                assert!(f.max_delay() <= 0.0205 * FS, "{} may add up to {} samples", NAMES[voice], f.max_delay());
                assert!((measured_ms - said_ms).abs() <= 4.0, "{}: said {said_ms:.1} ms, measured {measured_ms} ms", NAMES[voice]);
            }
            9 | 12 => {}
            _ => assert!(measured_ms.abs() <= 1.0, "{} should add no delay, measured {measured_ms} ms", NAMES[voice]),
        }
    }
}

#[test]
fn an_impulse_through_radio_and_robot_comes_out_at_once() {
    for voice in [4usize, 5] {
        let mut f = fx(FS);
        let mut input = vec![0.0f32; 4800];
        input[2400] = 0.9;
        let out = run(&mut f, &input, voice, &[]);
        let at = out.iter().enumerate().fold((0, 0.0f32), |a, (i, &x)| if x.abs() > a.1 { (i, x.abs()) } else { a }).0;
        assert!(at >= 2400 && at <= 2400 + 48, "{}: the peak is {} frames late", NAMES[voice], at as i32 - 2400);
    }
}

#[test]
fn other_sample_rates_work() {
    for fs in [44_100.0f32, 32_000.0, 96_000.0] {
        for voice in 1..VOICES {
            let mut f = fx(fs);
            let mut out_peak = 0.0f32;
            let n = (fs * 1.5) as usize;
            let input: Vec<f32> = (0..n).map(|i| 0.4 * (std::f32::consts::TAU * 180.0 * i as f32 / fs).sin()).collect();
            let out = run(&mut f, &input, voice, &[]);
            for &y in &out {
                assert!(y.is_finite() && y.abs() <= 1.0);
                out_peak = out_peak.max(y.abs());
            }
            assert!(out_peak > 0.05, "{} at {fs} Hz is silent", NAMES[voice]);
            assert!(f.max_delay() <= 0.0205 * fs, "{} at {fs}: {}", NAMES[voice], f.max_delay());
        }
    }
}

// ---- Replay ---------------------------------------------------------------------------------------------------

struct Store {
    buf: Vec<i16>,
    out: Vec<f32>,
    energy: Vec<f32>,
    flags: Vec<u8>,
}

fn store() -> Store {
    Store { buf: vec![0; CAP], out: vec![0.0; OUT_CAP], energy: vec![0.0; FRAMES], flags: vec![0; FRAMES] }
}

fn ring(s: &mut Store, fs: f32) -> Ring<'_> {
    let mut r = Ring::new(&mut s.buf, &mut s.out, &mut s.energy, &mut s.flags);
    r.init(fs);
    r
}

fn feed(r: &mut Ring, x: &[f32]) {
    for chunk in x.chunks(128) {
        r.write(chunk);
    }
}

fn tone(hz: f32, secs: f32, amp: f32) -> Vec<f32> {
    (0..(secs * FS) as usize).map(|i| amp * (std::f32::consts::TAU * hz * i as f32 / FS).sin()).collect()
}

fn quiet(secs: f32) -> Vec<f32> {
    vec![0.0; (secs * FS) as usize]
}

/// Longest run of near-silence in `x` (at `rate`), in seconds.
fn longest_silence(x: &[f32], rate: f32) -> f32 {
    let (mut run, mut best) = (0usize, 0usize);
    for &v in x {
        if v.abs() < 0.002 {
            run += 1;
            best = best.max(run);
        } else {
            run = 0;
        }
    }
    best as f32 / rate
}

#[test]
fn replay_keeps_talking_and_drops_long_silences() {
    let mut s = store();
    let mut r = ring(&mut s, FS);
    assert_eq!(r.rate(), 24_000);
    // 3 s talk, 2 s silence, 2 s talk, 0.2 s pause, 1 s talk, 1 s silence.
    for part in [tone(500.0, 3.0, 0.4), quiet(2.0), tone(700.0, 2.0, 0.4), quiet(0.2), tone(900.0, 1.0, 0.4), quiet(1.0)] {
        feed(&mut r, &part);
    }
    let talk = r.take(8000, true);
    assert!((5800..=6200).contains(&talk), "talk {talk} ms");
    let out = r.out();
    let secs = out.len() as f32 / 24_000.0;
    // 6 s of talk, a 0.2 s pause kept, the 2 s gap cut to 0.2 s, plus a short start and end.
    assert!((6.3..=6.8).contains(&secs), "{secs} s");
    assert!(longest_silence(out, 24_000.0) < 0.36, "a long silence stayed");
    // The 0.2 s pause is natural, so it stays.
    assert!(longest_silence(out, 24_000.0) > 0.15);
    // Faded edges.
    assert!(out[0].abs() < 0.01 && out[out.len() - 1].abs() < 0.01);
    assert!(out.iter().all(|v| v.is_finite() && v.abs() <= 1.0));
    // And it is the right sound: the oldest part is the 500 Hz tone.
    let head = &out[2400..12_000];
    let crossings = head.windows(2).filter(|w| w[0] <= 0.0 && w[1] > 0.0).count() as f32;
    assert!((crossings / (head.len() as f32 / 24_000.0) / 500.0 - 1.0).abs() < 0.03);
    let peak = head.iter().fold(0.0f32, |a, &v| a.max(v.abs()));
    assert!((0.35..=0.45).contains(&peak), "peak {peak}");
}

#[test]
fn replay_takes_only_the_last_eight_seconds() {
    let mut s = store();
    let mut r = ring(&mut s, FS);
    feed(&mut r, &tone(300.0, 10.0, 0.4));
    feed(&mut r, &tone(800.0, 8.0, 0.4));
    let talk = r.take(8000, true);
    assert!((7800..=8000).contains(&talk), "{talk}");
    assert!(r.out().len() <= 8 * 24_000 + 2400);
    // All of it is the newer tone (800 Hz).
    let mid = &r.out()[3000..60_000];
    let crossings = mid.windows(2).filter(|w| w[0] <= 0.0 && w[1] > 0.0).count() as f32;
    assert!((crossings / (mid.len() as f32 / 24_000.0) / 800.0 - 1.0).abs() < 0.03);
}

#[test]
fn replay_knows_when_there_is_nothing_to_play() {
    let mut s = store();
    let mut r = ring(&mut s, FS);
    assert_eq!(r.take(8000, true), 0);
    feed(&mut r, &quiet(10.0));
    assert_eq!(r.take(8000, true), 0);
    assert_eq!(r.out().len(), 0);
    // Half a second of talk is under the second the app needs.
    feed(&mut r, &tone(400.0, 0.5, 0.4));
    feed(&mut r, &quiet(3.0));
    assert!(r.take(8000, false) < 1000);
    feed(&mut r, &tone(400.0, 1.5, 0.4));
    assert!(r.take(8000, false) >= 1000);
    // Faint hiss is not talking.
    let mut s2 = store();
    let mut r2 = ring(&mut s2, FS);
    let mut rng = Lcg(5);
    let hiss: Vec<f32> = (0..48_000 * 6).map(|_| rng.next() * 0.001).collect();
    feed(&mut r2, &hiss);
    assert_eq!(r2.take(8000, false), 0);
}

#[test]
fn replay_survives_the_ring_wrapping_around() {
    let mut s = store();
    let mut r = ring(&mut s, FS);
    // 70 s of speech-like bursts: far more than the ring holds.
    for k in 0..70 {
        feed(&mut r, &tone(200.0 + k as f32, 0.7, 0.3));
        feed(&mut r, &quiet(0.3));
    }
    assert!(r.stored() <= CAP);
    let talk = r.take(8000, true);
    assert!((5000..=6300).contains(&talk), "{talk}");
    assert!(r.out().iter().all(|v| v.is_finite() && v.abs() <= 1.0));
    // The newest burst is 269 Hz and the replay ends with it.
    // (it ends with about 0.13 s of room after the last word)
    let tail = &r.out()[r.out().len() - 10_000..r.out().len() - 4_000];
    let crossings = tail.windows(2).filter(|w| w[0] <= 0.0 && w[1] > 0.0).count() as f32;
    assert!((crossings / (tail.len() as f32 / 24_000.0) / 269.0 - 1.0).abs() < 0.06);
}

#[test]
fn replay_at_other_sample_rates_and_after_reset() {
    for (fs, rate) in [(44_100.0f32, 22_050u32), (96_000.0, 24_000), (32_000.0, 16_000)] {
        let mut s = store();
        let mut r = ring(&mut s, fs);
        assert_eq!(r.rate(), rate);
        let x: Vec<f32> = (0..(fs * 3.0) as usize).map(|i| 0.4 * (std::f32::consts::TAU * 600.0 * i as f32 / fs).sin()).collect();
        for c in x.chunks(128) {
            r.write(c);
        }
        let talk = r.take(8000, true);
        assert!((2800..=3100).contains(&talk), "{fs}: {talk}");
        r.reset();
        assert_eq!(r.take(8000, true), 0);
    }
}

#[test]
fn a_ring_write_is_cheap() {
    // 10 minutes of audio in blocks of 128 frames; run with --release for the real figure.
    let mut s = store();
    let mut r = ring(&mut s, FS);
    let block: Vec<f32> = (0..128).map(|i| 0.3 * (i as f32 * 0.1).sin()).collect();
    let blocks = 48_000 * 600 / 128;
    let t = std::time::Instant::now();
    for _ in 0..blocks {
        r.write(&block);
    }
    let per_block = t.elapsed().as_secs_f64() / blocks as f64 * 1e6;
    println!("ring write: {per_block:.2} us per block of 128 frames ({:.4} % of a 2.67 ms block)", per_block / 2666.7 * 100.0);
    let mut f = fx(FS);
    let mut b = [0.0f32; 128];
    b.copy_from_slice(&block);
    for v in 1..VOICES {
        f.set_voice(v);
        let t = std::time::Instant::now();
        for _ in 0..20_000 {
            f.process(&mut b);
        }
        let per = t.elapsed().as_secs_f64() / 20_000.0 * 1e6;
        println!("{}: {per:.2} us per block", NAMES[v]);
    }
}

/// Not a test: prints how the splice settings do on low and high voices. `cargo test --release explore -- --ignored --nocapture`
#[test]
#[ignore]
fn explore_splice_settings() {
    use callout_fx::shifter::Shifter;
    for (w, sr, cl) in [(512.0f32, 160, 256), (384.0, 240, 256), (448.0, 200, 320), (320.0, 280, 320), (512.0, 200, 384), (256.0, 330, 384)] {
        let mut worst = 0.0f32;
        let mut line = String::new();
                let mut qmin = 1.0f32;
        for ratio in [0.8f32, 0.65, 1.4] {
            for f0 in [85.0f32, 100.0, 120.0, 140.0, 200.0] {
                let mut sh = Shifter::new();
                sh.configure(FS);
                sh.configure_custom(w, sr, cl);
                sh.set_ratio(ratio);
                let input = voiced(f0, 48_000, 0.4);
                let out: Vec<f32> = input.iter().map(|&x| sh.tick(x)).collect();
                let (hz, q) = pitch_q(&out);
                let err = (hz / (f0 * ratio) - 1.0).abs();
                if f0 * ratio > 62.0 {
                    worst = worst.max(err);
                    qmin = qmin.min(q);
                }
                                line += &format!(" {:.1}", err * 100.0);
            }
        }
        println!("W {w} S {sr} L {cl}: delay {:.1} ms, worst {:.1} ms; worst pitch error {:.1} %, periodicity {qmin:.3}; errors{line}", sh_delay(w, sr), (w + 2.0 * sr as f32 + 3.0) / 48.0, worst * 100.0);
    }
}

fn sh_delay(w: f32, s: i32) -> f32 {
    (w * 0.5 + s as f32 + 3.0) / 48.0
}
