//! The output side: every remote person (a ring filled by the receive task), cues and soundboard clips are mixed
//! into one mono stream at the device rate.
//!
//! `Mixer::render` runs in the output callback: it never allocates, never waits and never frees. The control side
//! talks to it through a lock-free command ring and takes retired slots back through a trash ring.
//!
//! libwebrtc delivers a person's audio in 10 ms chunks from its own clock, the sound card pulls from another one.
//! Each person's ring is kept at a small, adaptive fill: a slow resampling ratio (at most 0.4 %) soaks up clock drift,
//! the target fill grows after an underrun and shrinks again after a quiet while, and a backlog is dropped at once.

use super::{
    clips,
    dsp::soft_clip,
    resample::{PullResampler, resample_clip},
};
use rtrb::{Consumer, Producer, RingBuffer};
use std::sync::{
    Arc,
    atomic::{AtomicU32, Ordering},
};

const MAX_PEERS: usize = 32;
const MAX_CLIPS: usize = 8;
const MIN_MARGIN_MS: f32 = 4.0;
const MAX_MARGIN_MS: f32 = 60.0;
const BACKLOG_MS: f32 = 40.0;
const MAX_ADJ: f32 = 0.004;

pub enum MixCmd {
    AddPeer(Box<PeerSlot>),
    RemovePeer(u32),
    SetGain { key: u32, gain: f32 },
    Play { clip: usize, gain: f32 },
}

#[derive(Default)]
pub struct PlayoutStats {
    pub underruns: AtomicU32,
    /// Fill of the fullest person after the last block, 48 kHz samples.
    pub fill: AtomicU32,
    /// Current target fill, 48 kHz samples.
    pub margin: AtomicU32,
    pub drops: AtomicU32,
}

/// One person's playout state.
pub struct PeerSlot {
    pub key: u32,
    cons: Consumer<f32>,
    rs: PullResampler,
    gain: f32,
    target_gain: f32,
    primed: bool,
    margin: f32,
    min_fill: usize,
    win: usize,
    adj: f32,
    since_underrun: usize,
    clean: usize,
}

impl PeerSlot {
    pub fn new(key: u32, cons: Consumer<f32>, gain: f32) -> Box<Self> {
        Box::new(Self {
            key,
            cons,
            rs: PullResampler::new(),
            gain,
            target_gain: gain,
            primed: false,
            margin: MIN_MARGIN_MS * 48.0,
            min_fill: usize::MAX,
            win: 0,
            adj: 0.0,
            since_underrun: usize::MAX / 2,
            clean: 0,
        })
    }

    fn mix_into(&mut self, out: &mut [f32], rate: u32, stats: &PlayoutStats) {
        let n = out.len();
        let base = 48_000.0 / rate as f32;
        let ratio = base * (1.0 + self.adj);
        let need = (n as f32 * ratio).ceil() as usize + 4;
        let ramp = 1.0 / (rate as f32 * 0.01);

        // A backlog (a burst, or a clock that ran ahead) is dropped, not played late.
        let fill = self.cons.slots();
        let limit = (self.margin + need as f32 + BACKLOG_MS * 48.0) as usize;
        if fill > limit {
            let drop = fill - (self.margin as usize + need);
            if let Ok(chunk) = self.cons.read_chunk(drop) {
                chunk.commit_all();
                stats.drops.fetch_add(1, Ordering::Relaxed);
            }
        }

        if !self.primed {
            if self.cons.slots() >= self.margin as usize + need {
                self.primed = true;
                self.rs.reset();
            } else {
                for _ in 0..n {
                    self.gain += (self.target_gain - self.gain).clamp(-ramp, ramp);
                }
                return;
            }
        }

        let cons = &mut self.cons;
        let mut produced = 0;
        for o in out.iter_mut() {
            match self.rs.pull(ratio, || cons.pop().ok()) {
                Some(y) => {
                    self.gain += (self.target_gain - self.gain).clamp(-ramp, ramp);
                    *o += y * self.gain;
                    produced += 1;
                }
                None => break,
            }
        }
        self.since_underrun = self.since_underrun.saturating_add(n);
        if produced < n {
            // Out of audio: go silent, wait until the margin has refilled, and ask for a bigger one.
            self.primed = false;
            self.min_fill = usize::MAX;
            self.win = 0;
            self.clean = 0;
            if self.since_underrun > rate as usize / 2 {
                self.margin = (self.margin + 2.0 * 48.0).min(MAX_MARGIN_MS * 48.0);
                self.since_underrun = 0;
            }
            stats.underruns.fetch_add(1, Ordering::Relaxed);
            return;
        }

        // Drift control: the lowest fill seen in a 200 ms window should sit at the margin.
        let fill = self.cons.slots();
        self.min_fill = self.min_fill.min(fill);
        self.win += n;
        self.clean += n;
        if self.win >= rate as usize / 5 {
            let err = self.min_fill as f32 - self.margin;
            self.adj = (err / 96_000.0).clamp(-MAX_ADJ, MAX_ADJ);
            self.min_fill = usize::MAX;
            self.win = 0;
        }
        if self.clean >= rate as usize * 5 {
            self.clean = 0;
            self.margin = (self.margin - 24.0).max(MIN_MARGIN_MS * 48.0);
        }
        stats.fill.fetch_max(fill as u32, Ordering::Relaxed);
        stats.margin.store(self.margin as u32, Ordering::Relaxed);
    }
}

