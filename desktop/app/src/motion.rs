//! Motion: one small critically damped spring, driven per frame, and a few helpers.
//!
//! A `Spring` keeps position and velocity. `to()` retargets from wherever it is right now, with the velocity it
//! has, so an interrupted move bends instead of restarting. The step is GPUI's analytic spring solver, so it does
//! not depend on the frame rate. Views advance their springs from `render` with the `Clock`, and ask the window
//! for another frame only while something is still moving (`active()`). Nothing animates when nothing changes.

use gpui::{SpringConfig, SpringState};
use std::{
    sync::atomic::{AtomicBool, Ordering},
    time::{Duration, Instant},
};

/// Measured from Family: resize 90% at 200 ms, settled by 350 ms, no bounce.
pub const RESIZE: SpringConfig = SpringConfig::new(380.0, 39.0, 1.0);
/// Tray open: settled in about 200 ms.
pub const OPEN: SpringConfig = SpringConfig::new(1300.0, 72.0, 1.0);
/// Press, fills and small state changes: about 120 ms.
pub const QUICK: SpringConfig = SpringConfig::new(1800.0, 85.0, 1.0);
/// The speaking ring: its gap follows loudness without flicker.
pub const BREATH: SpringConfig = SpringConfig::new(520.0, 45.0, 1.0);

static REDUCE: AtomicBool = AtomicBool::new(false);
/// Screenshots render a few frames only, so every spring jumps to its target.
static STILL: AtomicBool = AtomicBool::new(false);

pub fn force_still() {
    STILL.store(true, Ordering::Relaxed);
}

/// Set once per frame from the platform's reduce-motion setting. With it on, springs jump to their target.
pub fn set_reduce_motion(on: bool) {
    REDUCE.store(on, Ordering::Relaxed);
}

pub fn reduce_motion() -> bool {
    REDUCE.load(Ordering::Relaxed) || STILL.load(Ordering::Relaxed)
}

#[derive(Clone, Copy, Debug)]
pub struct Spring {
    cfg: SpringConfig,
    pub x: f32,
    pub v: f32,
    pub target: f32,
    eps: f32,
}

impl Spring {
    pub const fn new(x: f32, cfg: SpringConfig) -> Spring {
        Spring { cfg, x, v: 0.0, target: x, eps: 0.01 }
    }

    pub const fn eps(mut self, eps: f32) -> Spring {
        self.eps = eps;
        self
    }

    /// Jump, no motion.
    pub fn set(&mut self, x: f32) {
        self.x = x;
        self.target = x;
        self.v = 0.0;
    }

    /// Retarget from the current position and velocity.
    pub fn to(&mut self, t: f32) {
        self.target = t;
        if reduce_motion() {
            self.set(t);
        }
    }

    pub fn active(&self) -> bool {
        self.x != self.target || self.v != 0.0
    }

    pub fn step(&mut self, dt: f32) {
        if !self.active() {
            return;
        }
        let s = self.cfg.step(SpringState { position: self.x, velocity: self.v }, self.target, dt);
        if self.cfg.is_settled(s, self.target, self.eps) {
            self.set(self.target);
        } else {
            self.x = s.position;
            self.v = s.velocity;
        }
    }
}

/// An exponential follower for values that need a time constant rather than a spring (the speaking ring's
/// opacity: 120 ms in, 300 ms out).
#[derive(Clone, Copy, Debug)]
pub struct Smooth {
    pub x: f32,
    pub target: f32,
}

impl Smooth {
    pub const fn new(x: f32) -> Smooth {
        Smooth { x, target: x }
    }

    pub fn active(&self) -> bool {
        self.x != self.target
    }

    /// `tau_in` when moving up, `tau_out` when moving down, in seconds. About 95% after three time constants.
    pub fn step(&mut self, dt: f32, tau_in: f32, tau_out: f32) {
        if !self.active() {
            return;
        }
        let tau = if self.target > self.x { tau_in } else { tau_out };
        let k = 1.0 - (-dt / tau.max(0.001)).exp();
        self.x += (self.target - self.x) * k;
        if (self.x - self.target).abs() < 0.004 || reduce_motion() {
            self.x = self.target;
        }
    }
}

/// Frame delta for springs. After a pause (nothing was animating) the first frame is a normal 60 Hz step instead
/// of the whole idle gap.
#[derive(Default)]
pub struct Clock {
    last: Option<Instant>,
}

impl Clock {
    pub fn dt(&mut self, now: Instant) -> f32 {
        let gap = self.last.map(|l| now.duration_since(l)).unwrap_or(Duration::from_millis(16));
        self.last = Some(now);
        if gap > Duration::from_millis(100) {
            1.0 / 60.0
        } else {
            // the real elapsed time: the solver is analytic, so a long frame is stepped exactly, not slowed down
            gap.as_secs_f32()
        }
    }
}

pub fn lerp(a: f32, b: f32, t: f32) -> f32 {
    a + (b - a) * t
}

