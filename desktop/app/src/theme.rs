//! Every size, font and spacing value that decides how the app looks, in one place, next to the colours in
//! `tokens.rs`. A reskin means editing these two files; the views only compose them.

pub const BODY: &str = "Sofia Sans";
pub const DISPLAY: &str = "Sofia Sans Extra Condensed";

// Type
pub const TEXT_SIZE: f32 = 15.0;
pub const NAME_SIZE: f32 = 28.0;
pub const SPACE_NAME_SIZE: f32 = 32.0;
pub const HEADLINE_SIZE: f32 = 68.0;
pub const HEADLINE_SIZE_NARROW: f32 = 52.0;
pub const SECTION_SIZE: f32 = 24.0;

// Heights
pub const ROW_H: f32 = 56.0;
pub const HEADER_H: f32 = 72.0;
pub const DOCK_H: f32 = 80.0;
pub const BIG_BUTTON_H: f32 = 56.0;
pub const BIG_BUTTON_MIN_W: f32 = 132.0;
pub const CONTROL_H: f32 = 36.0;
pub const INPUT_H: f32 = 40.0;

// Widths
pub const CHANNELS_W: f32 = 200.0;
pub const CHAT_W: f32 = 320.0;
pub const FORM_W: f32 = 420.0;
pub const SETTINGS_W: f32 = 640.0;
pub const CARD_W: f32 = 290.0;

// The meter row: idle bar width, and how far the fill reaches at once when someone starts talking
pub const IDLE_BAR: f32 = 6.0;

// Overlay
pub const OVERLAY_W: f32 = 280.0;
pub const OVERLAY_ROW_H: f32 = 40.0;
pub const OVERLAY_NOTICE_H: f32 = 34.0;
pub const OVERLAY_GAP: f32 = 6.0;
pub const OVERLAY_MARGIN: f32 = 24.0;
pub const OVERLAY_NAME_SIZE: f32 = 22.0;
