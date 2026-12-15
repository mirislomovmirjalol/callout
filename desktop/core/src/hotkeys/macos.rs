//! macOS: a listen-only CGEventTap on its own thread (never alters or swallows an event). It needs the Input
//! Monitoring permission. Without it the tap cannot be made: the user gets a Notice, we keep asking politely
//! every few seconds, and the tap starts as soon as the permission is granted.

use super::{HookSink, RawKey, RawKind};
use std::{
    ffi::c_void,
    os::raw::{c_int, c_uint},
    ptr::null_mut,
    thread,
    time::Duration,
};

type CFTypeRef = *const c_void;
type CFMachPortRef = *mut c_void;
type CFRunLoopSourceRef = *mut c_void;
type CFRunLoopRef = *mut c_void;
type CGEventRef = *mut c_void;
type CGEventTapProxy = *mut c_void;
type CFStringRef = *const c_void;

type TapCallback = extern "C" fn(CGEventTapProxy, c_uint, CGEventRef, *mut c_void) -> CGEventRef;

#[link(name = "ApplicationServices", kind = "framework")]
unsafe extern "C" {
    fn CGEventTapCreate(tap: c_uint, place: c_uint, options: c_uint, events: u64, callback: TapCallback, user: *mut c_void) -> CFMachPortRef;
    fn CGEventTapEnable(tap: CFMachPortRef, enable: bool);
    fn CGEventGetIntegerValueField(event: CGEventRef, field: c_uint) -> i64;
    fn CGEventGetFlags(event: CGEventRef) -> u64;
    fn CGPreflightListenEventAccess() -> bool;
    fn CGRequestListenEventAccess() -> bool;
}

#[link(name = "CoreFoundation", kind = "framework")]
unsafe extern "C" {
    static kCFRunLoopCommonModes: CFStringRef;
    fn CFMachPortCreateRunLoopSource(allocator: CFTypeRef, port: CFMachPortRef, order: c_int) -> CFRunLoopSourceRef;
    fn CFRunLoopGetCurrent() -> CFRunLoopRef;
    fn CFRunLoopAddSource(rl: CFRunLoopRef, source: CFRunLoopSourceRef, mode: CFStringRef);
    fn CFRunLoopRun();
}

const SESSION_TAP: c_uint = 1;
const HEAD_INSERT: c_uint = 0;
const LISTEN_ONLY: c_uint = 1;

const KEY_DOWN: c_uint = 10;
const KEY_UP: c_uint = 11;
const FLAGS_CHANGED: c_uint = 12;
const OTHER_MOUSE_DOWN: c_uint = 25;
const OTHER_MOUSE_UP: c_uint = 26;
const TAP_DISABLED_BY_TIMEOUT: c_uint = 0xFFFF_FFFE;
const TAP_DISABLED_BY_USER: c_uint = 0xFFFF_FFFF;

const FIELD_KEYCODE: c_uint = 9;
const FIELD_BUTTON: c_uint = 3;

struct Ctx {
    sink: HookSink,
    tap: std::sync::atomic::AtomicPtr<c_void>,
}

/// Modifier flag bit of a modifier key code, to tell press from release in a flagsChanged event.
fn modifier_mask(code: u32) -> Option<u64> {
    match code {
        56 | 60 => Some(0x0002_0000), // shift
        59 | 62 => Some(0x0004_0000), // control
        58 | 61 => Some(0x0008_0000), // option
        54 | 55 => Some(0x0010_0000), // command
        57 => Some(0x0001_0000),      // caps lock
        63 => Some(0x0080_0000),      // fn
        _ => None,
    }
}

extern "C" fn on_event(_proxy: CGEventTapProxy, kind: c_uint, event: CGEventRef, user: *mut c_void) -> CGEventRef {
    // SAFETY: `user` is the leaked Ctx given at creation, valid for the life of the process.
    let ctx = unsafe { &*(user as *const Ctx) };
    match kind {
        KEY_DOWN | KEY_UP => {
            let code = unsafe { CGEventGetIntegerValueField(event, FIELD_KEYCODE) } as u32;
            ctx.sink.key(RawKey { kind: RawKind::Mac, code, extended: false, down: kind == KEY_DOWN });
        }
        FLAGS_CHANGED => {
            let code = unsafe { CGEventGetIntegerValueField(event, FIELD_KEYCODE) } as u32;
            if let Some(mask) = modifier_mask(code) {
                let down = unsafe { CGEventGetFlags(event) } & mask != 0;
                ctx.sink.key(RawKey { kind: RawKind::Mac, code, extended: false, down });
            }
        }
        OTHER_MOUSE_DOWN | OTHER_MOUSE_UP => {
            let button = unsafe { CGEventGetIntegerValueField(event, FIELD_BUTTON) } as u32;
            ctx.sink.key(RawKey { kind: RawKind::Mouse, code: button, extended: false, down: kind == OTHER_MOUSE_DOWN });
        }
        TAP_DISABLED_BY_TIMEOUT | TAP_DISABLED_BY_USER => {
            // macOS turns a tap off when a callback was slow; ours never is, but turning it back on is free.
            let tap = ctx.tap.load(std::sync::atomic::Ordering::Acquire);
            if !tap.is_null() {
                unsafe { CGEventTapEnable(tap, true) };
            }
        }
        _ => {}
    }
    event
}

pub fn spawn(sink: HookSink) {
    let _ = thread::Builder::new().name("callout-event-tap".into()).spawn(move || {
        let mut told = false;
        loop {
            // SAFETY: plain framework calls with no pointers involved.
            let allowed = unsafe { CGPreflightListenEventAccess() };
            if !allowed {
                if !told {
                    told = true;
                    // Shows the system prompt once and adds Callout to the Input Monitoring list.
                    unsafe { CGRequestListenEventAccess() };
                    sink.notice(
                        "Hotkeys need permission. Open System Settings > Privacy & Security > Input Monitoring and turn Callout on, then restart Callout."
                            .into(),
                    );
                }
                thread::sleep(Duration::from_secs(3));
                continue;
            }
            let ctx: &'static Ctx = Box::leak(Box::new(Ctx { sink: sink.clone(), tap: std::sync::atomic::AtomicPtr::new(null_mut()) }));
            let mask: u64 = [KEY_DOWN, KEY_UP, FLAGS_CHANGED, OTHER_MOUSE_DOWN, OTHER_MOUSE_UP].iter().fold(0, |m, &t| m | 1u64 << t);
            // SAFETY: the callback and `ctx` live for the whole process; the run loop below keeps this thread alive.
            unsafe {
                let tap = CGEventTapCreate(SESSION_TAP, HEAD_INSERT, LISTEN_ONLY, mask, on_event, ctx as *const Ctx as *mut c_void);
                if tap.is_null() {
                    sink.notice("Hotkeys could not be started. Check Input Monitoring in System Settings > Privacy & Security.".into());
                    thread::sleep(Duration::from_secs(5));
                    continue;
                }
                ctx.tap.store(tap, std::sync::atomic::Ordering::Release);
                let source = CFMachPortCreateRunLoopSource(std::ptr::null(), tap, 0);
                if source.is_null() {
                    thread::sleep(Duration::from_secs(5));
                    continue;
                }
                CFRunLoopAddSource(CFRunLoopGetCurrent(), source, kCFRunLoopCommonModes);
                CGEventTapEnable(tap, true);
                CFRunLoopRun();
            }
            return;
        }
    });
}
