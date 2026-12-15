//! Embedded fonts and icons.

use gpui::{AssetSource, SharedString};
use std::borrow::Cow;

pub struct Assets;

const ICONS: &[(&str, &str)] = &[
    ("icons/mic.svg", include_str!("../assets/icons/mic.svg")),
    ("icons/mic-off.svg", include_str!("../assets/icons/mic-off.svg")),
    ("icons/headphones.svg", include_str!("../assets/icons/headphones.svg")),
    ("icons/headphones-off.svg", include_str!("../assets/icons/headphones-off.svg")),
    ("icons/chat.svg", include_str!("../assets/icons/chat.svg")),
    ("icons/sound.svg", include_str!("../assets/icons/sound.svg")),
    ("icons/overlay.svg", include_str!("../assets/icons/overlay.svg")),
    ("icons/settings.svg", include_str!("../assets/icons/settings.svg")),
    ("icons/leave.svg", include_str!("../assets/icons/leave.svg")),
    ("icons/copy.svg", include_str!("../assets/icons/copy.svg")),
    ("icons/check.svg", include_str!("../assets/icons/check.svg")),
    ("icons/close.svg", include_str!("../assets/icons/close.svg")),
    ("icons/send.svg", include_str!("../assets/icons/send.svg")),
    ("icons/plus.svg", include_str!("../assets/icons/plus.svg")),
    ("icons/back.svg", include_str!("../assets/icons/back.svg")),
    ("icons/forward.svg", include_str!("../assets/icons/forward.svg")),
    ("icons/lock.svg", include_str!("../assets/icons/lock.svg")),
    ("icons/link.svg", include_str!("../assets/icons/link.svg")),
    ("icons/chevron.svg", include_str!("../assets/icons/chevron.svg")),
    ("icons/wifi.svg", include_str!("../assets/icons/wifi.svg")),
];

impl AssetSource for Assets {
    fn load(&self, path: &str) -> anyhow::Result<Option<Cow<'static, [u8]>>> {
        Ok(ICONS.iter().find(|(p, _)| *p == path).map(|(_, s)| Cow::Borrowed(s.as_bytes())))
    }

    fn list(&self, path: &str) -> anyhow::Result<Vec<SharedString>> {
        Ok(ICONS.iter().filter(|(p, _)| p.starts_with(path)).map(|(p, _)| SharedString::from(*p)).collect())
    }
}

pub fn fonts() -> Vec<Cow<'static, [u8]>> {
    vec![
        Cow::Borrowed(include_bytes!("../assets/fonts/SofiaSans-Regular.ttf").as_slice()),
        Cow::Borrowed(include_bytes!("../assets/fonts/SofiaSans-Medium.ttf").as_slice()),
        Cow::Borrowed(include_bytes!("../assets/fonts/SofiaSans-SemiBold.ttf").as_slice()),
        Cow::Borrowed(include_bytes!("../assets/fonts/SofiaSansExtraCondensed-ExtraBold.ttf").as_slice()),
    ]
}
