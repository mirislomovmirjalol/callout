//! The fun voices (indices 6 and up). Each one is a struct with the shape of `voices::Radio`:
//!
//!   pub const fn new() -> Self      ALL ZERO (Fx lives in a zero-filled static; any non-zero field bloats fx.wasm)
//!   pub fn configure(&mut self, fs: f32)   real values here; fs may be 8 kHz .. 192 kHz
//!   pub fn reset(&mut self)                clean state when the voice starts from silence
//!   pub fn run(&mut self, src: &[f32], dst: &mut [f32])   src.len() == dst.len() <= BLOCK, no alloc, no panic
//!
//! Voices built on a `Shifter` also have `feed(&mut self, src: &[f32])` (keep warm while not running),
//! `delay() -> f32` and `max_delay() -> f32` (in samples, like `Shifter`).
pub mod color;
pub mod pitched;
pub mod space;
