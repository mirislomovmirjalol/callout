//! UI-only preferences that the engine's settings do not carry: where the window was.

use serde::{Deserialize, Serialize};
use std::{collections::HashMap, path::PathBuf};

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq)]
pub struct WindowGeom {
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
}

fn path() -> Option<PathBuf> {
    let base = if cfg!(target_os = "windows") {
        std::env::var_os("APPDATA").map(PathBuf::from)?
    } else if cfg!(target_os = "macos") {
        PathBuf::from(std::env::var_os("HOME")?).join("Library/Application Support")
    } else {
        std::env::var_os("XDG_CONFIG_HOME").map(PathBuf::from).or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".config")))?
    };
    Some(base.join("Callout").join("window.json"))
}

fn looks_path() -> Option<PathBuf> {
    path().map(|p| p.with_file_name("rooms.json"))
}

/// The colour and glyph picked for each room, by room name: (object colour index, glyph index).
pub fn load_looks() -> HashMap<String, (usize, usize)> {
    looks_path().and_then(|p| std::fs::read(p).ok()).and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
}

pub fn save_looks(looks: &HashMap<String, (usize, usize)>) {
    if let Some(p) = looks_path() {
        if let Some(dir) = p.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        if let Ok(json) = serde_json::to_vec(looks) {
            let _ = std::fs::write(p, json);
        }
    }
}

pub fn load() -> Option<WindowGeom> {
    let g: WindowGeom = serde_json::from_slice(&std::fs::read(path()?).ok()?).ok()?;
    sane(g)
}

fn sane(g: WindowGeom) -> Option<WindowGeom> {
    let ok = g.w >= 360.0 && g.h >= 480.0 && g.w < 8000.0 && g.h < 8000.0 && g.x.abs() < 20000.0 && g.y.abs() < 20000.0;
    ok.then_some(g)
}

pub fn save(g: WindowGeom) {
    if let Some(p) = path() {
        if let Some(dir) = p.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        if let Ok(json) = serde_json::to_vec(&g) {
            let _ = std::fs::write(p, json);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_nonsense_geometry() {
        assert!(sane(WindowGeom { x: 10.0, y: 10.0, w: 1000.0, h: 700.0 }).is_some());
        assert!(sane(WindowGeom { x: 10.0, y: 10.0, w: 10.0, h: 700.0 }).is_none());
        assert!(sane(WindowGeom { x: 1e9, y: 10.0, w: 1000.0, h: 700.0 }).is_none());
    }
}
