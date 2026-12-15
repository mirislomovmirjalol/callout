//! Per-OS shims. GPUI gives a transparent pop-up window; the click-through, no-focus and always-on-top
//! behaviour the overlay needs is applied here to the window's own native handle. Nothing in this file
//! touches any other process.

use callout_core::Corner;
use gpui::Window;
use std::sync::OnceLock;

/// What the shim could read back from the native window, for logging and tests.
#[derive(Debug, Default, Clone, PartialEq)]
pub struct OverlayFacts {
    pub click_through: bool,
    pub level: i64,
    pub visible: bool,
    pub frame: (f64, f64, f64, f64),
}

pub fn local_utc_offset_min() -> i32 {
    static OFFSET: OnceLock<i32> = OnceLock::new();
    *OFFSET.get_or_init(imp::utc_offset_min)
}

/// Applies the overlay window flags once, right after the window exists.
pub fn configure_overlay(window: &Window) {
    imp::configure_overlay(window)
}

/// Moves and sizes the overlay in logical pixels inside the main screen's usable area.
pub fn place_overlay(window: &Window, corner: Corner, size: (f32, f32), margin: f32) {
    imp::place_overlay(window, corner, size, margin)
}

/// Shows the overlay without activating anything, or hides it completely.
pub fn set_overlay_visible(window: &Window, visible: bool) {
    imp::set_overlay_visible(window, visible)
}

/// Games steal the top of the z-order; call this every couple of seconds while the overlay is visible.
pub fn keep_on_top(window: &Window) {
    imp::keep_on_top(window)
}

pub fn overlay_facts(window: &Window) -> Option<OverlayFacts> {
    imp::overlay_facts(window)
}

/// Hides the main window to the tray (it stays alive) or brings it back.
pub fn set_window_hidden(window: &Window, hidden: bool) {
    imp::set_window_hidden(window, hidden)
}

#[cfg(target_os = "macos")]
mod imp {
    use super::*;
    use crate::logic::overlay_origin;
    use objc2::rc::Retained;
    use objc2_app_kit::{NSScreen, NSView, NSWindow, NSWindowCollectionBehavior};
    use objc2_foundation::{MainThreadMarker, NSPoint, NSRect, NSSize};
    use raw_window_handle::{HasWindowHandle, RawWindowHandle};

    /// NSScreenSaverWindowLevel: above full-screen windows and the menu bar.
    const OVERLAY_LEVEL: isize = 1000;

    fn ns_window(window: &Window) -> Option<Retained<NSWindow>> {
        let handle = HasWindowHandle::window_handle(window).ok()?;
        match handle.as_raw() {
            RawWindowHandle::AppKit(h) => {
                // SAFETY: the pointer is the live NSView GPUI created, and we are on the main thread.
                let view: &NSView = unsafe { h.ns_view.cast::<NSView>().as_ref() };
                view.window()
            }
            _ => None,
        }
    }

