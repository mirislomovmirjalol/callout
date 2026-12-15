//go:build !windows

package main

import (
	"bufio"
	"fmt"
	"os"
	"strings"
)

func platformInit() {}

// RunHook on non-Windows systems is a stdin simulator for development:
//
//	d [key]   press   (default key: "Mouse 4")
//	u [key]   release
//
// Example: "d F9" then "u F9". Real input hooks only exist on Windows.
func RunHook(events chan<- KeyEvent) error {
	fmt.Println("[simulator] no global hooks on this OS. Type 'd' / 'u' (+ optional key name) and Enter.")
	sc := bufio.NewScanner(os.Stdin)
	for sc.Scan() {
		f := strings.Fields(sc.Text())
		if len(f) == 0 {
			continue
		}
		key := KeyMouse4
		if len(f) > 1 {
			key = strings.Join(f[1:], " ")
		}
		switch f[0] {
		case "d":
			events <- KeyEvent{key, true}
		case "u":
			events <- KeyEvent{key, false}
		}
	}
	return nil
}
