package main

import (
	"os"
	"os/exec"
	"runtime"
	"strconv"
)

// keepAwake stops macOS from idle-sleeping while the server runs.
func keepAwake() {
	if runtime.GOOS != "darwin" {
		return
	}
	if _, err := exec.LookPath("caffeinate"); err == nil {
		_ = exec.Command("caffeinate", "-i", "-w", strconv.Itoa(os.Getpid())).Start()
	}
}