    pub fn utc_offset_min() -> i32 {
        let out = std::process::Command::new("date").arg("+%z").output().ok();
        let s = out.map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string()).unwrap_or_default();
        let (sign, rest) = match s.chars().next() {
            Some('-') => (-1, &s[1..]),
            Some('+') => (1, &s[1..]),
            _ => return 0,
        };
        if rest.len() != 4 {
            return 0;
        }
        let h: i32 = rest[..2].parse().unwrap_or(0);
        let m: i32 = rest[2..].parse().unwrap_or(0);
        sign * (h * 60 + m)
    }

    pub fn configure_overlay(window: &Window) {
        let Some(w) = ns_window(window) else { return };
        w.setIgnoresMouseEvents(true);
        w.setLevel(OVERLAY_LEVEL);
        w.setHasShadow(false);
        w.setOpaque(false);
        w.setHidesOnDeactivate(false);
        w.setCollectionBehavior(
            NSWindowCollectionBehavior::CanJoinAllSpaces
                | NSWindowCollectionBehavior::FullScreenAuxiliary
                | NSWindowCollectionBehavior::Stationary
                | NSWindowCollectionBehavior::IgnoresCycle,
        );
        // Never the key or main window: it is a non-activating panel and nothing here orders it key.
    }

    pub fn place_overlay(window: &Window, corner: Corner, size: (f32, f32), margin: f32) {
        let (Some(w), Some(mtm)) = (ns_window(window), MainThreadMarker::new()) else { return };
        let Some(screen) = NSScreen::mainScreen(mtm) else { return };
        let area = screen.visibleFrame();
        // AppKit's y axis points up; the shared helper works top-down.
        let (x, y_top) = overlay_origin(corner, (area.size.width as f32, area.size.height as f32), size, margin);
        let origin_y = area.origin.y + area.size.height - y_top as f64 - size.1 as f64;
        let frame = NSRect::new(NSPoint::new(area.origin.x + x as f64, origin_y), NSSize::new(size.0 as f64, size.1 as f64));
        w.setFrame_display(frame, true);
    }

    pub fn set_overlay_visible(window: &Window, visible: bool) {
        let Some(w) = ns_window(window) else { return };
        if visible {
            // Does not activate the app or make the window key.
            w.orderFrontRegardless();
        } else {
            w.orderOut(None);
        }
    }

    pub fn keep_on_top(window: &Window) {
        if let Some(w) = ns_window(window).filter(|w| w.isVisible()) {
            w.orderFrontRegardless();
        }
    }

    pub fn overlay_facts(window: &Window) -> Option<OverlayFacts> {
        let w = ns_window(window)?;
        let f = w.frame();
        Some(OverlayFacts {
            click_through: w.ignoresMouseEvents(),
            level: w.level() as i64,
            visible: w.isVisible(),
            frame: (f.origin.x, f.origin.y, f.size.width, f.size.height),
        })
    }

    pub fn set_window_hidden(window: &Window, hidden: bool) {
        let Some(w) = ns_window(window) else { return };
        if hidden {
            w.orderOut(None);
        } else {
            w.makeKeyAndOrderFront(None);
        }
    }
}

#[cfg(target_os = "windows")]
mod imp {
    //! Windows: WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_NOACTIVATE on the overlay's own HWND.
    //!
    //! GPUI creates the pop-up with WS_EX_TOOLWINDOW | WS_EX_TOPMOST (and WS_EX_NOREDIRECTIONBITMAP when it
    //! uses DirectComposition). WS_EX_TRANSPARENT only lets mouse input fall through to windows of other
    //! processes when the window is also layered, and a layered window only shows after
    //! SetLayeredWindowAttributes, so that is called once with full alpha (per-pixel alpha still comes from
    //! the swap chain; no colour key and no UpdateLayeredWindow). Chromium ships the same combination
    //! (WS_EX_LAYERED with a DirectComposition swap chain) on Windows 8 and later. Not verified on hardware
    //! here. An in-process WM_NCHITTEST/HTTRANSPARENT subclass cannot pass clicks to another process.
    use super::*;
    use crate::logic::overlay_origin;
    use raw_window_handle::{HasWindowHandle, RawWindowHandle};
    use windows_sys::Win32::Foundation::{HWND, RECT};
    use windows_sys::Win32::UI::WindowsAndMessaging::*;

    fn hwnd(window: &Window) -> Option<HWND> {
        match HasWindowHandle::window_handle(window).ok()?.as_raw() {
            RawWindowHandle::Win32(h) => Some(h.hwnd.get() as HWND),
            _ => None,
        }
    }

    pub fn utc_offset_min() -> i32 {
        use windows_sys::Win32::System::Time::{GetTimeZoneInformation, TIME_ZONE_INFORMATION};
        // SAFETY: plain out-parameter call.
        unsafe {
            let mut tz: TIME_ZONE_INFORMATION = std::mem::zeroed();
            let r = GetTimeZoneInformation(&mut tz);
            let dst = if r == 2 { tz.DaylightBias } else { tz.StandardBias };
            -(tz.Bias + dst)
        }
    }

