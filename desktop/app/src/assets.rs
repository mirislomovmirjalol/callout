//! Embedded fonts and icons.

use gpui::{AssetSource, SharedString};
use std::borrow::Cow;

pub struct Assets;

const ICONS: &[(&str, &str)] = &[
    ("icons/back.svg", include_str!("../assets/icons/back.svg")),
    ("icons/bell.svg", include_str!("../assets/icons/bell.svg")),
    ("icons/chat.svg", include_str!("../assets/icons/chat.svg")),
    ("icons/check.svg", include_str!("../assets/icons/check.svg")),
    ("icons/chevron.svg", include_str!("../assets/icons/chevron.svg")),
    ("icons/close.svg", include_str!("../assets/icons/close.svg")),
    ("icons/copy.svg", include_str!("../assets/icons/copy.svg")),
    ("icons/forward.svg", include_str!("../assets/icons/forward.svg")),
    ("icons/hash.svg", include_str!("../assets/icons/hash.svg")),
    ("icons/headphones-off.svg", include_str!("../assets/icons/headphones-off.svg")),
    ("icons/headphones.svg", include_str!("../assets/icons/headphones.svg")),
    ("icons/keyboard.svg", include_str!("../assets/icons/keyboard.svg")),
    ("icons/leave.svg", include_str!("../assets/icons/leave.svg")),
    ("icons/link.svg", include_str!("../assets/icons/link.svg")),
    ("icons/lock.svg", include_str!("../assets/icons/lock.svg")),
    ("icons/mic-off.svg", include_str!("../assets/icons/mic-off.svg")),
    ("icons/mic.svg", include_str!("../assets/icons/mic.svg")),
    ("icons/monitor.svg", include_str!("../assets/icons/monitor.svg")),
    ("icons/moon-line.svg", include_str!("../assets/icons/moon-line.svg")),
    ("icons/overlay.svg", include_str!("../assets/icons/overlay.svg")),
    ("icons/plus.svg", include_str!("../assets/icons/plus.svg")),
    ("icons/s-ace.svg", include_str!("../assets/icons/s-ace.svg")),
    ("icons/s-cheer.svg", include_str!("../assets/icons/s-cheer.svg")),
    ("icons/s-clock.svg", include_str!("../assets/icons/s-clock.svg")),
    ("icons/s-drum.svg", include_str!("../assets/icons/s-drum.svg")),
    ("icons/s-horn.svg", include_str!("../assets/icons/s-horn.svg")),
    ("icons/s-nice.svg", include_str!("../assets/icons/s-nice.svg")),
    ("icons/s-nope.svg", include_str!("../assets/icons/s-nope.svg")),
    ("icons/s-sad.svg", include_str!("../assets/icons/s-sad.svg")),
    ("icons/send.svg", include_str!("../assets/icons/send.svg")),
    ("icons/settings.svg", include_str!("../assets/icons/settings.svg")),
    ("icons/sound.svg", include_str!("../assets/icons/sound.svg")),
    ("icons/sun.svg", include_str!("../assets/icons/sun.svg")),
    ("icons/user.svg", include_str!("../assets/icons/user.svg")),
    ("icons/users.svg", include_str!("../assets/icons/users.svg")),
    ("icons/volume.svg", include_str!("../assets/icons/volume.svg")),
    ("icons/wave.svg", include_str!("../assets/icons/wave.svg")),
    ("icons/wifi.svg", include_str!("../assets/icons/wifi.svg")),
    ("glyphs/bolt.svg", include_str!("../assets/glyphs/bolt.svg")),
    ("glyphs/crown.svg", include_str!("../assets/glyphs/crown.svg")),
    ("glyphs/flame.svg", include_str!("../assets/glyphs/flame.svg")),
    ("glyphs/ghost.svg", include_str!("../assets/glyphs/ghost.svg")),
    ("glyphs/leaf.svg", include_str!("../assets/glyphs/leaf.svg")),
    ("glyphs/moon.svg", include_str!("../assets/glyphs/moon.svg")),
    ("glyphs/star.svg", include_str!("../assets/glyphs/star.svg")),
    ("glyphs/wave.svg", include_str!("../assets/glyphs/wave.svg")),
];

impl AssetSource for Assets {
    fn load(&self, path: &str) -> anyhow::Result<Option<Cow<'static, [u8]>>> {
        Ok(ICONS.iter().find(|(p, _)| *p == path).map(|(_, s)| Cow::Borrowed(s.as_bytes())))
    }

    fn list(&self, path: &str) -> anyhow::Result<Vec<SharedString>> {
        Ok(ICONS.iter().filter(|(p, _)| p.starts_with(path)).map(|(p, _)| SharedString::from(*p)).collect())
    }
}

/// Onest, 400 / 500 / 600: the three weights the design uses, with Latin, Cyrillic and the Uzbek modifier letters.
pub fn fonts() -> Vec<Cow<'static, [u8]>> {
    vec![
        Cow::Borrowed(include_bytes!("../assets/fonts/Onest-Regular.ttf").as_slice()),
        Cow::Borrowed(include_bytes!("../assets/fonts/Onest-Medium.ttf").as_slice()),
        Cow::Borrowed(include_bytes!("../assets/fonts/Onest-SemiBold.ttf").as_slice()),
    ]
}