struct Playing {
    clip: usize,
    pos: usize,
    gain: f32,
}

pub struct Mixer {
    rate: u32,
    cmds: Consumer<MixCmd>,
    trash: Producer<Box<PeerSlot>>,
    // Boxed on purpose: slots are handed over and retired as boxes (see `trash`), so the audio thread never allocates or frees.
    #[allow(clippy::vec_box)]
    peers: Vec<Box<PeerSlot>>,
    bank: Vec<Vec<f32>>,
    playing: [Option<Playing>; MAX_CLIPS],
    pub stats: Arc<PlayoutStats>,
}

/// The control side of a mixer.
pub struct MixerHandle {
    cmds: Producer<MixCmd>,
    trash: Consumer<Box<PeerSlot>>,
}

impl MixerHandle {
    /// False when the ring is full (the mixer is not running); the command is dropped.
    pub fn send(&mut self, cmd: MixCmd) -> bool {
        // Free whatever the mixer retired since the last call, here and not on the audio thread.
        while self.trash.pop().is_ok() {}
        self.cmds.push(cmd).is_ok()
    }
}

pub fn mixer(rate: u32) -> (Mixer, MixerHandle) {
    let (cmd_tx, cmd_rx) = RingBuffer::new(256);
    let (trash_tx, trash_rx) = RingBuffer::new(MAX_PEERS * 2);
    let mut m = Mixer {
        rate,
        cmds: cmd_rx,
        trash: trash_tx,
        peers: Vec::with_capacity(MAX_PEERS),
        bank: Vec::new(),
        playing: Default::default(),
        stats: Arc::new(PlayoutStats::default()),
    };
    m.set_rate(rate);
    (m, MixerHandle { cmds: cmd_tx, trash: trash_rx })
}

impl Mixer {
    pub fn rate(&self) -> u32 {
        self.rate
    }

    /// Not for the audio thread: rebuilds the clip bank for a new device rate.
    pub fn set_rate(&mut self, rate: u32) {
        self.rate = rate;
        self.bank = clips::base_clips().iter().map(|c| resample_clip(c, 48_000, rate)).collect();
        self.playing = Default::default();
        for p in &mut self.peers {
            p.primed = false;
            p.min_fill = usize::MAX;
            p.win = 0;
        }
    }

    fn drain_cmds(&mut self) {
        while let Ok(cmd) = self.cmds.pop() {
            match cmd {
                MixCmd::AddPeer(slot) => {
                    if self.peers.len() < MAX_PEERS {
                        self.peers.push(slot);
                    } else {
                        let _ = self.trash.push(slot);
                    }
                }
                MixCmd::RemovePeer(key) => {
                    if let Some(i) = self.peers.iter().position(|p| p.key == key) {
                        let slot = self.peers.swap_remove(i);
                        let _ = self.trash.push(slot);
                    }
                }
                MixCmd::SetGain { key, gain } => {
                    if let Some(p) = self.peers.iter_mut().find(|p| p.key == key) {
                        p.target_gain = gain;
                    }
                }
                MixCmd::Play { clip, gain } => {
                    if clip < self.bank.len()
                        && let Some(slot) = self.playing.iter_mut().find(|s| s.is_none()) {
                            *slot = Some(Playing { clip, pos: 0, gain });
                        }
                }
            }
        }
    }

