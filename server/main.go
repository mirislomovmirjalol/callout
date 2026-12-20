// Callout — tiny low-latency voice rooms.
//
// This binary only does signaling (who is in which room, and relaying
// WebRTC offers/answers/ICE). Voice flows directly between browsers, so the
// machine running it can be a regular laptop on home internet.
package main

import (
	"context"
	"flag"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"
)

func main() {
	addr := flag.String("addr", "127.0.0.1:8080", "listen address (keep it on 127.0.0.1 when using the tunnel)")
	tunnel := flag.Bool("tunnel", true, "expose the server over HTTPS with a Cloudflare tunnel")
	distDir := flag.String("dist", "", "serve the web app from this directory instead of the embedded build (for development)")
	flag.Parse()

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	ice := NewICEProviderFromEnv()
	hub := NewHub(ice)

	mux := http.NewServeMux()
	// The page and socket share an origin through the tunnel; allow the Vite dev server too.
	mux.Handle("/ws", hub.Handler([]string{"localhost:*", "127.0.0.1:*", "*.trycloudflare.com", os.Getenv("PUBLIC_HOST")}))
	mux.HandleFunc("/healthz", func(w http.ResponseWriter, _ *http.Request) { _, _ = io.WriteString(w, "ok") })
	web := distFileSystem(*distDir)
	mux.Handle("/download/callout-ptt.exe", downloadHandler(web)) // /download itself is a page of the web app
	newNameBook().register(mux)                                   // /api/name: word names for rooms (the numeric room code API is the Worker's only)
	mux.Handle("/", spaHandler(web))

	srv := &http.Server{Addr: *addr, Handler: mux, ReadHeaderTimeout: 10 * time.Second}
	go func() {
		if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			log.Fatal(err)
		}
	}()

	keepAwake()
	fmt.Printf("\n  Callout running on http://%s\n  ICE: %s\n", *addr, ice.Describe())

	if *tunnel {
		go runTunnel(ctx, *addr)
	} else {
		fmt.Printf("  Tunnel disabled — open http://%s/r/your-space\n\n", *addr)
	}

	<-ctx.Done()
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	_ = srv.Shutdown(shutdownCtx)
}
