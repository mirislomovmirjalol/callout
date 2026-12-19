//! Callout fun audio, compiled to WebAssembly and run inside AudioWorklets (see public/worklets/fx.js and replay.js).
//!
//! No allocation and no panic in the audio path: every buffer is a fixed array, every index is masked or clamped.
//! The C interface at the bottom is the whole contract with JavaScript:
//!
//!   io_ptr()                       a block of `BLOCK` f32 shared with JavaScript (input and output)
//!   fx_init(rate)  fx_voice(v)     voice changer: set up, choose a voice (0..12)
//!   fx_process(n)                  process n frames of the io block in place
//!   fx_settled()  fx_delay()  fx_max_delay()
//!   ring_init(rate)  ring_reset()  ring_write(n)   Replay: set up, forget, add n frames of the io block
//!   ring_take(ms, copy)            find the last `ms` of talking; returns its length in ms, copies if asked
//!   ring_out_ptr()  ring_out_len()  ring_rate()  ring_stored_frames()
#![cfg_attr(target_arch = "wasm32", no_std)]

pub mod fun;
pub mod math;
pub mod ring;
pub mod shifter;
pub mod voices;

#[cfg(target_arch = "wasm32")]
mod abi {
    use crate::ring::{Ring, CAP, FRAMES, OUT_CAP};
    use crate::voices::{Fx, BLOCK};
    use core::cell::UnsafeCell;

    /// One thread, one owner: an AudioWorklet runs `process` on a single thread.
    struct Global<T>(UnsafeCell<T>);
    unsafe impl<T> Sync for Global<T> {}
    impl<T> Global<T> {
        #[allow(clippy::mut_from_ref)]
        fn get(&self) -> &mut T {
            unsafe { &mut *self.0.get() }
        }
    }

    static FX: Global<Fx> = Global(UnsafeCell::new(Fx::new()));
    static IO: Global<[f32; BLOCK]> = Global(UnsafeCell::new([0.0; BLOCK]));
    static RING_BUF: Global<[i16; CAP]> = Global(UnsafeCell::new([0; CAP]));
    static RING_OUT: Global<[f32; OUT_CAP]> = Global(UnsafeCell::new([0.0; OUT_CAP]));
    static RING_ENERGY: Global<[f32; FRAMES]> = Global(UnsafeCell::new([0.0; FRAMES]));
    static RING_FLAGS: Global<[u8; FRAMES]> = Global(UnsafeCell::new([0; FRAMES]));
    static RING: Global<Option<Ring<'static>>> = Global(UnsafeCell::new(None));

    #[panic_handler]
    fn panic(_: &core::panic::PanicInfo) -> ! {
        core::arch::wasm32::unreachable()
    }

    #[no_mangle]
    pub extern "C" fn io_ptr() -> *mut f32 {
        IO.get().as_mut_ptr()
    }

    #[no_mangle]
    pub extern "C" fn fx_init(rate: f32) {
        FX.get().init(rate);
    }

    #[no_mangle]
    pub extern "C" fn fx_voice(v: u32) {
        FX.get().set_voice(v as usize);
    }

    #[no_mangle]
    pub extern "C" fn fx_process(n: u32) {
        let n = (n as usize).min(BLOCK);
        FX.get().process(&mut IO.get()[..n]);
    }

    #[no_mangle]
    pub extern "C" fn fx_settled() -> u32 {
        FX.get().settled() as u32
    }

    #[no_mangle]
    pub extern "C" fn fx_delay() -> f32 {
        FX.get().delay()
    }

    #[no_mangle]
    pub extern "C" fn fx_max_delay() -> f32 {
        FX.get().max_delay()
    }

    #[no_mangle]
    pub extern "C" fn ring_init(rate: f32) {
        let slot = RING.get();
        if slot.is_none() {
            *slot = Some(Ring::new(&mut RING_BUF.get()[..], &mut RING_OUT.get()[..], &mut RING_ENERGY.get()[..], &mut RING_FLAGS.get()[..]));
        }
        if let Some(r) = slot.as_mut() {
            r.init(if rate.is_finite() { rate.clamp(8_000.0, 192_000.0) } else { 48_000.0 });
        }
    }

    #[no_mangle]
    pub extern "C" fn ring_reset() {
        if let Some(r) = RING.get().as_mut() {
            r.reset();
        }
    }

    #[no_mangle]
    pub extern "C" fn ring_write(n: u32) {
        let n = (n as usize).min(BLOCK);
        if let Some(r) = RING.get().as_mut() {
            r.write(&IO.get()[..n]);
        }
    }

    #[no_mangle]
    pub extern "C" fn ring_take(ms: u32, copy: u32) -> u32 {
        RING.get().as_mut().map_or(0, |r| r.take(ms.min(20_000), copy != 0))
    }

    #[no_mangle]
    pub extern "C" fn ring_out_ptr() -> *const f32 {
        RING_OUT.get().as_ptr()
    }

    #[no_mangle]
    pub extern "C" fn ring_out_len() -> u32 {
        RING.get().as_ref().map_or(0, |r| r.out_len() as u32)
    }

    #[no_mangle]
    pub extern "C" fn ring_rate() -> u32 {
        RING.get().as_ref().map_or(0, |r| r.rate())
    }

    #[no_mangle]
    pub extern "C" fn ring_stored_frames() -> u32 {
        RING.get().as_ref().map_or(0, |r| r.stored() as u32)
    }
}
