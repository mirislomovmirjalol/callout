package main

// Room names: a word per open room ("billz", "squad-of-tash"), to say aloud and type. The same API as the Worker's
// (cloud/src/api/names.rs), kept in memory here: a local run or a test has no database, and names vanish with the process.
//
//	POST /api/name {room, want: [name, ...]} -> {name}   the room's name, kept 24 hours more; a room with none gets the first free one of want (409 taken)
//	PUT  /api/name {room, name}              -> {name}   the room takes this name instead (409 taken, 400 bad_name)
//	GET  /api/name/{name}                    -> {room}   or 404 not_found
//
// Who owns a name: the room, while it is in use (the app asks again every few hours while somebody is in it) and for
// 24 hours after; then it is free again. Plain rooms have no host, so anybody who knows a room's id can change its
// name. A guess at a name counts like a guess at a code: lookups are limited per visitor. A squad room (sq-...) never
// gets a name.

import (
	"encoding/json"
	"net"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"sync"
	"time"
)

const (
	nameTTL      = 24 * time.Hour
	maxWantNames = 8
)

// reservedNames are names nobody can have: every first path segment the app or the servers answer to, so /<name>
// never hides a page or a file. Keep in step with RESERVED in web/src/lib/room/names-core.ts and cloud/src/api/names.rs
// (web/tests/names.test.ts compares the three lists).
var reservedNames = map[string]bool{
	"admin": true, "api": true, "app": true, "assets": true, "clips": true, "d": true, "deck": true, "deck-tab": true, "download": true, "f": true, "favicon": true, "fonts": true, "healthz": true, "help": true, "home": true, "icons": true, "index": true, "j": true, "join": true, "live": true, "login": true, "manifest": true, "moments": true, "new": true,
	"og": true, "plans": true, "privacy": true, "q": true, "r": true, "radar": true, "room": true, "s": true, "settings": true, "splash": true, "sw": true, "terms": true, "worklets": true, "ws": true,
}

var nameRe = regexp.MustCompile(`^[a-z]+(-[a-z]+)*$`)

// cleanRoomName is a name as the app sends it: lower case letters and single hyphens, 3 to 30 characters, not reserved.
func cleanRoomName(raw string) (string, bool) {
	n := strings.ToLower(strings.TrimSpace(raw))
	if len(n) < 3 || len(n) > 30 || !nameRe.MatchString(n) || reservedNames[n] {
		return "", false
	}
	return n, true
}

// nameRoomOK: a plain room (not a squad, not a solo room) with a valid id.
func nameRoomOK(room string) (string, bool) {
	r := strings.ToLower(strings.TrimSpace(room))
	if !spaceRe.MatchString(r) || strings.HasPrefix(r, "sq-") || strings.HasPrefix(r, "solo-") {
		return "", false
	}
	return r, true
}

type nameBook struct {
	mu     sync.Mutex
	now    func() time.Time
	byName map[string]nameRow
	byRoom map[string]string
	limits map[string]*bucket
}

type nameRow struct {
	room    string
	expires time.Time
}

func newNameBook() *nameBook {
	return &nameBook{now: time.Now, byName: map[string]nameRow{}, byRoom: map[string]string{}, limits: map[string]*bucket{}}
}

// sweep drops expired names. Callers hold mu.
func (b *nameBook) sweep() {
	now := b.now()
	for n, row := range b.byName {
		if row.expires.Before(now) {
			delete(b.byName, n)
			delete(b.byRoom, row.room)
		}
	}
}

// set gives the room the name (a name it had before is released). False when another room has the name. Callers hold mu.
func (b *nameBook) set(room, name string) bool {
	if row, held := b.byName[name]; held && row.room != room {
		return false
	}
	if old, had := b.byRoom[room]; had && old != name {
		delete(b.byName, old)
	}
	b.byName[name] = nameRow{room: room, expires: b.now().Add(nameTTL)}
	b.byRoom[room] = name
	return true
}

// ensure is POST: the room's name, kept; or the first free of want. ok false: nothing free.
func (b *nameBook) ensure(room string, want []string) (name string, status int) {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.sweep()
	if n, had := b.byRoom[room]; had {
		b.set(room, n)
		return n, http.StatusOK
	}
	valid := 0
	for _, w := range want[:min(len(want), maxWantNames)] {
		n, ok := cleanRoomName(w)
		if !ok {
			continue
		}
		valid++
		if b.set(room, n) {
			return n, http.StatusOK
		}
	}
	if valid == 0 {
		return "", http.StatusBadRequest
	}
	return "", http.StatusConflict
}

