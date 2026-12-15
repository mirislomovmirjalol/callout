//! What the global keys mean. A port of ptt-helper/hub.go: repeat filtering, rebinding (Esc cancels) and the safety
//! release of a key that never reports its key-up. No platform code in here, so it is fully testable.

use super::keys::ESCAPE;
use crate::Action;
use std::{
    collections::{BTreeMap, HashSet},
    time::{Duration, Instant},
};

/// A key held longer than this without a key-up is released (the up event got lost).
pub const HOLD_LIMIT: Duration = Duration::from_secs(60);
/// Rebinding gives up after this long.
pub const REBIND_TIMEOUT: Duration = Duration::from_secs(15);

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum HotkeyEvent {
    /// A bound key went down or up. Hold-to-talk uses both; the toggles only look at `down`.
    Action { action: Action, down: bool },
    /// A rebind ended: `Some(key)` is the new binding, `None` means cancelled or timed out.
    Rebound { action: Action, key: Option<String> },
    /// Something the user should know, e.g. a missing permission.
    Notice(String),
}

#[derive(Default)]
pub struct Hub {
    bindings: BTreeMap<Action, String>,
    pressed: HashSet<String>,
    talk_since: Option<Instant>,
    rebinding: Option<(Action, Instant)>,
}

impl Hub {
    pub fn new(bindings: BTreeMap<Action, String>) -> Self {
        Self { bindings, ..Self::default() }
    }

    pub fn set_bindings(&mut self, bindings: BTreeMap<Action, String>) {
        self.bindings = bindings;
    }

    pub fn start_rebind(&mut self, action: Action, now: Instant) -> Vec<HotkeyEvent> {
        let mut out = Vec::new();
        self.release_talk(&mut out);
        self.rebinding = Some((action, now));
        out
    }

    pub fn cancel_rebind(&mut self) -> Vec<HotkeyEvent> {
        match self.rebinding.take() {
            Some((action, _)) => vec![HotkeyEvent::Rebound { action, key: None }],
            None => vec![],
        }
    }

    pub fn is_rebinding(&self) -> bool {
        self.rebinding.is_some()
    }

    fn release_talk(&mut self, out: &mut Vec<HotkeyEvent>) {
        if self.talk_since.take().is_some() {
            out.push(HotkeyEvent::Action { action: Action::Talk, down: false });
        }
    }

    pub fn input(&mut self, key: &str, down: bool, now: Instant) -> Vec<HotkeyEvent> {
        let mut out = Vec::new();
        if down {
            if !self.pressed.insert(key.to_owned()) {
                return out; // auto-repeat while held
            }
        } else {
            self.pressed.remove(key);
        }

        if let Some((action, _)) = self.rebinding {
            if !down {
                return out;
            }
            self.rebinding = None;
            let chosen = (key != ESCAPE).then(|| key.to_owned());
            out.push(HotkeyEvent::Rebound { action, key: chosen });
            return out;
        }

        // Every action bound to this key reacts (two actions on one key is the user's choice).
        let hits: Vec<Action> = self.bindings.iter().filter(|(_, k)| k.as_str() == key).map(|(a, _)| *a).collect();
        for action in hits {
            match action {
                Action::Talk => {
                    if down {
                        if self.talk_since.is_none() {
                            self.talk_since = Some(now);
                            out.push(HotkeyEvent::Action { action, down: true });
                        }
                    } else {
                        self.release_talk(&mut out);
                    }
                }
                _ if down => out.push(HotkeyEvent::Action { action, down: true }),
                _ => {}
            }
        }
        out
    }

    /// Call every few hundred ms: releases a stuck hold-to-talk key and ends a stale rebind.
    pub fn tick(&mut self, now: Instant) -> Vec<HotkeyEvent> {
        let mut out = Vec::new();
        if self.talk_since.is_some_and(|since| now.duration_since(since) >= HOLD_LIMIT) {
            self.release_talk(&mut out);
        }
        if let Some((action, since)) = self.rebinding {
            if now.duration_since(since) >= REBIND_TIMEOUT {
                self.rebinding = None;
                out.push(HotkeyEvent::Rebound { action, key: None });
            }
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hub() -> Hub {
        Hub::new(BTreeMap::from([(Action::Talk, "Mouse 4".to_owned()), (Action::Mute, "F9".to_owned()), (Action::Deafen, "F10".to_owned())]))
    }

    fn act(action: Action, down: bool) -> HotkeyEvent {
        HotkeyEvent::Action { action, down }
    }

    #[test]
    fn hold_to_talk_has_both_edges_and_drops_repeats() {
        let (mut h, t) = (hub(), Instant::now());
        assert_eq!(h.input("Mouse 4", true, t), vec![act(Action::Talk, true)]);
        assert!(h.input("Mouse 4", true, t).is_empty());
        assert!(h.input("Mouse 4", true, t).is_empty());
        assert_eq!(h.input("Mouse 4", false, t), vec![act(Action::Talk, false)]);
        assert!(h.input("Mouse 4", false, t).is_empty());
    }

    #[test]
    fn toggles_fire_on_press_only() {
        let (mut h, t) = (hub(), Instant::now());
        assert_eq!(h.input("F9", true, t), vec![act(Action::Mute, true)]);
        assert!(h.input("F9", false, t).is_empty());
        assert_eq!(h.input("F10", true, t), vec![act(Action::Deafen, true)]);
        assert!(h.input("A", true, t).is_empty());
    }

    #[test]
    fn a_stuck_key_is_released_after_a_minute() {
        let (mut h, t) = (hub(), Instant::now());
        h.input("Mouse 4", true, t);
        assert!(h.tick(t + Duration::from_secs(59)).is_empty());
        assert_eq!(h.tick(t + Duration::from_secs(61)), vec![act(Action::Talk, false)]);
        // The real key-up later changes nothing.
        assert!(h.input("Mouse 4", false, t + Duration::from_secs(70)).is_empty());
    }

    #[test]
    fn rebind_takes_the_next_press_and_esc_cancels() {
        let (mut h, t) = (hub(), Instant::now());
        h.input("Mouse 4", true, t);
        assert_eq!(h.start_rebind(Action::Mute, t), vec![act(Action::Talk, false)]);
        assert_eq!(h.input("Mouse 4", false, t), vec![]);
        assert_eq!(h.input("K", true, t), vec![HotkeyEvent::Rebound { action: Action::Mute, key: Some("K".into()) }]);
        assert!(!h.is_rebinding());
        h.start_rebind(Action::Mute, t);
        assert_eq!(h.input("Esc", true, t), vec![HotkeyEvent::Rebound { action: Action::Mute, key: None }]);
        h.start_rebind(Action::Deafen, t);
        assert_eq!(h.tick(t + Duration::from_secs(16)), vec![HotkeyEvent::Rebound { action: Action::Deafen, key: None }]);
    }

    #[test]
    fn rebind_key_does_not_also_trigger_its_old_action() {
        let (mut h, t) = (hub(), Instant::now());
        h.start_rebind(Action::Deafen, t);
        // F9 is bound to Mute, but while rebinding it is only captured.
        assert_eq!(h.input("F9", true, t), vec![HotkeyEvent::Rebound { action: Action::Deafen, key: Some("F9".into()) }]);
    }
}
