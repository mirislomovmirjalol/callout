//! Cues (synthesised, a port of web/src/lib/audio/sounds.ts) and soundboard clips (shared/sounds/*.wav).
//! Both live in one table of 48 kHz mono clips; the mixer plays them by index.

use super::{dsp::Biquad, wav};
use std::sync::OnceLock;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Cue {
    Join,
    Leave,
    Move,
    Mute,
    Unmute,
    Deafen,
    Undeafen,
    PttOn,
    PttOff,
    Disconnect,
    Chat,
}

pub const CUES: [Cue; 11] = [
    Cue::Join,
    Cue::Leave,
    Cue::Move,
    Cue::Mute,
    Cue::Unmute,
    Cue::Deafen,
    Cue::Undeafen,
    Cue::PttOn,
    Cue::PttOff,
    Cue::Disconnect,
    Cue::Chat,
];

/// A soundboard clip: its protocol id and the name shown everywhere.
#[derive(Debug, Clone, serde::Deserialize)]
pub struct Sound {
    pub id: String,
    pub label: String,
    /// Object colour name of its tile (blue, green, orange, red, violet, teal, pink, gold, graphite).
    pub color: String,
}

/// The one list of soundboard clips (ids, names, order): shared/sounds/sounds.json, also read by the web app and the phone page.
pub fn sounds() -> &'static [Sound] {
    static LIST: OnceLock<Vec<Sound>> = OnceLock::new();
    LIST.get_or_init(|| serde_json::from_str(include_str!("../../../../shared/sounds/sounds.json")).expect("shared/sounds/sounds.json"))
}

/// The name of a clip, for notices.
pub fn sound_label(id: &str) -> String {
    sounds().iter().find(|s| s.id == id).map_or_else(|| id.to_string(), |s| s.label.clone())
}

/// Clip index of a cue.
pub fn cue_index(cue: Cue) -> usize {
    CUES.iter().position(|&c| c == cue).unwrap_or(0)
}

/// Clip index of a soundboard id, or None for an unknown one.
pub fn sound_index(id: &str) -> Option<usize> {
    sounds().iter().position(|s| s.id == id).map(|i| CUES.len() + i)
}

struct Note {
    at: f32,
    from: f32,
    to: Option<f32>,
    dur: f32,
    triangle: bool,
    gain: f32,
}

const fn note(at: f32, from: f32, dur: f32) -> Note {
    Note { at, from, to: None, dur, triangle: false, gain: 1.0 }
}

fn notes(cue: Cue) -> Vec<Note> {
    let tri = |at, from, to: Option<f32>, dur| Note { at, from, to, dur, triangle: true, gain: 1.0 };
    match cue {
        Cue::Join => vec![note(0.0, 659.3, 0.07), note(0.07, 987.8, 0.11)],
        Cue::Leave => vec![note(0.0, 784.0, 0.07), note(0.07, 523.3, 0.11)],
        Cue::Move => vec![tri(0.0, 440.0, Some(740.0), 0.12)],
        Cue::Mute => vec![tri(0.0, 520.0, Some(330.0), 0.1)],
        Cue::Unmute => vec![tri(0.0, 330.0, Some(520.0), 0.1)],
        Cue::Deafen => vec![tri(0.0, 392.0, None, 0.07), tri(0.07, 261.6, None, 0.1)],
        Cue::Undeafen => vec![tri(0.0, 261.6, None, 0.07), tri(0.07, 392.0, None, 0.1)],
        Cue::PttOn => vec![Note { gain: 0.7, ..note(0.0, 1175.0, 0.045) }],
        Cue::PttOff => vec![Note { gain: 0.55, ..note(0.0, 880.0, 0.05) }],
        Cue::Disconnect => vec![note(0.0, 466.2, 0.06), note(0.06, 370.0, 0.06), note(0.12, 277.2, 0.14)],
        // Two soft high blips, a little quieter than the others.
        Cue::Chat => vec![Note { gain: 0.6, ..note(0.0, 1318.5, 0.04) }, Note { gain: 0.6, ..note(0.05, 1760.0, 0.06) }],
    }
}

fn triangle(phase: f32) -> f32 {
    let p = phase - phase.floor();
    4.0 * (p - 0.5).abs() - 1.0
}

