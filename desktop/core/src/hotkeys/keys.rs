//! Readable key names, the same ones on every platform. They are what is saved in the settings and shown to the
//! user. A port of ptt-helper/keys.go, plus a table for macOS key codes.

pub const MOUSE4: &str = "Mouse 4";
pub const MOUSE5: &str = "Mouse 5";
pub const MIDDLE: &str = "Middle Mouse";
pub const ESCAPE: &str = "Esc";

/// Name of a Windows virtual-key code. `extended` is LLKHF_EXTENDED (tells Numpad Enter from Enter).
pub fn vk_name(vk: u32, extended: bool) -> String {
    match vk {
        0x30..=0x39 | 0x41..=0x5A => return char::from_u32(vk).map(String::from).unwrap_or_default(),
        0x70..=0x87 => return format!("F{}", vk - 0x70 + 1),
        0x60..=0x69 => return format!("Numpad {}", vk - 0x60),
        0x0D if extended => return "Numpad Enter".into(),
        _ => {}
    }
    let name = match vk {
        0x08 => "Backspace",
        0x09 => "Tab",
        0x0D => "Enter",
        0x10 => "Shift",
        0x11 => "Ctrl",
        0x12 => "Alt",
        0x13 => "Pause",
        0x14 => "Caps Lock",
        0x1B => ESCAPE,
        0x20 => "Space",
        0x21 => "Page Up",
        0x22 => "Page Down",
        0x23 => "End",
        0x24 => "Home",
        0x25 => "Left Arrow",
        0x26 => "Up Arrow",
        0x27 => "Right Arrow",
        0x28 => "Down Arrow",
        0x2C => "Print Screen",
        0x2D => "Insert",
        0x2E => "Delete",
        0x5B => "Left Win",
        0x5C => "Right Win",
        0x5D => "Menu",
        0x6A => "Numpad *",
        0x6B => "Numpad +",
        0x6D => "Numpad -",
        0x6E => "Numpad .",
        0x6F => "Numpad /",
        0x90 => "Num Lock",
        0x91 => "Scroll Lock",
        0xA0 => "Left Shift",
        0xA1 => "Right Shift",
        0xA2 => "Left Ctrl",
        0xA3 => "Right Ctrl",
        0xA4 => "Left Alt",
        0xA5 => "Right Alt",
        0xBA => ";",
        0xBB => "=",
        0xBC => ",",
        0xBD => "-",
        0xBE => ".",
        0xBF => "/",
        0xC0 => "`",
        0xDB => "[",
        0xDC => "\\",
        0xDD => "]",
        0xDE => "'",
        _ => return format!("Key 0x{vk:02X}"),
    };
    name.into()
}

/// Name of a macOS virtual key code (kVK_*), using the Windows names so a setting means the same everywhere.
pub fn mac_name(code: u32) -> String {
    let name = match code {
        0 => "A",
        11 => "B",
        8 => "C",
        2 => "D",
        14 => "E",
        3 => "F",
        5 => "G",
        4 => "H",
        34 => "I",
        38 => "J",
        40 => "K",
        37 => "L",
        46 => "M",
        45 => "N",
        31 => "O",
        35 => "P",
        12 => "Q",
        15 => "R",
        1 => "S",
        17 => "T",
        32 => "U",
        9 => "V",
        13 => "W",
        7 => "X",
        16 => "Y",
        6 => "Z",
        29 => "0",
        18 => "1",
        19 => "2",
        20 => "3",
        21 => "4",
        23 => "5",
        22 => "6",
        26 => "7",
        28 => "8",
        25 => "9",
        122 => "F1",
        120 => "F2",
        99 => "F3",
        118 => "F4",
        96 => "F5",
        97 => "F6",
        98 => "F7",
        100 => "F8",
        101 => "F9",
        109 => "F10",
        103 => "F11",
        111 => "F12",
        105 => "F13",
        107 => "F14",
        113 => "F15",
        106 => "F16",
        64 => "F17",
        79 => "F18",
        80 => "F19",
        90 => "F20",
        36 => "Enter",
        76 => "Numpad Enter",
        48 => "Tab",
        49 => "Space",
        51 => "Backspace",
        53 => ESCAPE,
        117 => "Delete",
        114 => "Insert",
        115 => "Home",
        119 => "End",
        116 => "Page Up",
        121 => "Page Down",
        123 => "Left Arrow",
        124 => "Right Arrow",
        125 => "Down Arrow",
        126 => "Up Arrow",
        27 => "-",
        24 => "=",
        33 => "[",
        30 => "]",
        42 => "\\",
        41 => ";",
        39 => "'",
        43 => ",",
        47 => ".",
        44 => "/",
        50 => "`",
        82 => "Numpad 0",
        83 => "Numpad 1",
        84 => "Numpad 2",
        85 => "Numpad 3",
        86 => "Numpad 4",
        87 => "Numpad 5",
        88 => "Numpad 6",
        89 => "Numpad 7",
        91 => "Numpad 8",
        92 => "Numpad 9",
        65 => "Numpad .",
        67 => "Numpad *",
        69 => "Numpad +",
        78 => "Numpad -",
        75 => "Numpad /",
        71 => "Num Lock",
        54 => "Right Win",
        55 => "Left Win",
        56 => "Left Shift",
        60 => "Right Shift",
        58 => "Left Alt",
        61 => "Right Alt",
        59 => "Left Ctrl",
        62 => "Right Ctrl",
        57 => "Caps Lock",
        63 => "Fn",
        _ => return format!("Key 0x{code:02X}"),
    };
    name.into()
}

/// Name of a mouse button: 0 = left, 1 = right, 2 = middle, 3 = "back", 4 = "forward" (the numbering of both
/// macOS and the Windows X buttons once shifted). Left and right are never usable as hotkeys.
pub fn mouse_name(button: u32) -> Option<&'static str> {
    match button {
        2 => Some(MIDDLE),
        3 => Some(MOUSE4),
        4 => Some(MOUSE5),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn windows_names_match_the_helper() {
        assert_eq!(vk_name(0x41, false), "A");
        assert_eq!(vk_name(0x35, false), "5");
        assert_eq!(vk_name(0x78, false), "F9");
        assert_eq!(vk_name(0x87, false), "F24");
        assert_eq!(vk_name(0x65, false), "Numpad 5");
        assert_eq!(vk_name(0x0D, true), "Numpad Enter");
        assert_eq!(vk_name(0x0D, false), "Enter");
        assert_eq!(vk_name(0xA2, false), "Left Ctrl");
        assert_eq!(vk_name(0xFF, false), "Key 0xFF");
    }

    #[test]
    fn mac_and_windows_agree() {
        assert_eq!(mac_name(0), "A");
        assert_eq!(mac_name(101), "F9");
        assert_eq!(mac_name(53), vk_name(0x1B, false));
        assert_eq!(mac_name(49), vk_name(0x20, false));
        assert_eq!(mac_name(56), vk_name(0xA0, false));
        assert_eq!(mac_name(9999), "Key 0x270F");
    }

    #[test]
    fn mouse_buttons() {
        assert_eq!(mouse_name(3), Some("Mouse 4"));
        assert_eq!(mouse_name(4), Some("Mouse 5"));
        assert_eq!(mouse_name(2), Some("Middle Mouse"));
        assert_eq!(mouse_name(0), None);
    }
}
