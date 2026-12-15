//! The send side: a ring between the microphone callback (or the headless feeder) and a sender thread that runs the
//! chain in 10 ms frames and hands each frame to libwebrtc.
//!
//! The callback only converts to 48 kHz mono and pushes into the ring, then wakes the sender. Everything that may
//! allocate or take a lock (RNNoise, the gate, libwebrtc's encoder) lives on the sender thread.

use super::dsp::{FRAME, Gate, GateParams, GateReport, Mode, NoiseFloor, VoiceFilter, to_i16};
use nnnoiseless::DenoiseState;
use rtrb::{Consumer, Producer, RingBuffer};
use std::{
    sync::{
        Arc,
        atomic::{AtomicBool, AtomicU8, AtomicU32, AtomicU64, Ordering},
    },
    thread::{self, JoinHandle, Thread},
    time::Duration,
};

/// Zero samples in a row for this long mean the system is not giving us the microphone.
const SILENT_FRAMES: u32 = 150;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SuppressionMode {
    Auto,
    Off,
    On,
}

/// Shared between the control side (writes) and the sender thread (reads), and back for the reports.
pub struct CaptureControls {
    pub muted: AtomicBool,
    mode: AtomicU8,
    pub ptt_held: AtomicBool,
    threshold_bits: AtomicU32,
    suppression: AtomicU8,
    // Reports.
    level_bits: AtomicU32,
    pub open: AtomicBool,
    pub speaking: AtomicBool,
    gain_bits: AtomicU32,
    pub rnnoise_active: AtomicBool,
    /// The microphone delivers digital silence: no permission, or a hardware mute.
    pub silent: AtomicBool,
    pub frames: AtomicU64,
    pub overruns: AtomicU32,
    latency_us: AtomicU32,
}

impl CaptureControls {
    pub fn new() -> Arc<Self> {
        Arc::new(Self {
            muted: AtomicBool::new(false),
            mode: AtomicU8::new(0),
            ptt_held: AtomicBool::new(false),
            threshold_bits: AtomicU32::new((-50.0f32).to_bits()),
            suppression: AtomicU8::new(0),
            level_bits: AtomicU32::new((-120.0f32).to_bits()),
            open: AtomicBool::new(false),
            speaking: AtomicBool::new(false),
            gain_bits: AtomicU32::new(0),
            rnnoise_active: AtomicBool::new(false),
            silent: AtomicBool::new(false),
            frames: AtomicU64::new(0),
            overruns: AtomicU32::new(0),
            latency_us: AtomicU32::new(0),
        })
    }

    pub fn set_mode(&self, mode: Mode) {
        self.mode.store(mode as u8, Ordering::Relaxed);
    }
    fn mode(&self) -> Mode {
        match self.mode.load(Ordering::Relaxed) {
            1 => Mode::Ptt,
            2 => Mode::Open,
            _ => Mode::Voice,
        }
    }
    pub fn set_threshold(&self, db: f32) {
        self.threshold_bits.store(db.to_bits(), Ordering::Relaxed);
    }
    pub fn set_suppression(&self, s: SuppressionMode) {
        self.suppression.store(s as u8, Ordering::Relaxed);
    }
    fn suppression(&self) -> SuppressionMode {
        match self.suppression.load(Ordering::Relaxed) {
            1 => SuppressionMode::Off,
            2 => SuppressionMode::On,
            _ => SuppressionMode::Auto,
        }
    }
    /// Detector level of the last frame, dBFS.
    pub fn level_db(&self) -> f32 {
        f32::from_bits(self.level_bits.load(Ordering::Relaxed))
    }
    pub fn gain_db(&self) -> f32 {
        f32::from_bits(self.gain_bits.load(Ordering::Relaxed))
    }
    /// Delay the chain adds on top of the 10 ms framing (suppression and look-ahead), ms.
    pub fn chain_latency_ms(&self) -> f32 {
        self.latency_us.load(Ordering::Relaxed) as f32 / 1000.0
    }
}

/// The sender thread. Dropping it stops the thread.
pub struct Sender {
    thread: Option<JoinHandle<()>>,
    stop: Arc<AtomicBool>,
    wake: Thread,
}

