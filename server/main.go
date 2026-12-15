// Callout — tiny low-latency voice rooms.
//
// This binary only does signaling (who is in which room, and relaying
// WebRTC offers/answers/ICE). Voice flows directly between browsers, so the
// machine running it can be a regular laptop on home internet.
package main

import (
	"bufio"
	"context"
	"embed"
	"flag"
	"fmt"
	"io"
	"io/fs"
	"log"
	"mime"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"path"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/coder/websocket"
)

//go:embed all:dist
var distFS embed.FS

func init() {
	_ = mime.AddExtensionType(".webmanifest", "application/manifest+json")
	_ = mime.AddExtensionType(".wasm", "application/wasm")
}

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
	mux.HandleFunc("/ws", func(w http.ResponseWriter, r *http.Request) {
		conn, err := websocket.Accept(w, r, &websocket.AcceptOptions{
			// The page and socket share an origin through the tunnel; allow the
			// Vite dev server too.
			OriginPatterns: []string{"localhost:*", "127.0.0.1:*", "*.trycloudflare.com", os.Getenv("PUBLIC_HOST")},
		})
		if err != nil {
			return
		}
		hub.Serve(r.Context(), conn)
	})
	mux.HandleFunc("/healthz", func(w http.ResponseWriter, _ *http.Request) { _, _ = io.WriteString(w, "ok") })
	web := distFileSystem(*distDir)
	mux.Handle("/download/", downloadHandler(web))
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

// distFileSystem returns the web app files: from dir when given, else the embedded build.
func distFileSystem(dir string) fs.FS {
	if dir != "" {
		return os.DirFS(dir)
	}
	sub, err := fs.Sub(distFS, "dist")
	if err != nil {
		log.Fatal(err)
	}
	return sub
}

// downloadHandler serves /download/callout-ptt.exe from the web build when it
// is there, and a friendly 404 otherwise (it never falls back to index.html).
func downloadHandler(sub fs.FS) http.Handler {
	const file = "download/callout-ptt.exe"
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/"+file {
			http.NotFound(w, r)
			return
		}
		f, err := sub.Open(file)
		if err != nil {
			w.Header().Set("Content-Type", "text/plain; charset=utf-8")
			w.WriteHeader(http.StatusNotFound)
			_, _ = io.WriteString(w, "The push-to-talk helper is not bundled with this server build yet.\n")
			return
		}
		defer f.Close()
		info, err := f.Stat()
		rs, ok := f.(io.ReadSeeker)
		if err != nil || !ok {
			http.Error(w, "cannot serve file", http.StatusInternalServerError)
			return
		}
		w.Header().Set("Content-Type", "application/octet-stream")
		w.Header().Set("Content-Disposition", `attachment; filename="callout-ptt.exe"`)
		w.Header().Set("Cache-Control", "no-cache")
		http.ServeContent(w, r, "callout-ptt.exe", info.ModTime(), rs)
	})
}

// spaHandler serves the React build, falling back to index.html.
func spaHandler(sub fs.FS) http.Handler {
	files := http.FileServer(http.FS(sub))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		p := strings.TrimPrefix(path.Clean(r.URL.Path), "/")
		if p == "" {
			p = "index.html"
		}
		if _, err := fs.Stat(sub, p); err != nil {
			r = r.Clone(r.Context())
			r.URL.Path = "/"
			p = "index.html"
		}
		if strings.HasPrefix(p, "assets/") {
			w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
		} else {
			w.Header().Set("Cache-Control", "no-cache")
		}
		files.ServeHTTP(w, r)
	})
}

var tunnelURLRe = regexp.MustCompile(`https://[a-z0-9-]+\.trycloudflare\.com`)

// runTunnel starts cloudflared. With TUNNEL_TOKEN set it runs your named
// tunnel (stable domain, PUBLIC_URL is printed); otherwise a free quick
// tunnel with a random https://*.trycloudflare.com address.
func runTunnel(ctx context.Context, addr string) {
	if _, err := exec.LookPath("cloudflared"); err != nil {
		fmt.Println("  cloudflared not found — install it with: brew install cloudflared")
		return
	}
	var cmd *exec.Cmd
	if tok := os.Getenv("TUNNEL_TOKEN"); tok != "" {
		cmd = exec.CommandContext(ctx, "cloudflared", "tunnel", "--no-autoupdate", "run", "--token", tok)
		if u := os.Getenv("PUBLIC_URL"); u != "" {
			printInvite(strings.TrimRight(u, "/"))
		}
	} else {
		cmd = exec.CommandContext(ctx, "cloudflared", "tunnel", "--no-autoupdate", "--url", "http://"+addr)
	}
	stderr, err := cmd.StderrPipe()
	if err != nil {
		log.Print(err)
		return
	}
	if err := cmd.Start(); err != nil {
		log.Printf("cloudflared: %v", err)
		return
	}
	sc := bufio.NewScanner(stderr)
	printed := false
	for sc.Scan() {
		line := sc.Text()
		if !printed {
			if u := tunnelURLRe.FindString(line); u != "" {
				printed = true
				printInvite(u)
			}
		}
		if os.Getenv("TUNNEL_DEBUG") != "" {
			fmt.Println("  [tunnel]", line)
		}
	}
	_ = cmd.Wait()
	if ctx.Err() == nil {
		fmt.Println("  Tunnel exited. Restart Callout to get a new link.")
	}
}

func printInvite(base string) {
	fmt.Printf("\n  ┌──────────────────────────────────────────────────────────────\n")
	fmt.Printf("  │  Share this link with your team:\n")
	fmt.Printf("  │  %s/r/squad\n", base)
	fmt.Printf("  │  (any space name works: %s/r/<name>)\n", base)
	fmt.Printf("  └──────────────────────────────────────────────────────────────\n\n")
}

// keepAwake stops macOS from idle-sleeping while the server runs.
func keepAwake() {
	if runtime.GOOS != "darwin" {
		return
	}
	if _, err := exec.LookPath("caffeinate"); err == nil {
		_ = exec.Command("caffeinate", "-i", "-w", strconv.Itoa(os.Getpid())).Start()
	}
}
