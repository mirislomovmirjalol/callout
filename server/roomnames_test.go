package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestCleanRoomName(t *testing.T) {
	for _, good := range []string{"billz", "squad-of-tash", " Billz ", "AWP-fox"} {
		if _, ok := cleanRoomName(good); !ok {
			t.Errorf("%q should be a name", good)
		}
	}
	for _, bad := range []string{"", "ab", "bi11z", "482913", "billz-7kxm", "-billz", "billz-", "bil--lz", "bi llz", "билз", strings.Repeat("a", 31), "download", "deck-tab", "api"} {
		if n, ok := cleanRoomName(bad); ok {
			t.Errorf("%q should not be a name, got %q", bad, n)
		}
	}
	for r := range reservedNames {
		if _, ok := cleanRoomName(r); ok {
			t.Errorf("reserved %q was accepted", r)
		}
	}
}

func TestNamesOwnedByTheRoomForADay(t *testing.T) {
	b := newNameBook()
	clock := time.Date(2026, 12, 20, 12, 0, 0, 0, time.UTC)
	b.now = func() time.Time { return clock }

	name, status := b.ensure("billz-7kxm", []string{"billz", "billz-flash"})
	if name != "billz" || status != http.StatusOK {
		t.Fatalf("first name: %q %d", name, status)
	}
	// Another room asks for the same words: it gets the next free one.
	other, _ := b.ensure("billz-2abc", []string{"billz", "billz-flash"})
	if other != "billz-flash" {
		t.Fatalf("second room got %q", other)
	}
	// Asking again keeps the room's own name, whatever is offered.
	again, _ := b.ensure("billz-7kxm", []string{"mirage-fox"})
	if again != "billz" {
		t.Fatalf("a room keeps its name, got %q", again)
	}
	if room, ok := b.lookup("billz"); !ok || room != "billz-7kxm" {
		t.Fatalf("lookup: %q %v", room, ok)
	}
	// Nothing free: taken. Nothing valid: bad.
	_, status = b.ensure("third-2abc", []string{"billz", "billz-flash"})
	_, bad := b.ensure("third-2abc", []string{"x", "482913"})
	if status != http.StatusConflict || bad != http.StatusBadRequest {
		t.Fatalf("taken %d, bad %d", status, bad)
	}
	// 23 hours later it is still the room's; renewed, it lasts another day. 25 hours after the last use it is free.
	clock = clock.Add(23 * time.Hour)
	if _, ok := b.lookup("billz"); !ok {
		t.Fatal("still the room's after 23 hours")
	}
	b.ensure("billz-7kxm", nil)
	clock = clock.Add(23 * time.Hour)
	if _, ok := b.lookup("billz"); !ok {
		t.Fatal("renewed, so still there")
	}
	clock = clock.Add(2 * time.Hour)
	if _, ok := b.lookup("billz"); ok {
		t.Fatal("free again after 24 hours without use")
	}
	taken, _ := b.ensure("third-2abc", []string{"billz"})
	if taken != "billz" {
		t.Fatalf("a free name can be taken: %q", taken)
	}
}

func TestNameAPI(t *testing.T) {
	mux := http.NewServeMux()
	newNameBook().register(mux)
	call := func(method, path, body string) (int, string) {
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, req)
		return rec.Code, strings.TrimSpace(rec.Body.String())
	}
	if code, body := call("POST", "/api/name", `{"room":"squad-of-tash-7kxm","want":["squad-of-tash"]}`); code != 200 || body != `{"name":"squad-of-tash"}` {
		t.Fatalf("post: %d %s", code, body)
	}
	if code, body := call("GET", "/api/name/squad-of-tash", ""); code != 200 || body != `{"room":"squad-of-tash-7kxm"}` {
		t.Fatalf("get: %d %s", code, body)
	}
	if code, body := call("GET", "/api/name/nobody", ""); code != 404 || body != `{"error":"not_found"}` {
		t.Fatalf("get none: %d %s", code, body)
	}
	if code, _ := call("POST", "/api/name", `{"room":"sq-abc","want":["billz"]}`); code != 400 {
		t.Fatalf("squad rooms get no name: %d", code)
	}
	if code, body := call("PUT", "/api/name", `{"room":"billz-2abc","name":"squad-of-tash"}`); code != 409 || body != `{"error":"taken"}` {
		t.Fatalf("put taken: %d %s", code, body)
	}
	if code, body := call("PUT", "/api/name", `{"room":"squad-of-tash-7kxm","name":"mirage-fox"}`); code != 200 || body != `{"name":"mirage-fox"}` {
		t.Fatalf("put own: %d %s", code, body)
	}
	if code, _ := call("GET", "/api/name/squad-of-tash", ""); code != 404 {
		t.Fatalf("the old name is free after a change: %d", code)
	}
	if code, body := call("PUT", "/api/name", `{"room":"billz-2abc","name":"download"}`); code != 400 || body != `{"error":"bad_name"}` {
		t.Fatalf("put reserved: %d %s", code, body)
	}
	// Another page's request is refused.
	req := httptest.NewRequest("POST", "/api/name", strings.NewReader(`{"room":"x-2abc","want":["xray"]}`))
	req.Header.Set("Origin", "https://evil.example")
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	if rec.Code != 403 {
		t.Fatalf("foreign origin: %d", rec.Code)
	}
}

func TestNameLookupsAreLimited(t *testing.T) {
	b := newNameBook()
	mux := http.NewServeMux()
	b.register(mux)
	got429 := false
	for i := 0; i < 40; i++ {
		req := httptest.NewRequest("GET", "/api/name/guess", nil)
		req.RemoteAddr = "10.0.0.1:5555"
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, req)
		if rec.Code == 429 {
			got429 = true
		}
	}
	if !got429 {
		t.Fatal("a guesser must be slowed down")
	}
}