/// The producing end, used by the microphone callback and the headless driver.
pub struct Feeder {
    prod: Producer<f32>,
    wake: Thread,
}

impl Feeder {
    /// Pushes 48 kHz mono samples and wakes the sender. Never blocks; samples that do not fit are dropped.
    #[inline]
    pub fn push(&mut self, x: f32) {
        let _ = self.prod.push(x);
    }

    #[inline]
    pub fn wake(&self) {
        self.wake.unpark();
    }

    pub fn push_slice(&mut self, samples: &[f32]) {
        for &x in samples {
            let _ = self.prod.push(x);
        }
        self.wake();
    }
}

struct Pipeline {
    controls: Arc<CaptureControls>,
    denoise: Option<Box<DenoiseState<'static>>>,
    discard: u8,
    floor: NoiseFloor,
    filter: VoiceFilter,
    gate: Gate,
    zero_frames: u32,
}

impl Pipeline {
    fn new(controls: Arc<CaptureControls>) -> Self {
        Self { controls, denoise: None, discard: 0, floor: NoiseFloor::new(), filter: VoiceFilter::new(), gate: Gate::new(), zero_frames: 0 }
    }

    fn process(&mut self, frame: &mut [f32; FRAME]) -> GateReport {
        let c = &self.controls;
        if frame.iter().all(|&x| x == 0.0) {
            self.zero_frames = self.zero_frames.saturating_add(1);
            if self.zero_frames == SILENT_FRAMES {
                c.silent.store(true, Ordering::Relaxed);
            }
        } else {
            self.zero_frames = 0;
            if c.silent.load(Ordering::Relaxed) {
                c.silent.store(false, Ordering::Relaxed);
            }
        }

        // Measure the room on the raw signal, always: it decides whether RNNoise is worth it.
        let auto_on = self.floor.feed(frame);
        let want = match c.suppression() {
            SuppressionMode::Off => false,
            SuppressionMode::On => true,
            SuppressionMode::Auto => auto_on,
        };
        if want && self.denoise.is_none() {
            self.denoise = Some(DenoiseState::new());
            self.discard = 1;
        } else if !want && self.denoise.is_some() {
            self.denoise = None;
        }
        c.rnnoise_active.store(want, Ordering::Relaxed);
        if let Some(dn) = self.denoise.as_mut() {
            let mut input = [0.0f32; FRAME];
            let mut output = [0.0f32; FRAME];
            for (i, &x) in frame.iter().enumerate() {
                input[i] = x * 32768.0;
            }
            dn.process_frame(&mut output, &input);
            if self.discard > 0 {
                // The first frame out of a fresh RNNoise is a fade-in artefact.
                self.discard -= 1;
                output.fill(0.0);
            }
            for (i, o) in frame.iter_mut().enumerate() {
                *o = output[i] / 32768.0;
            }
        }

        for x in frame.iter_mut() {
            *x = self.filter.run(*x);
        }
        let params = GateParams {
            threshold_db: f32::from_bits(c.threshold_bits.load(Ordering::Relaxed)),
            mode: c.mode(),
            ptt_held: c.ptt_held.load(Ordering::Relaxed),
            muted: c.muted.load(Ordering::Relaxed),
            ..GateParams::default()
        };
        let report = self.gate.process(&params, frame);
        let lat = Gate::latency_ms(&params) + if want { 10.0 } else { 0.0 };
        c.latency_us.store((lat * 1000.0) as u32, Ordering::Relaxed);
        c.level_bits.store(report.level_db.to_bits(), Ordering::Relaxed);
        c.open.store(report.open, Ordering::Relaxed);
        c.speaking.store(report.speaking, Ordering::Relaxed);
        c.gain_bits.store(report.gain_db.to_bits(), Ordering::Relaxed);
        report
    }
}

/// Receives every 10 ms frame the sender produces.
pub type FrameSink = Box<dyn FnMut(&[i16]) + Send>;

