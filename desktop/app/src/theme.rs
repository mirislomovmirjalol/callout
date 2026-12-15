//! Every size, font and spacing value that decides how the app looks, in one place, next to the colours in
//! `tokens.rs`. Numbers come from design/SPEC.md.

pub const BODY: &str = "Onest";

// Type scale: 12 tiny helper, 14 secondary, 16 rows and buttons, 20 tray headings, 28 screen titles.
pub const TEXT_SIZE: f32 = 16.0;

// Shapes
pub const TRAY_W: f32 = 420.0;
pub const TRAY_R: f32 = 32.0;
pub const TRAY_PAD: f32 = 24.0;
pub const TRAY_BOTTOM: f32 = 24.0;
pub const HEAD_H: f32 = 54.0;
pub const TILE_H: f32 = 52.0;
pub const TILE_R: f32 = 18.0;
pub const CARD_R: f32 = 24.0;
pub const BTN_H: f32 = 48.0;

// Desktop layout
pub const RAIL_W: f32 = 76.0;
pub const HEADER_MAX_W: f32 = 880.0;
pub const HEADER_H: f32 = 168.0;
pub const HEADER_H_NARROW: f32 = 148.0;
pub const PERSON: f32 = 112.0;
pub const CHAT_W: f32 = 360.0;
pub const CHAT_MARGIN: f32 = 10.0;
pub const DOCK_BTN: f32 = 48.0;

/// Window widths: from here the chat is a fixed column; between the two it is a toggled column; below it is a tray.
pub const CHAT_FIXED_MIN: f32 = 1200.0;
pub const CHAT_TOGGLE_MIN: f32 = 900.0;
/// Below this the rail folds away and the header shows one channel button.
pub const RAIL_MIN: f32 = 640.0;

// Overlay
pub const OVERLAY_W: f32 = 300.0;
pub const OVERLAY_PILL_H: f32 = 36.0;
pub const OVERLAY_NOTE_H: f32 = 32.0;
pub const OVERLAY_GAP: f32 = 8.0;
pub const OVERLAY_MARGIN: f32 = 24.0;
