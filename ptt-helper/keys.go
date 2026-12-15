package main

import "fmt"

// Key identifiers are human-readable names. They are what we persist, what we
// send to the page and what the page shows to the user.
const (
	KeyMouse4  = "Mouse 4" // XBUTTON1 (usually "back")
	KeyMouse5  = "Mouse 5" // XBUTTON2 (usually "forward")
	KeyMiddle  = "Middle Mouse"
	KeyEscape  = "Esc"
	DefaultKey = KeyMouse4
)

var vkNames = map[uint32]string{
	0x08: "Backspace", 0x09: "Tab", 0x0D: "Enter", 0x10: "Shift", 0x11: "Ctrl", 0x12: "Alt",
	0x13: "Pause", 0x14: "Caps Lock", 0x1B: KeyEscape, 0x20: "Space",
	0x21: "Page Up", 0x22: "Page Down", 0x23: "End", 0x24: "Home",
	0x25: "Left Arrow", 0x26: "Up Arrow", 0x27: "Right Arrow", 0x28: "Down Arrow",
	0x2C: "Print Screen", 0x2D: "Insert", 0x2E: "Delete",
	0x5B: "Left Win", 0x5C: "Right Win", 0x5D: "Menu",
	0x6A: "Numpad *", 0x6B: "Numpad +", 0x6D: "Numpad -", 0x6E: "Numpad .", 0x6F: "Numpad /",
	0x90: "Num Lock", 0x91: "Scroll Lock",
	0xA0: "Left Shift", 0xA1: "Right Shift", 0xA2: "Left Ctrl", 0xA3: "Right Ctrl",
	0xA4: "Left Alt", 0xA5: "Right Alt",
	0xBA: ";", 0xBB: "=", 0xBC: ",", 0xBD: "-", 0xBE: ".", 0xBF: "/", 0xC0: "`",
	0xDB: "[", 0xDC: "\\", 0xDD: "]", 0xDE: "'",
}

// VKName returns a readable name for a Windows virtual-key code.
// extended is the LLKHF_EXTENDED flag (distinguishes Numpad Enter).
func VKName(vk uint32, extended bool) string {
	switch {
	case vk >= '0' && vk <= '9', vk >= 'A' && vk <= 'Z':
		return string(rune(vk))
	case vk >= 0x70 && vk <= 0x87: // F1..F24
		return fmt.Sprintf("F%d", vk-0x70+1)
	case vk >= 0x60 && vk <= 0x69:
		return fmt.Sprintf("Numpad %d", vk-0x60)
	case vk == 0x0D && extended:
		return "Numpad Enter"
	}
	if n, ok := vkNames[vk]; ok {
		return n
	}
	return fmt.Sprintf("Key 0x%02X", vk)
}

// KeyEvent is a normalised global input event from the platform hook.
type KeyEvent struct {
	Key  string
	Down bool
}