/// CSS `cubic-bezier(x1, y1, x2, y2)`.
pub fn bezier(x1: f32, y1: f32, x2: f32, y2: f32, x: f32) -> f32 {
    let x = x.clamp(0.0, 1.0);
    let cx = 3.0 * x1;
    let bx = 3.0 * (x2 - x1) - cx;
    let ax = 1.0 - cx - bx;
    let cy = 3.0 * y1;
    let by = 3.0 * (y2 - y1) - cy;
    let ay = 1.0 - cy - by;
    let sx = |t: f32| ((ax * t + bx) * t + cx) * t;
    let sy = |t: f32| ((ay * t + by) * t + cy) * t;
    let dx = |t: f32| (3.0 * ax * t + 2.0 * bx) * t + cx;
    let mut t = x;
    for _ in 0..8 {
        let e = sx(t) - x;
        if e.abs() < 1e-5 {
            return sy(t);
        }
        let d = dx(t);
        if d.abs() < 1e-6 {
            break;
        }
        t -= e / d;
    }
    let (mut lo, mut hi) = (0.0f32, 1.0f32);
    t = x;
    for _ in 0..24 {
        let e = sx(t);
        if (e - x).abs() < 1e-5 {
            break;
        }
        if e < x { lo = t } else { hi = t }
        t = (lo + hi) / 2.0;
    }
    sy(t)
}

/// The prototype's `--ease`: cubic-bezier(.23, 1, .32, 1).
pub fn ease_out(x: f32) -> f32 {
    if reduce_motion() { 1.0 } else { bezier(0.23, 1.0, 0.32, 1.0, x) }
}

/// Progress 0..1 of something that started at `start` and lasts `ms`.
pub fn progress(start: Instant, now: Instant, ms: u64) -> f32 {
    (now.saturating_duration_since(start).as_secs_f32() / (ms as f32 / 1000.0)).clamp(0.0, 1.0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn spring_settles_without_overshoot() {
        let mut s = Spring::new(0.0, RESIZE);
        s.to(100.0);
        let mut max = 0.0f32;
        let mut t = 0.0;
        let mut at_350 = 0.0;
        while s.active() && t < 2.0 {
            s.step(1.0 / 60.0);
            max = max.max(s.x);
            t += 1.0 / 60.0;
            if (t - 0.35f32).abs() < 0.009 {
                at_350 = s.x;
            }
        }
        assert!(!s.active());
        assert!(at_350 > 99.0, "visually settled by 350 ms, got {at_350}");
        assert!(max <= 100.01, "critically damped: no bounce, got {max}");
        assert!(t < 0.8, "fully at rest soon after, got {t}");
    }

    #[test]
    fn spring_reaches_90_percent_near_200ms() {
        let mut s = Spring::new(0.0, RESIZE);
        s.to(1.0);
        for _ in 0..12 {
            s.step(1.0 / 60.0);
        }
        assert!(s.x > 0.8 && s.x < 0.97, "{}", s.x);
    }

    #[test]
    fn retarget_keeps_velocity() {
        let mut s = Spring::new(0.0, RESIZE);
        s.to(100.0);
        for _ in 0..6 {
            s.step(1.0 / 60.0);
        }
        let (x, v) = (s.x, s.v);
        assert!(v > 0.0);
        s.to(0.0);
        assert_eq!((s.x, s.v), (x, v));
        s.step(1.0 / 60.0);
        assert!(s.x > x, "still carries on upward for a moment before turning back");
    }

    #[test]
    fn slow_frames_are_not_slowed_down() {
        let mut c = Clock::default();
        let t0 = Instant::now();
        c.dt(t0);
        let dt = c.dt(t0 + Duration::from_millis(45));
        assert!((dt - 0.045).abs() < 1e-4, "{dt}");
        assert!((c.dt(t0 + Duration::from_millis(900)) - 1.0 / 60.0).abs() < 1e-6, "an idle gap is one normal frame");
    }

    #[test]
    fn frame_rate_independent() {
        let run = |dt: f32, n: usize| {
            let mut s = Spring::new(0.0, OPEN);
            s.to(1.0);
            for _ in 0..n {
                s.step(dt);
            }
            s.x
        };
        assert!((run(1.0 / 60.0, 6) - run(1.0 / 120.0, 12)).abs() < 1e-3);
    }

    #[test]
    fn smooth_is_faster_up_than_down() {
        let mut a = Smooth::new(0.0);
        a.target = 1.0;
        a.step(0.12, 0.04, 0.1);
        assert!(a.x > 0.9);
        let mut b = Smooth::new(1.0);
        b.target = 0.0;
        b.step(0.12, 0.04, 0.1);
        assert!(b.x > 0.2);
    }

    #[test]
    fn bezier_is_monotonic_and_pinned() {
        assert!(ease_out(0.0).abs() < 1e-3 && (ease_out(1.0) - 1.0).abs() < 1e-3);
        let mut p = 0.0;
        for i in 1..=20 {
            let v = ease_out(i as f32 / 20.0);
            assert!(v >= p);
            p = v;
        }
    }
}
