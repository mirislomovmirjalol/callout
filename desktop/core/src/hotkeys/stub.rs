//! Linux: no global hooks yet. It compiles and tells the user instead of failing silently.

use super::HookSink;

pub fn spawn(sink: HookSink) {
    sink.notice("Global hotkeys are not available on this system yet. Use the buttons in the window.".into());
}
