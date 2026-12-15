//! The one shared model both windows draw from: the latest engine snapshot, smoothed levels
//! and the notices that are still alive. It only ticks (33 ms) while something is moving.

use crate::{engine::EngineApi, logic};
use callout_core::*;
use gpui::{AppContext as _, Context, Entity};
use std::{collections::HashMap, sync::Arc, time::{Duration, Instant}};

pub const TICK: Duration = Duration::from_millis(33);

#[derive(Clone, Debug)]
pub struct LiveNotice {
    pub notice: Notice,
    pub arrived: Instant,
}

pub struct Hub {
    pub api: EngineApi,
    pub state: Arc<State>,
    /// Smoothed 0..1 "how far the colour floods the row" by person id.
    pub fill: HashMap<String, f32>,
    pub live: Vec<LiveNotice>,
    /// Sample content shown by "Preview overlay" until this moment.
    pub preview_until: Option<Instant>,
    /// A deep link waiting for the user's yes.
    pub pending_link: Option<logic::DeepLink>,
    pub startup_error: Option<String>,
    /// The background release check; `None` in demo and screenshot runs so they never touch the network.
    pub updates: Option<callout_core::update::Updates>,
    last_notice: u64,
    ticking: bool,
}

impl Hub {
    pub fn new(api: EngineApi, cx: &mut gpui::App) -> Entity<Hub> {
        let state = api.watch().borrow().clone();
        let last_notice = state.notices.last().map(|n| n.id).unwrap_or(0);
        let hub = cx.new(|_| Hub {
            api: api.clone(),
            state,
            fill: HashMap::new(),
            live: Vec::new(),
            preview_until: None,
            pending_link: None,
            startup_error: None,
            updates: None,
            last_notice,
            ticking: false,
        });
        let mut rx = api.watch();
        let weak = hub.downgrade();
        cx.spawn(async move |cx| {
            while rx.changed().await.is_ok() {
                let snapshot = rx.borrow_and_update().clone();
                let ok = weak.update(cx, |h, cx| h.apply(snapshot, cx));
                if ok.is_err() {
                    break;
                }
            }
        })
        .detach();
        hub
    }

    fn apply(&mut self, s: Arc<State>, cx: &mut Context<Self>) {
        if *s == *self.state {
            return;
        }
        let now = Instant::now();
        let seen = self.last_notice;
        for n in s.notices.iter().filter(|n| n.id > seen) {
            self.live.push(LiveNotice { notice: n.clone(), arrived: now });
            self.last_notice = n.id;
        }
        self.state = s;
        self.ensure_tick(cx);
        cx.notify();
    }

    pub fn previewing(&self) -> bool {
        self.preview_until.is_some_and(|t| t > Instant::now())
    }

    pub fn start_preview(&mut self, cx: &mut Context<Self>) {
        self.preview_until = Some(Instant::now() + Duration::from_secs(6));
        self.ensure_tick(cx);
        cx.notify();
    }

    /// Anything on screen still moving?
    fn animating(&self) -> bool {
        self.previewing()
            || !self.live.is_empty()
            || self.fill.values().any(|v| *v > 0.002)
            || self.state.channels.iter().flat_map(|c| &c.people).any(|p| p.speaking)
    }

    fn target(p: &Person) -> f32 {
        if p.speaking && p.connected && !p.muted { 0.38 + 0.62 * p.level.clamp(0.0, 1.0) } else { 0.0 }
    }

    fn step(&mut self) {
        let now = Instant::now();
        self.live.retain(|n| logic::notice_phase(now.duration_since(n.arrived).as_millis() as u64).is_some());
        if self.live.len() > 6 {
            let extra = self.live.len() - 6;
            self.live.drain(..extra);
        }
        if self.preview_until.is_some_and(|t| t <= now) {
            self.preview_until = None;
        }
        let mut ids = std::collections::HashSet::new();
        for p in self.state.channels.iter().flat_map(|c| c.people.iter()) {
            ids.insert(p.id.clone());
            let t = Self::target(p);
            let v = self.fill.entry(p.id.clone()).or_insert(0.0);
            let k = if t > *v { 0.55 } else { 0.22 };
            *v += (t - *v) * k;
            if (*v - t).abs() < 0.002 {
                *v = t;
            }
        }
        self.fill.retain(|k, _| ids.contains(k));
    }

    fn ensure_tick(&mut self, cx: &mut Context<Self>) {
        if self.ticking || !self.animating() {
            return;
        }
        self.ticking = true;
        cx.spawn(async move |this, cx| {
            loop {
                cx.background_executor().timer(TICK).await;
                let keep = this
                    .update(cx, |h, cx| {
                        h.step();
                        cx.notify();
                        let keep = h.animating();
                        if !keep {
                            h.ticking = false;
                        }
                        keep
                    })
                    .unwrap_or(false);
                if !keep {
                    break;
                }
            }
        })
        .detach();
    }

    pub fn send(&self, c: Command) {
        self.api.send(c);
    }
}
