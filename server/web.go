// Serving the built web app and the push-to-talk helper download.

package main

import (
	"embed"
	"io"
	"io/fs"
	"log"
	"mime"
	"net/http"
	"os"
	"path"
	"strings"
)

//go:embed all:dist
var distFS embed.FS

func init() {
	_ = mime.AddExtensionType(".webmanifest", "application/manifest+json")
	_ = mime.AddExtensionType(".wasm", "application/wasm")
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
		if strings.HasPrefix(p, "d/") || p == "deck-tab" {
			// Phone deck pages (/d/<space>/<token>) and the deck tab have their own entry (as on the Worker).
			if _, err := fs.Stat(sub, "deck.html"); err == nil {
				r = r.Clone(r.Context())
				r.URL.Path = "/deck.html"
				p = "deck.html"
			}
		}
		if _, err := fs.Stat(sub, p); err != nil {
			if strings.HasPrefix(p, "assets/") {
				// A hashed file of another build: a page instead would be run as a script (and cached by the service worker).
				http.NotFound(w, r)
				return
			}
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