/// Starts the sender thread. `sink` receives every 10 ms frame (480 samples) as 16-bit PCM.
pub fn start_sender(controls: Arc<CaptureControls>, mut sink: FrameSink) -> (Sender, Feeder) {
    // About 400 ms of room: the callback side never blocks, and a stalled sender sheds old audio.
    let (prod, cons) = RingBuffer::new(FRAME * 40);
    let stop = Arc::new(AtomicBool::new(false));
    let stop_thread = stop.clone();
    let handle = thread::Builder::new()
        .name("callout-send".into())
        .spawn(move || run_sender(cons, controls, &mut sink, &stop_thread))
        .ok();
    let wake = handle.as_ref().map(|h| h.thread().clone()).unwrap_or_else(thread::current);
    (Sender { thread: handle, stop, wake: wake.clone() }, Feeder { prod, wake })
}

fn run_sender(mut cons: Consumer<f32>, controls: Arc<CaptureControls>, sink: &mut (dyn FnMut(&[i16]) + Send), stop: &AtomicBool) {
    let mut pipeline = Pipeline::new(controls.clone());
    let mut frame = [0.0f32; FRAME];
    let mut pcm = [0i16; FRAME];
    while !stop.load(Ordering::Acquire) {
        // A stalled sender must not build latency: keep at most ~60 ms queued.
        let queued = cons.slots();
        if queued > FRAME * 6 {
            let skip = (queued / FRAME - 2) * FRAME;
            if let Ok(chunk) = cons.read_chunk(skip) {
                chunk.commit_all();
                controls.overruns.fetch_add(1, Ordering::Relaxed);
            }
        }
        while cons.slots() >= FRAME {
            let Ok(chunk) = cons.read_chunk(FRAME) else { break };
            let (a, b) = chunk.as_slices();
            frame[..a.len()].copy_from_slice(a);
            frame[a.len()..].copy_from_slice(b);
            chunk.commit_all();
            pipeline.process(&mut frame);
            for (p, &x) in pcm.iter_mut().zip(frame.iter()) {
                *p = to_i16(x);
            }
            sink(&pcm);
            controls.frames.fetch_add(1, Ordering::Relaxed);
        }
        thread::park_timeout(Duration::from_millis(10));
    }
}

impl Sender {
    pub fn stop(&mut self) {
        self.stop.store(true, Ordering::Release);
        self.wake.unpark();
        if let Some(h) = self.thread.take() {
            let _ = h.join();
        }
    }
}

impl Drop for Sender {
    fn drop(&mut self) {
        self.stop();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;

    #[test]
    fn frames_flow_through_the_chain() {
        let controls = CaptureControls::new();
        controls.set_mode(Mode::Open);
        let got = Arc::new(Mutex::new(Vec::<i16>::new()));
        let got2 = got.clone();
        let (mut sender, mut feeder) = start_sender(controls.clone(), Box::new(move |f| got2.lock().unwrap().extend_from_slice(f)));
        let tone: Vec<f32> = (0..4800).map(|i| 0.2 * (i as f32 * 0.1).sin()).collect();
        // Paced like a microphone callback: a burst of more than ~60 ms is shed by design.
        for chunk in tone.chunks(FRAME) {
            feeder.push_slice(chunk);
            thread::sleep(Duration::from_millis(10));
        }
        for _ in 0..100 {
            if got.lock().unwrap().len() >= 4800 {
                break;
            }
            thread::sleep(Duration::from_millis(10));
        }
        sender.stop();
        let got = got.lock().unwrap();
        assert_eq!(got.len(), 4800);
        assert!(got.iter().any(|&s| s.abs() > 1000));
        assert!(controls.open.load(Ordering::Relaxed));
    }

    #[test]
    fn exact_silence_is_reported() {
        let controls = CaptureControls::new();
        let (mut sender, mut feeder) = start_sender(controls.clone(), Box::new(|_| {}));
        let zeros = vec![0.0f32; FRAME];
        for _ in 0..(SILENT_FRAMES + 20) {
            feeder.push_slice(&zeros);
            thread::sleep(Duration::from_millis(2));
        }
        for _ in 0..50 {
            if controls.silent.load(Ordering::Relaxed) {
                break;
            }
            thread::sleep(Duration::from_millis(10));
        }
        sender.stop();
        assert!(controls.silent.load(Ordering::Relaxed));
    }
}
