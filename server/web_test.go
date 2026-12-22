package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"
)

// What the service worker relies on (web/public/sw.js): pages and sw.js are never cached without asking, the deck
// tab gets the deck page as on the Worker, and a hashed file of another build is a 404, never a page.
func TestSpaHandlerForTheServiceWorker(t *testing.T) {
	site := fstest.MapFS{
		"index.html":        {Data: []byte("<html>app</html>")},
		"deck.html":         {Data: []byte("<html>deck</html>")},
		"sw.js":             {Data: []byte("// sw")},
		"assets/start-A.js": {Data: []byte("console.log(1)")},
	}
	h := spaHandler(site)
	cases := []struct {
		path, body, cache string
		code              int
	}{
		{"/", "app", "no-cache", 200},
		{"/room/abc", "app", "no-cache", 200},
		{"/deck-tab", "deck", "no-cache", 200},
		{"/d/space/token", "deck", "no-cache", 200},
		{"/sw.js", "// sw", "no-cache", 200},
		{"/assets/start-A.js", "console.log(1)", "immutable", 200},
		{"/assets/start-OLD.js", "", "", 404},
	}
	for _, c := range cases {
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, c.path, nil))
		if rec.Code != c.code {
			t.Errorf("%s: code %d, want %d", c.path, rec.Code, c.code)
			continue
		}
		if c.code != 200 {
			continue
		}
		if !strings.Contains(rec.Body.String(), c.body) {
			t.Errorf("%s: body %q, want %q in it", c.path, rec.Body.String(), c.body)
		}
		if !strings.Contains(rec.Header().Get("Cache-Control"), c.cache) {
			t.Errorf("%s: Cache-Control %q, want %q", c.path, rec.Header().Get("Cache-Control"), c.cache)
		}
	}
}