/// One cue at unit master gain (the mixer scales it with the sound volume).
pub fn synth(cue: Cue) -> Vec<f32> {
    let rate = 48_000.0f32;
    let list = notes(cue);
    let total = list.iter().map(|n| n.at + n.dur + 0.04).fold(0.0, f32::max) + 0.02;
    let mut out = vec![0.0f32; (total * rate) as usize + 1];
    for n in &list {
        let start = (n.at * rate) as usize;
        let len = ((n.dur + 0.04) * rate) as usize;
        let mut phase = 0.0f32;
        for i in 0..len {
            if start + i >= out.len() {
                break;
            }
            let t = i as f32 / rate;
            let f = match n.to {
                Some(to) if t < n.dur => n.from * (to / n.from).powf(t / n.dur),
                Some(to) => to,
                None => n.from,
            };
            phase += f / rate;
            let wave = if n.triangle { triangle(phase) } else { (2.0 * std::f32::consts::PI * phase).sin() };
            // Exponential envelope: 0.0001 -> peak over 8 ms, then back down by the end of the note.
            let env = if t < 0.008 {
                0.0001 * (n.gain / 0.0001f32).powf(t / 0.008)
            } else if t < n.dur + 0.02 {
                n.gain * (0.0001 / n.gain).powf((t - 0.008) / (n.dur + 0.02 - 0.008))
            } else {
                0.0
            };
            out[start + i] += wave * env;
        }
    }
    let mut lp = Biquad::lowpass(3800.0, 1.0);
    for x in out.iter_mut() {
        *x = lp.run(*x);
    }
    out
}

/// Master gain of a cue for a sound volume v in 0..1 (the web's 0.32 v^2 + 0.02 v).
pub fn cue_gain(v: f32) -> f32 {
    let v = v.clamp(0.0, 1.0);
    0.32 * v * v + 0.02 * v
}

/// Soundboard gain for a sound volume v in 0..1: 0.5 is a comfortable level, 1 is loud but not clipping.
pub fn sound_gain(v: f32) -> f32 {
    let v = v.clamp(0.0, 1.0);
    v * (0.4 + 0.8 * v)
}

static BASE: OnceLock<Vec<Vec<f32>>> = OnceLock::new();

const FILES: [(&str, &[u8]); 8] = [
    ("airhorn", include_bytes!("../../../../shared/sounds/airhorn.wav")),
    ("rimshot", include_bytes!("../../../../shared/sounds/rimshot.wav")),
    ("sad-trombone", include_bytes!("../../../../shared/sounds/sad-trombone.wav")),
    ("ding", include_bytes!("../../../../shared/sounds/ding.wav")),
    ("buzzer", include_bytes!("../../../../shared/sounds/buzzer.wav")),
    ("crickets", include_bytes!("../../../../shared/sounds/crickets.wav")),
    ("fanfare", include_bytes!("../../../../shared/sounds/fanfare.wav")),
    ("boing", include_bytes!("../../../../shared/sounds/boing.wav")),
];

/// Every clip at 48 kHz: the cues first, then the soundboard in the order of the shared list.
pub fn base_clips() -> &'static [Vec<f32>] {
    BASE.get_or_init(|| {
        let mut all: Vec<Vec<f32>> = CUES.iter().map(|&c| synth(c)).collect();
        for sound in sounds() {
            let bytes = FILES.iter().find(|(id, _)| *id == sound.id).map_or(&[][..], |(_, b)| b);
            let clip = match wav::parse_wav(bytes) {
                Some(w) => super::resample::resample_clip(&w.samples, w.rate, 48_000),
                None => Vec::new(),
            };
            all.push(clip);
        }
        all
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cues_are_short_audible_and_finite() {
        for &c in &CUES {
            let x = synth(c);
            let peak = x.iter().fold(0.0f32, |a, &b| a.max(b.abs()));
            assert!(x.iter().all(|v| v.is_finite()));
            assert!(peak > 0.2 && peak < 1.5, "{c:?} peak {peak}");
            assert!(x.len() < 48_000 / 2, "{c:?} {}", x.len());
        }
    }

    #[test]
    fn all_soundboard_clips_load() {
        let clips = base_clips();
        assert_eq!(clips.len(), CUES.len() + sounds().len());
        assert_eq!(sounds().len(), FILES.len());
        for (i, s) in sounds().iter().enumerate() {
            assert!(clips[CUES.len() + i].len() > 4800, "{}", s.id);
            assert_eq!(sound_index(&s.id), Some(CUES.len() + i));
        }
        assert_eq!(sound_index("nope"), None);
    }

    #[test]
    fn volume_curves() {
        assert_eq!(cue_gain(0.0), 0.0);
        assert!((cue_gain(1.0) - 0.34).abs() < 1e-6);
        assert!(sound_gain(0.5) > 0.3 && sound_gain(1.0) <= 1.3);
    }
}