func (b *nameBook) lookup(name string) (string, bool) {
	b.mu.Lock()
	defer b.mu.Unlock()
	row, ok := b.byName[name]
	if !ok || row.expires.Before(b.now()) {
		return "", false
	}
	return row.room, true
}

// allow takes one from the visitor's bucket: burst calls, one more every `every`. The key is the address.
func (b *nameBook) allow(kind string, r *http.Request, burst float64, every time.Duration) bool {
	host := r.Header.Get("CF-Connecting-IP")
	if host == "" {
		host, _, _ = net.SplitHostPort(r.RemoteAddr)
	}
	key := kind + ":" + host
	b.mu.Lock()
	defer b.mu.Unlock()
	if len(b.limits) > 4096 {
		clear(b.limits)
	}
	bk := b.limits[key]
	if bk == nil {
		bk = &bucket{last: b.now()}
		b.limits[key] = bk
	}
	return bk.take(b.now(), burst, every)
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func apiError(w http.ResponseWriter, status int, code string) {
	writeJSON(w, status, map[string]string{"error": code})
}

// sameOrigin is the Worker's CSRF check: a request that names an Origin must come from this page (or from localhost, for the Vite dev server).
func sameOrigin(r *http.Request) bool {
	o := r.Header.Get("Origin")
	if o == "" {
		return true
	}
	u, err := url.Parse(o)
	if err != nil {
		return false
	}
	if h := u.Hostname(); h == "localhost" || h == "127.0.0.1" || h == "[::1]" || h == "::1" {
		return true
	}
	return u.Host == r.Host
}

// register adds the three routes. Only these: any other /api path keeps falling through to the web app, which is how
// the page learns this server has no accounts.
func (b *nameBook) register(mux *http.ServeMux) {
	mux.HandleFunc("POST /api/name", b.handlePost)
	mux.HandleFunc("PUT /api/name", b.handlePut)
	mux.HandleFunc("GET /api/name/{name}", b.handleGet)
}

type nameBody struct {
	Room string   `json:"room"`
	Want []string `json:"want"`
	Name string   `json:"name"`
}

func readNameBody(w http.ResponseWriter, r *http.Request) (nameBody, bool) {
	var body nameBody
	r.Body = http.MaxBytesReader(w, r.Body, 16*1024)
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		apiError(w, http.StatusBadRequest, "bad_json")
		return body, false
	}
	return body, true
}

func (b *nameBook) handlePost(w http.ResponseWriter, r *http.Request) {
	if !sameOrigin(r) {
		apiError(w, http.StatusForbidden, "bad_origin")
		return
	}
	if !b.allow("name_new", r, 20, 3*time.Second) {
		apiError(w, http.StatusTooManyRequests, "slow_down")
		return
	}
	body, ok := readNameBody(w, r)
	if !ok {
		return
	}
	room, ok := nameRoomOK(body.Room)
	if !ok {
		apiError(w, http.StatusBadRequest, "bad_request")
		return
	}
	name, status := b.ensure(room, body.Want)
	switch status {
	case http.StatusOK:
		writeJSON(w, http.StatusOK, map[string]string{"name": name})
	case http.StatusConflict:
		apiError(w, status, "taken")
	default:
		apiError(w, http.StatusBadRequest, "bad_name")
	}
}

func (b *nameBook) handlePut(w http.ResponseWriter, r *http.Request) {
	if !sameOrigin(r) {
		apiError(w, http.StatusForbidden, "bad_origin")
		return
	}
	if !b.allow("name_new", r, 20, 3*time.Second) {
		apiError(w, http.StatusTooManyRequests, "slow_down")
		return
	}
	body, ok := readNameBody(w, r)
	if !ok {
		return
	}
	room, ok := nameRoomOK(body.Room)
	if !ok {
		apiError(w, http.StatusBadRequest, "bad_request")
		return
	}
	name, ok := cleanRoomName(body.Name)
	if !ok {
		apiError(w, http.StatusBadRequest, "bad_name")
		return
	}
	b.mu.Lock()
	b.sweep()
	done := b.set(room, name)
	b.mu.Unlock()
	if !done {
		apiError(w, http.StatusConflict, "taken")
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"name": name})
}

func (b *nameBook) handleGet(w http.ResponseWriter, r *http.Request) {
	// The same limit as the Worker's code lookup: a guesser gets about 30 tries a minute.
	if !b.allow("code_get", r, 20, 2*time.Second) {
		apiError(w, http.StatusTooManyRequests, "slow_down")
		return
	}
	name, ok := cleanRoomName(r.PathValue("name"))
	if !ok {
		apiError(w, http.StatusNotFound, "not_found")
		return
	}
	room, found := b.lookup(name)
	if !found {
		apiError(w, http.StatusNotFound, "not_found")
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"room": room})
}