    pub fn configure_overlay(window: &Window) {
        let Some(h) = hwnd(window) else { return };
        // SAFETY: h is this process's own live window.
        unsafe {
            let ex = GetWindowLongPtrW(h, GWL_EXSTYLE) as u32;
            let ex = ex | WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW | WS_EX_TOPMOST;
            SetWindowLongPtrW(h, GWL_EXSTYLE, ex as isize);
            SetLayeredWindowAttributes(h, 0, 255, LWA_ALPHA);
            SetWindowPos(h, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_FRAMECHANGED);
        }
    }

    pub fn place_overlay(window: &Window, corner: Corner, size: (f32, f32), margin: f32) {
        let Some(h) = hwnd(window) else { return };
        let scale = window.scale_factor();
        // SAFETY: out-parameter call on a RECT we own.
        unsafe {
            let mut area: RECT = std::mem::zeroed();
            SystemParametersInfoW(SPI_GETWORKAREA, 0, &mut area as *mut _ as *mut _, 0);
            let (aw, ah) = ((area.right - area.left) as f32, (area.bottom - area.top) as f32);
            let (w, hh, m) = (size.0 * scale, size.1 * scale, margin * scale);
            let (x, y) = overlay_origin(corner, (aw, ah), (w, hh), m);
            SetWindowPos(
                h,
                HWND_TOPMOST,
                area.left + x.round() as i32,
                area.top + y.round() as i32,
                w.ceil() as i32,
                hh.ceil() as i32,
                SWP_NOACTIVATE,
            );
        }
    }

    pub fn set_overlay_visible(window: &Window, visible: bool) {
        let Some(h) = hwnd(window) else { return };
        // SAFETY: own window.
        unsafe {
            if visible {
                ShowWindow(h, SW_SHOWNOACTIVATE);
                SetWindowPos(h, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
            } else {
                ShowWindow(h, SW_HIDE);
            }
        }
    }

    pub fn keep_on_top(window: &Window) {
        let Some(h) = hwnd(window) else { return };
        // SAFETY: own window.
        unsafe {
            if IsWindowVisible(h) != 0 {
                SetWindowPos(h, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
            }
        }
    }

    pub fn overlay_facts(window: &Window) -> Option<OverlayFacts> {
        let h = hwnd(window)?;
        // SAFETY: own window.
        unsafe {
            let ex = GetWindowLongPtrW(h, GWL_EXSTYLE) as u32;
            let mut r: RECT = std::mem::zeroed();
            GetWindowRect(h, &mut r);
            Some(OverlayFacts {
                click_through: ex & WS_EX_TRANSPARENT != 0 && ex & WS_EX_LAYERED != 0,
                level: (ex & WS_EX_TOPMOST != 0) as i64,
                visible: IsWindowVisible(h) != 0,
                frame: (r.left as f64, r.top as f64, (r.right - r.left) as f64, (r.bottom - r.top) as f64),
            })
        }
    }

    pub fn set_window_hidden(window: &Window, hidden: bool) {
        let Some(h) = hwnd(window) else { return };
        // SAFETY: own window.
        unsafe {
            ShowWindow(h, if hidden { SW_HIDE } else { SW_SHOW });
            if !hidden {
                SetForegroundWindow(h);
            }
        }
    }
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
mod imp {
    use super::*;
    pub fn utc_offset_min() -> i32 {
        0
    }
    pub fn configure_overlay(_: &Window) {}
    pub fn place_overlay(_: &Window, _: Corner, _: (f32, f32), _: f32) {}
    pub fn set_overlay_visible(_: &Window, _: bool) {}
    pub fn keep_on_top(_: &Window) {}
    pub fn overlay_facts(_: &Window) -> Option<OverlayFacts> {
        None
    }
    pub fn set_window_hidden(_: &Window, _: bool) {}
}
