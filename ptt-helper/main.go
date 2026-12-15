package main

import (
	"bufio"
	"flag"
	"fmt"
	"net"
	"net/http"
	"os"
	"os/signal"
	"runtime"
	"strconv"
	"strings"
	"time"
)

func main() {
	port := flag.Int("port", 47115, "WebSocket port on 127.0.0.1")
	configPath := flag.String("config", "", "config file (default: %APPDATA%\\Callout\\ptt.json)")
	verbose := flag.Bool("verbose", false, "log every PTT press and release")
	var origins multiFlag
	flag.Var(&origins, "origin", "extra allowed page origin, e.g. https://callout.example.com (repeatable, comma-separated ok)")
	flag.Parse()

	extra := []string(origins)
	if env := os.Getenv("CALLOUT_ORIGIN"); env != "" {
		extra = append(extra, strings.Split(env, ",")...)
	}
	if *configPath == "" {
		*configPath = DefaultConfigPath()
	}

	cfg := LoadConfig(*configPath)
	hub := NewHub(cfg.Key, extra)
	hub.Logf = func(f string, a ...any) { fmt.Printf("[%s] %s\n", time.Now().Format("15:04:05"), fmt.Sprintf(f, a...)) }
	hub.Save = func(key string) {
		if err := SaveConfig(*configPath, Config{Key: key}); err != nil {
			hub.Logf("Could not save settings: %v", err)
		}
	}

	platformInit()

	addr := net.JoinHostPort("127.0.0.1", strconv.Itoa(*port))
	ln, err := net.Listen("tcp", addr)
	if err != nil {
		fmt.Printf("\nCallout PTT cannot start: port %d is already in use.\n", *port)
		fmt.Println("Most likely Callout PTT is already running. Check your taskbar or close the other window, then try again.")
		fmt.Printf("(details: %v)\n", err)
		pauseBeforeExit()
		os.Exit(1)
	}

	events := make(chan KeyEvent, 256)
	go func() {
		for ev := range events {
			if *verbose {
				state := "up"
				if ev.Down {
					state = "down"
				}
				hub.Logf("%s %s", ev.Key, state)
			}
			hub.HandleInput(ev)
		}
	}()

	hookErr := make(chan error, 1)
	go func() {
		if err := RunHook(events); err != nil {
			hookErr <- err
		}
	}()

	srv := &http.Server{Handler: hub, ReadHeaderTimeout: 10 * time.Second}
	srvErr := make(chan error, 1)
	go func() { srvErr <- srv.Serve(ln) }()

	fmt.Printf("Callout PTT %s ready.\n", Version)
	fmt.Printf("  Push-to-talk key: %s\n", hub.Key())
	fmt.Println("  Keep this window open while you play (you can minimize it).")
	fmt.Printf("  Listening on ws://%s. Open Callout and choose Push-to-talk.\n", addr)
	fmt.Println("  To change the key: Callout > Settings > Push-to-talk > Rebind.")
	fmt.Println()

	sig := make(chan os.Signal, 1)
	signal.Notify(sig, os.Interrupt)
	select {
	case <-sig:
	case err := <-hookErr:
		fmt.Printf("\nCould not watch the keyboard and mouse: %v\n", err)
		pauseBeforeExit()
		os.Exit(1)
	case err := <-srvErr:
		fmt.Printf("\nServer stopped: %v\n", err)
		pauseBeforeExit()
		os.Exit(1)
	}
}

// pauseBeforeExit keeps a double-clicked console window readable on Windows.
func pauseBeforeExit() {
	if runtime.GOOS != "windows" {
		return
	}
	fmt.Print("\nPress Enter to close this window.")
	_, _ = bufio.NewReader(os.Stdin).ReadString('\n')
}

type multiFlag []string

func (m *multiFlag) String() string { return strings.Join(*m, ",") }
func (m *multiFlag) Set(v string) error {
	for _, p := range strings.Split(v, ",") {
		if p = strings.TrimSpace(p); p != "" {
			*m = append(*m, p)
		}
	}
	return nil
}