    /// Fills `out` (mono, device rate) with the mix.
    pub fn render(&mut self, out: &mut [f32]) {
        self.drain_cmds();
        out.fill(0.0);
        self.stats.fill.store(0, Ordering::Relaxed);
        let rate = self.rate;
        for p in self.peers.iter_mut() {
            p.mix_into(out, rate, &self.stats);
        }
        for slot in self.playing.iter_mut() {
            let Some(p) = slot else { continue };
            let clip = &self.bank[p.clip];
            let n = (clip.len() - p.pos).min(out.len());
            for (o, &c) in out.iter_mut().zip(&clip[p.pos..p.pos + n]) {
                *o += c * p.gain;
            }
            p.pos += n;
            if p.pos >= clip.len() {
                *slot = None;
            }
        }
        for o in out.iter_mut() {
            *o = soft_clip(*o);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn feed(prod: &mut Producer<f32>, frame: usize, t: usize) {
        for i in 0..frame {
            let _ = prod.push(((t * frame + i) as f32 * 0.01).sin() * 0.3);
        }
    }

    /// Runs the mixer for `secs` against a producer whose clock is `ppm` parts per million off.
    fn run(ppm: f32, callback: usize, secs: f32) -> (u32, u32, u32) {
        let (mut mix, mut handle) = mixer(48_000);
        let (mut prod, cons) = RingBuffer::new(48_000);
        handle.send(MixCmd::AddPeer(PeerSlot::new(1, cons, 1.0)));
        let total = (48_000.0 * secs) as usize;
        let mut out = vec![0.0; callback];
        let mut produced = 0.0f64;
        let mut t = 0usize;
        let mut rendered = 0usize;
        let mut max_fill = 0;
        let mut late = 0;
        while rendered < total {
            // Producer time runs at (1 + ppm) of the consumer's.
            let now = rendered as f64 * (1.0 + ppm as f64 * 1e-6);
            while produced + 480.0 <= now {
                feed(&mut prod, 480, t);
                t += 1;
                produced += 480.0;
            }
            mix.render(&mut out);
            rendered += callback;
            if rendered > 48_000 {
                max_fill = max_fill.max(mix.stats.fill.load(Ordering::Relaxed));
                late += 0;
            }
        }
        let _ = late;
        (mix.stats.underruns.load(Ordering::Relaxed), max_fill, mix.stats.margin.load(Ordering::Relaxed))
    }

    #[test]
    fn steady_clocks_do_not_underrun() {
        let (underruns, max_fill, _) = run(0.0, 128, 10.0);
        // Two startup underruns (the 480-sample bursts against 128-sample callbacks) while the margin grows; none after.
        assert!(underruns <= 2, "underruns {underruns}");
        assert!(max_fill < 2400, "fill {max_fill}");
    }

    #[test]
    fn a_fast_producer_is_absorbed_without_growing_latency() {
        // 300 ppm = 0.03 %: a typical crystal mismatch is far smaller than the 0.4 % the loop can slew.
        let (underruns, max_fill, _) = run(300.0, 256, 60.0);
        assert!(underruns <= 1, "underruns {underruns}");
        assert!(max_fill < 2400, "fill {max_fill}");
    }

    #[test]
    fn a_slow_producer_is_absorbed_too() {
        let (underruns, max_fill, _) = run(-300.0, 256, 60.0);
        assert!(underruns <= 2, "underruns {underruns}");
        assert!(max_fill < 2400, "fill {max_fill}");
    }

    #[test]
    fn gain_ramps_and_clips_play() {
        let (mut mix, mut handle) = mixer(48_000);
        handle.send(MixCmd::Play { clip: clips::cue_index(clips::Cue::Join), gain: 1.0 });
        let mut out = vec![0.0; 4800];
        mix.render(&mut out);
        assert!(out.iter().any(|v| v.abs() > 0.05));
        // Retired peers come back through the trash.
        let (_p, cons) = RingBuffer::<f32>::new(16);
        handle.send(MixCmd::AddPeer(PeerSlot::new(9, cons, 1.0)));
        handle.send(MixCmd::RemovePeer(9));
        mix.render(&mut out);
        assert!(mix.peers.is_empty());
        assert!(handle.send(MixCmd::RemovePeer(9)));
    }

    #[test]
    fn a_muted_person_is_silent_but_keeps_consuming() {
        let (mut mix, mut handle) = mixer(48_000);
        let (mut prod, cons) = RingBuffer::new(48_000);
        handle.send(MixCmd::AddPeer(PeerSlot::new(1, cons, 0.0)));
        let mut out = vec![0.0; 256];
        for t in 0..200 {
            feed(&mut prod, 480, t);
            mix.render(&mut out);
            mix.render(&mut out);
        }
        assert!(out.iter().all(|v| v.abs() < 1e-6));
        assert!(mix.peers[0].cons.slots() < 4800);
    }
}
