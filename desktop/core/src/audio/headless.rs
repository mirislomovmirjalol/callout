//! Audio without a sound card: timer threads stand in for the microphone and the speaker callbacks, and a meter logs
//! the loudness envelope of what goes in and what would come out. Used by the probe and the end-to-end tests.
//!
//! Nothing in here touches cpal, so it works on machines without audio hardware and never triggers a permission prompt.

use super::{capture::Feeder, mixer::Mixer};
use serde_json::json;
use std::{
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    thread::{self, JoinHandle},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

/// Samples per timer tick, 5 ms: about what a real device calls back with.
pub const BLOCK: usize = 240;

/// Loudness log in the format of e2e/lib/envelope.mjs: one RMS value per millisecond (48 samples) and a
/// `[unix_ms, sample_index]` pair per block.
#[derive(Debug, Default)]
pub struct Trace {
    pub env: Vec<f32>,
    pub clock: Vec<(f64, u64)>,
    sum: f32,
    k: usize,
    n: u64,
}

fn unix_ms() -> f64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs_f64() * 1000.0).unwrap_or(0.0)
}

impl Trace {
    pub fn feed(&mut self, block: &[f32], at_ms: f64) {
        self.clock.push((at_ms, self.n));
        for &v in block {
            self.sum += v * v;
            self.k += 1;
            if self.k == 48 {
                self.env.push((self.sum / 48.0).sqrt());
                self.sum = 0.0;
                self.k = 0;
            }
        }
        self.n += block.len() as u64;
    }

    fn to_json(&self) -> serde_json::Value {
        let round = |v: f32| (v as f64 * 1e5).round() / 1e5;
        json!({
            "env": self.env.iter().map(|&v| round(v)).collect::<Vec<_>>(),
            "clock": self.clock.iter().map(|&(ms, n)| json!([(ms * 1000.0).round() / 1000.0, n])).collect::<Vec<_>>(),
        })
    }
}

#[derive(Debug, Default)]
pub struct Meter {
    pub input: Mutex<Trace>,
    pub output: Mutex<Trace>,
}

impl Meter {
    /// `{"in": {...}, "out": {...}}`, the shape envelopeDelay reads.
    pub fn to_json(&self) -> serde_json::Value {
        let i = self.input.lock().map(|t| t.to_json()).unwrap_or_default();
        let o = self.output.lock().map(|t| t.to_json()).unwrap_or_default();
        json!({ "in": i, "out": o })
    }

    /// Forgets everything logged so far (the part before the call has settled).
    pub fn reset(&self) {
        if let Ok(mut t) = self.input.lock() {
            *t = Trace::default();
        }
        if let Ok(mut t) = self.output.lock() {
            *t = Trace::default();
        }
    }
}

/// What the engine uses in place of the sound card.
#[derive(Clone, Debug, Default)]
pub struct HeadlessAudio {
    /// 48 kHz mono speech, played in a loop at the "microphone". None = digital silence.
    pub input: Option<Arc<Vec<f32>>>,
    pub meter: Option<Arc<Meter>>,
}

/// Sleeps until `deadline`, spinning the last stretch: a plain sleep is too coarse for a 5 ms cadence.
fn wait_until(deadline: Instant) {
    loop {
        let now = Instant::now();
        if now >= deadline {
            return;
        }
        let left = deadline - now;
        if left > Duration::from_micros(600) {
            thread::sleep(left - Duration::from_micros(400));
        } else {
            std::hint::spin_loop();
        }
    }
}

pub struct Driver {
    stop: Arc<AtomicBool>,
    threads: Vec<JoinHandle<()>>,
}

impl Driver {
    pub fn stop(&mut self) {
        self.stop.store(true, Ordering::Release);
        for t in self.threads.drain(..) {
            let _ = t.join();
        }
    }
}

impl Drop for Driver {
    fn drop(&mut self) {
        self.stop();
    }
}

/// The microphone: pushes `BLOCK` samples every 5 ms into the feeder, exactly where a device callback would.
pub fn start_input(mut feeder: Feeder, cfg: HeadlessAudio) -> Driver {
    let stop = Arc::new(AtomicBool::new(false));
    let flag = stop.clone();
    let t = thread::Builder::new()
        .name("headless-mic".into())
        .spawn(move || {
            let start = Instant::now();
            let mut pos = 0usize;
            let mut block = [0.0f32; BLOCK];
            for tick in 1u64.. {
                if flag.load(Ordering::Acquire) {
                    return;
                }
                match cfg.input.as_deref().filter(|v| !v.is_empty()) {
                    Some(wav) => {
                        for b in block.iter_mut() {
                            *b = wav[pos];
                            pos = (pos + 1) % wav.len();
                        }
                    }
                    None => block.fill(0.0),
                }
                if let Some(m) = &cfg.meter {
                    if let Ok(mut t) = m.input.lock() {
                        t.feed(&block, unix_ms());
                    }
                }
                feeder.push_slice(&block);
                wait_until(start + Duration::from_micros(tick * BLOCK as u64 * 1_000_000 / 48_000));
            }
        })
        .ok();
    Driver { stop, threads: t.into_iter().collect() }
}

/// The speaker: renders the mixer every 5 ms and logs what it produced.
pub fn start_output(mixer: Arc<Mutex<Mixer>>, cfg: HeadlessAudio) -> Driver {
    let stop = Arc::new(AtomicBool::new(false));
    let flag = stop.clone();
    let t = thread::Builder::new()
        .name("headless-speaker".into())
        .spawn(move || {
            let start = Instant::now();
            let mut block = [0.0f32; BLOCK];
            for tick in 1u64.. {
                if flag.load(Ordering::Acquire) {
                    return;
                }
                if let Ok(mut m) = mixer.lock() {
                    m.render(&mut block);
                }
                if let Some(m) = &cfg.meter {
                    if let Ok(mut t) = m.output.lock() {
                        t.feed(&block, unix_ms());
                    }
                }
                wait_until(start + Duration::from_micros(tick * BLOCK as u64 * 1_000_000 / 48_000));
            }
        })
        .ok();
    Driver { stop, threads: t.into_iter().collect() }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn trace_makes_one_value_per_millisecond() {
        let mut t = Trace::default();
        t.feed(&[0.5; 240], 1000.0);
        t.feed(&[0.5; 240], 1005.0);
        assert_eq!(t.env.len(), 10);
        assert!((t.env[0] - 0.5).abs() < 1e-6);
        assert_eq!(t.clock, vec![(1000.0, 0), (1005.0, 240)]);
        let m = Meter::default();
        *m.input.lock().unwrap() = t;
        let j = m.to_json();
        assert_eq!(j["in"]["clock"][1][1], 240);
        assert!(j["out"]["env"].as_array().unwrap().is_empty());
    }
}
