//! Windows: low-level keyboard and mouse hooks on a dedicated thread with a message loop (ptt-helper/hook_windows.go).
//!
//! The hooks only observe: they always call the next hook, so no key is ever swallowed. Windows silently removes a
//! low-level hook whose callback is slow (LowLevelHooksTimeout), so the callbacks do nothing but a non-blocking
//! `try_send` of a small record.

use super::{HookSink, RawKey, RawKind};
use std::{ptr::null_mut, sync::OnceLock, thread};
use windows_sys::Win32::{
    Foundation::{LPARAM, LRESULT, WPARAM},
    UI::WindowsAndMessaging::{
        CallNextHookEx, GetMessageW, KBDLLHOOKSTRUCT, MSG, MSLLHOOKSTRUCT, SetWindowsHookExW, WH_KEYBOARD_LL, WH_MOUSE_LL,
        WM_KEYDOWN, WM_KEYUP, WM_MBUTTONDOWN, WM_MBUTTONUP, WM_SYSKEYDOWN, WM_SYSKEYUP, WM_XBUTTONDOWN, WM_XBUTTONUP,
    },
};

static SINK: OnceLock<HookSink> = OnceLock::new();

const HC_ACTION: i32 = 0;
const LLKHF_EXTENDED: u32 = 0x01;

fn push(kind: RawKind, code: u32, extended: bool, down: bool) {
    if let Some(sink) = SINK.get() {
        sink.key(RawKey { kind, code, extended, down });
    }
}

unsafe extern "system" fn keyboard_proc(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    if code == HC_ACTION {
        let down = match wparam as u32 {
            WM_KEYDOWN | WM_SYSKEYDOWN => Some(true),
            WM_KEYUP | WM_SYSKEYUP => Some(false),
            _ => None,
        };
        if let Some(down) = down {
            // SAFETY: for WH_KEYBOARD_LL with HC_ACTION, lparam points to a KBDLLHOOKSTRUCT that Windows owns for the
            // duration of this call.
            let k = unsafe { &*(lparam as *const KBDLLHOOKSTRUCT) };
            push(RawKind::Vk, k.vkCode, k.flags & LLKHF_EXTENDED != 0, down);
        }
    }
    // Always pass the input on: we only observe.
    unsafe { CallNextHookEx(null_mut(), code, wparam, lparam) }
}

unsafe extern "system" fn mouse_proc(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    // Mouse moves arrive at 1000+ Hz: bail out before touching anything.
    if code == HC_ACTION {
        match wparam as u32 {
            WM_MBUTTONDOWN => push(RawKind::Mouse, 2, false, true),
            WM_MBUTTONUP => push(RawKind::Mouse, 2, false, false),
            WM_XBUTTONDOWN | WM_XBUTTONUP => {
                // SAFETY: lparam points to an MSLLHOOKSTRUCT for the duration of the call.
                let m = unsafe { &*(lparam as *const MSLLHOOKSTRUCT) };
                // High word of mouseData: 1 = XBUTTON1 (Mouse 4), 2 = XBUTTON2 (Mouse 5).
                let button = match m.mouseData >> 16 {
                    1 => Some(3),
                    2 => Some(4),
                    _ => None,
                };
                if let Some(b) = button {
                    push(RawKind::Mouse, b, false, wparam as u32 == WM_XBUTTONDOWN);
                }
            }
            _ => {}
        }
    }
    unsafe { CallNextHookEx(null_mut(), code, wparam, lparam) }
}

pub fn spawn(sink: HookSink) {
    let _ = SINK.set(sink.clone());
    let _ = thread::Builder::new().name("callout-hooks".into()).spawn(move || {
        // SAFETY: plain Win32 calls; the hooks live as long as this thread's message loop.
        unsafe {
            let kb = SetWindowsHookExW(WH_KEYBOARD_LL, Some(keyboard_proc), null_mut(), 0);
            let ms = SetWindowsHookExW(WH_MOUSE_LL, Some(mouse_proc), null_mut(), 0);
            if kb.is_null() || ms.is_null() {
                sink.notice("Global hotkeys could not be installed. Another program may be blocking keyboard hooks.".into());
                if kb.is_null() && ms.is_null() {
                    return;
                }
            }
            let mut msg: MSG = std::mem::zeroed();
            // 0 = WM_QUIT, -1 = error. A hook thread without a message loop would stop receiving events.
            while GetMessageW(&mut msg, null_mut(), 0, 0) > 0 {}
        }
    });
}
