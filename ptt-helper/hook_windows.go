//go:build windows

package main

import (
	"fmt"
	"runtime"
	"unsafe"

	"golang.org/x/sys/windows"
)

var (
	user32                = windows.NewLazySystemDLL("user32.dll")
	procSetWindowsHookExW = user32.NewProc("SetWindowsHookExW")
	procCallNextHookEx    = user32.NewProc("CallNextHookEx")
	procGetMessageW       = user32.NewProc("GetMessageW")
	kernel32              = windows.NewLazySystemDLL("kernel32.dll")
	procSetConsoleTitleW  = kernel32.NewProc("SetConsoleTitleW")
	hookEvents            chan<- KeyEvent
)

const (
	whKeyboardLL = 13
	whMouseLL    = 14
	hcAction     = 0

	wmKeyDown     = 0x0100
	wmKeyUp       = 0x0101
	wmSysKeyDown  = 0x0104
	wmSysKeyUp    = 0x0105
	wmMButtonDown = 0x0207
	wmMButtonUp   = 0x0208
	wmXButtonDown = 0x020B
	wmXButtonUp   = 0x020C

	llkhfExtended = 0x01
)

// KBDLLHOOKSTRUCT
type kbdLLHook struct {
	VkCode      uint32
	ScanCode    uint32
	Flags       uint32
	Time        uint32
	DwExtraInfo uintptr
}

// MSLLHOOKSTRUCT
type msLLHook struct {
	X, Y        int32
	MouseData   uint32
	Flags       uint32
	Time        uint32
	DwExtraInfo uintptr
}

type winMsg struct {
	Hwnd    uintptr
	Message uint32
	WParam  uintptr
	LParam  uintptr
	Time    uint32
	PtX     int32
	PtY     int32
}

// ptrOf converts the lParam handed to a hook callback into a pointer. Going
// through a pointer-to-uintptr keeps `go vet` quiet about unsafe.Pointer misuse;
// lParam points at a struct owned by Windows for the duration of the callback.
func ptrOf(lParam uintptr) unsafe.Pointer {
	return *(*unsafe.Pointer)(unsafe.Pointer(&lParam))
}

// push must stay trivial: Windows silently removes low-level hooks whose
// callback is slow (LowLevelHooksTimeout). Never block, never log here.
func push(key string, down bool) {
	select {
	case hookEvents <- KeyEvent{key, down}:
	default:
	}
}

func keyboardProc(nCode int32, wParam, lParam uintptr) uintptr {
	if nCode == hcAction {
		var down bool
		relevant := true
		switch wParam {
		case wmKeyDown, wmSysKeyDown:
			down = true
		case wmKeyUp, wmSysKeyUp:
		default:
			relevant = false
		}
		if relevant {
			k := (*kbdLLHook)(ptrOf(lParam))
			push(VKName(k.VkCode, k.Flags&llkhfExtended != 0), down)
		}
	}
	r, _, _ := procCallNextHookEx.Call(0, uintptr(nCode), wParam, lParam)
	return r // always pass input on: we only observe
}

func mouseProc(nCode int32, wParam, lParam uintptr) uintptr {
	// Mouse moves arrive at 1000+ Hz: bail out before touching anything.
	if nCode == hcAction {
		switch wParam {
		case wmMButtonDown:
			push(KeyMiddle, true)
		case wmMButtonUp:
			push(KeyMiddle, false)
		case wmXButtonDown, wmXButtonUp:
			m := (*msLLHook)(ptrOf(lParam))
			name := ""
			switch m.MouseData >> 16 {
			case 1:
				name = KeyMouse4
			case 2:
				name = KeyMouse5
			}
			if name != "" {
				push(name, wParam == wmXButtonDown)
			}
		}
	}
	r, _, _ := procCallNextHookEx.Call(0, uintptr(nCode), wParam, lParam)
	return r
}

func platformInit() {
	// Clicking inside a console enters "QuickEdit" selection mode, which
	// freezes anything that prints. Turn it off.
	h, err := windows.GetStdHandle(windows.STD_INPUT_HANDLE)
	if err == nil {
		var mode uint32
		if windows.GetConsoleMode(h, &mode) == nil {
			mode &^= windows.ENABLE_QUICK_EDIT_MODE
			mode |= windows.ENABLE_EXTENDED_FLAGS
			_ = windows.SetConsoleMode(h, mode)
		}
	}
	title, _ := windows.UTF16PtrFromString("Callout PTT")
	_, _, _ = procSetConsoleTitleW.Call(uintptr(unsafe.Pointer(title)))
}

// RunHook installs both hooks on a dedicated OS thread and pumps messages
// forever. It only returns on failure.
func RunHook(events chan<- KeyEvent) error {
	hookEvents = events
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()

	kb := windows.NewCallback(keyboardProc)
	ms := windows.NewCallback(mouseProc)
	hKb, _, e1 := procSetWindowsHookExW.Call(whKeyboardLL, kb, 0, 0)
	if hKb == 0 {
		return fmt.Errorf("keyboard hook failed: %v", e1)
	}
	hMs, _, e2 := procSetWindowsHookExW.Call(whMouseLL, ms, 0, 0)
	if hMs == 0 {
		return fmt.Errorf("mouse hook failed: %v", e2)
	}

	var msg winMsg
	for {
		r, _, err := procGetMessageW.Call(uintptr(unsafe.Pointer(&msg)), 0, 0, 0)
		if int32(r) <= 0 { // 0 = WM_QUIT, -1 = error
			return fmt.Errorf("message loop ended: %v", err)
		}
	}
}
