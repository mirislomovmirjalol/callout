//! Everything in the main window that moves on its own: the speaking rings, the voice line, the dock fills, the
//! rail indicator and the chat column's width. One clock, one `advance` per frame, and `active()` says whether
//! another frame is needed, so an idle window draws nothing.

use crate::{
    art::VOICE_N,
    hub::Hub,
    motion::{BREATH, Clock, QUICK, RESIZE, Smooth, Spring},
};
use callout_core::State;
use std::{collections::HashMap, time::Instant};

pub struct Ring {
    /// Opacity: 120 ms in, 300 ms out.
    pub alpha: Smooth,
    /// The gap between circle and ring, 3 to 5 px with loudness.
    pub gap: Spring,
}

impl Ring {
    fn new() -> Ring {
        Ring { alpha: Smooth::new(0.0), gap: Spring::new(3.0, BREATH).eps(0.01) }
    }
}

/// Room loudness over time for the voice line: 24 samples a second, with the prototype's lively noise on top so a
/// voice reads as a voice and not as a block.
pub struct Voice {
    pub hist: Vec<f32>,
    acc: f32,
    nz: f32,
    pv: f32,
    seed: u32,
}

impl Voice {
    fn new() -> Voice {
        Voice { hist: vec![0.0; VOICE_N], acc: 0.0, nz: 0.0, pv: 0.0, seed: 0x2545_F491 }
    }

    fn rnd(&mut self) -> f32 {
        self.seed ^= self.seed << 13;
        self.seed ^= self.seed >> 17;
        self.seed ^= self.seed << 5;
        (self.seed as f32 / u32::MAX as f32) * 2.0 - 1.0
    }

    fn push(&mut self, amp: f32) {
        self.nz = (self.nz * 0.84 + self.rnd() * 0.42).clamp(-1.0, 1.0);
        self.pv = self.pv * 0.6 + amp * self.nz * 0.4;
        self.hist.remove(0);
        self.hist.push(self.pv);
    }

    pub fn frac(&self) -> f32 {
        (self.acc * 24.0).clamp(0.0, 1.0)
    }

    fn step(&mut self, dt: f32, amp: f32) {
        self.acc += dt;
        while self.acc >= 1.0 / 24.0 {
            self.acc -= 1.0 / 24.0;
            self.push(amp);
        }
    }

    /// Flat and nobody talking: nothing left to scroll.
    fn settled(&self, amp: f32) -> bool {
        amp == 0.0 && self.hist.iter().all(|v| v.abs() < 0.004)
    }
}

pub struct Fx {
    clock: Clock,
    pub rings: HashMap<String, Ring>,
    pub voice: Voice,
    pub mute: Spring,
    pub deaf: Spring,
    pub chat_reserve: Spring,
    pub rail_ind: Spring,
    rail_ind_set: bool,
    /// Keyboard toggles change instantly: until then the dock fills jump.
    pub snap_until: Option<Instant>,
    moving: bool,
}

impl Default for Fx {
    fn default() -> Self {
        Fx {
            clock: Clock::default(),
            rings: HashMap::new(),
            voice: Voice::new(),
            mute: Spring::new(0.0, QUICK).eps(0.005),
            deaf: Spring::new(0.0, QUICK).eps(0.005),
            chat_reserve: Spring::new(0.0, RESIZE).eps(0.05),
            rail_ind: Spring::new(0.0, RESIZE).eps(0.05),
            rail_ind_set: false,
            snap_until: None,
            moving: false,
        }
    }
}

/// How loud a person is right now, 0..1, from the hub's smoothed fill (0 when quiet, 0.38 to 1 when talking).
pub fn loudness(fill: f32) -> f32 {
    if fill <= 0.01 { 0.0 } else { ((fill - 0.38) / 0.62).clamp(0.0, 1.0) }
}

impl Fx {
    /// Advance everything by one frame. `rail_y` is where the rail indicator should be (None: hidden).
    pub fn advance(&mut self, st: &State, hub: &Hub, chat_reserve: f32, rail_y: Option<f32>, now: Instant) {
        let dt = self.clock.dt(now);
        let snap = self.snap_until.is_some_and(|t| t > now);
        for (spring, on) in [(&mut self.mute, st.muted), (&mut self.deaf, st.deafened)] {
            spring.to(if on { 1.0 } else { 0.0 });
            if snap {
                spring.set(spring.target);
            }
            spring.step(dt);
        }
        self.chat_reserve.to(chat_reserve);
        self.chat_reserve.step(dt);
        match rail_y {
            Some(y) if !self.rail_ind_set => {
                self.rail_ind.set(y);
                self.rail_ind_set = true;
            }
            Some(y) => {
                self.rail_ind.to(y);
                self.rail_ind.step(dt);
            }
            None => self.rail_ind_set = false,
        }
        let mut amp = 0.0f32;
        let mut keep = std::collections::HashSet::new();
        let mine: std::collections::HashSet<&str> = st.channels.iter().filter(|c| c.id == st.channel).flat_map(|c| c.people.iter().map(|p| p.id.as_str())).collect();
        for p in st.channels.iter().flat_map(|c| c.people.iter()) {
            keep.insert(p.id.clone());
            let fill = hub.fill.get(&p.id).copied().unwrap_or(0.0);
            let lv = loudness(fill);
            let ring = self.rings.entry(p.id.clone()).or_insert_with(Ring::new);
            ring.alpha.target = if fill > 0.05 { 1.0 } else { 0.0 };
            ring.alpha.step(dt, 0.04, 0.1);
            ring.gap.to(3.0 + 2.0 * lv);
            ring.gap.step(dt);
            if mine.contains(p.id.as_str()) {
                amp += fill;
            }
        }
        self.rings.retain(|k, _| keep.contains(k));
        let amp = amp.clamp(0.0, 1.0);
        self.voice.step(dt, amp);
        self.moving = self.mute.active()
            || self.deaf.active()
            || self.chat_reserve.active()
            || self.rail_ind.active()
            || self.rings.values().any(|r| r.alpha.active() || r.gap.active())
            || !self.voice.settled(amp);
    }

    pub fn active(&self) -> bool {
        self.moving
    }

    /// Ring (opacity, gap) of a person, if any is showing.
    pub fn ring(&self, id: &str) -> Option<(f32, f32)> {
        self.rings.get(id).filter(|r| r.alpha.x > 0.01).map(|r| (r.alpha.x, r.gap.x))
    }
}
