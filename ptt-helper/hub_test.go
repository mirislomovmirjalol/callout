package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/coder/websocket"
)

type tc struct {
	t    *testing.T
	conn *websocket.Conn
}

func dial(t *testing.T, srv *httptest.Server, origin string) *tc {
	t.Helper()
	hdr := http.Header{}
	if origin != "" {
		hdr.Set("Origin", origin)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	c, _, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(srv.URL, "http"), &websocket.DialOptions{HTTPHeader: hdr})
	if err != nil {
		t.Fatalf("dial: %v", err)
	}
	t.Cleanup(func() { c.CloseNow() })
	return &tc{t, c}
}

func (c *tc) next() map[string]any {
	c.t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	_, b, err := c.conn.Read(ctx)
	if err != nil {
		c.t.Fatalf("read: %v", err)
	}
	var m map[string]any
	if err := json.Unmarshal(b, &m); err != nil {
		c.t.Fatal(err)
	}
	return m
}

func (c *tc) expectNone() {
	c.t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 150*time.Millisecond)
	defer cancel()
	if _, b, err := c.conn.Read(ctx); err == nil {
		c.t.Fatalf("unexpected message %s", b)
	}
}

func (c *tc) send(s string) {
	c.t.Helper()
	if err := c.conn.Write(context.Background(), websocket.MessageText, []byte(s)); err != nil {
		c.t.Fatal(err)
	}
}

func (c *tc) expectPtt(down bool) {
	c.t.Helper()
	m := c.next()
	if m["t"] != "ptt" || m["down"] != down {
		c.t.Fatalf("want ptt down=%v, got %v", down, m)
	}
}

func setup(t *testing.T) (*Hub, *httptest.Server) {
	h := NewHub(KeyMouse4, []string{"https://callout.example.com", "https://*.club.example"})
	srv := httptest.NewServer(h)
	t.Cleanup(srv.Close)
	return h, srv
}

func TestOrigins(t *testing.T) {
	h := NewHub(KeyMouse4, []string{"https://callout.example.com/", "https://*.club.example"})
	ok := []string{"", "https://abc-def.trycloudflare.com", "http://localhost:5173", "http://127.0.0.1:8101",
		"https://callout.example.com", "https://x.club.example"}
	bad := []string{"https://trycloudflare.com", "http://abc.trycloudflare.com", "https://evil.com",
		"https://abc.trycloudflare.com.evil.com", "https://callout.example.com.evil.com", "null",
		"http://localhost.evil.com", "https://user@localhost", "http://callout.example.com"}
	for _, o := range ok {
		if !h.OriginAllowed(o) {
			t.Errorf("should allow %q", o)
		}
	}
	for _, o := range bad {
		if h.OriginAllowed(o) {
			t.Errorf("should reject %q", o)
		}
	}
}

func TestRejectedOriginGets403(t *testing.T) {
	_, srv := setup(t)
	_, resp, err := websocket.Dial(context.Background(), "ws"+strings.TrimPrefix(srv.URL, "http"),
		&websocket.DialOptions{HTTPHeader: http.Header{"Origin": {"https://evil.com"}}})
	if err == nil || resp == nil || resp.StatusCode != 403 {
		t.Fatalf("want 403, got err=%v resp=%v", err, resp)
	}
}

func TestHelloAndBroadcast(t *testing.T) {
	h, srv := setup(t)
	a := dial(t, srv, "http://localhost:5173")
	b := dial(t, srv, "https://x.trycloudflare.com")
	for _, c := range []*tc{a, b} {
		m := c.next()
		if m["t"] != "hello" || m["key"] != KeyMouse4 || m["version"] != Version {
			t.Fatalf("bad hello %v", m)
		}
		c.expectPtt(false)
	}
	h.HandleInput(KeyEvent{"F9", true}) // other key: ignored
	h.HandleInput(KeyEvent{KeyMouse4, true})
	h.HandleInput(KeyEvent{KeyMouse4, true}) // auto-repeat
	h.HandleInput(KeyEvent{KeyMouse4, true})
	h.HandleInput(KeyEvent{KeyMouse4, false})
	for _, c := range []*tc{a, b} {
		c.expectPtt(true)
		c.expectPtt(false)
		c.expectNone()
	}
}

func TestHeldOnConnect(t *testing.T) {
	h, srv := setup(t)
	h.HandleInput(KeyEvent{KeyMouse4, true})
	c := dial(t, srv, "")
	if m := c.next(); m["t"] != "hello" {
		t.Fatal(m)
	}
	c.expectPtt(true)
}

func TestAutoRelease(t *testing.T) {
	h, srv := setup(t)
	h.HoldLimit = 80 * time.Millisecond
	c := dial(t, srv, "")
	c.next()
	c.expectPtt(false)
	h.HandleInput(KeyEvent{KeyMouse4, true})
	c.expectPtt(true)
	c.expectPtt(false)
	if h.Held() {
		t.Fatal("still held")
	}
	// key-up afterwards must not produce a duplicate release
	h.HandleInput(KeyEvent{KeyMouse4, false})
	// and pressing again works
	h.HandleInput(KeyEvent{KeyMouse4, true})
	c.expectPtt(true)
}

func TestRebindPersistsAndSwitches(t *testing.T) {
	h, srv := setup(t)
	var mu sync.Mutex
	var saved string
	h.Save = func(k string) { mu.Lock(); saved = k; mu.Unlock() }
	a := dial(t, srv, "")
	b := dial(t, srv, "")
	for _, c := range []*tc{a, b} {
		c.next()
		c.expectPtt(false)
	}
	a.send(`{"t":"bind_start"}`)
	time.Sleep(50 * time.Millisecond)
	h.HandleInput(KeyEvent{"F9", true})
	h.HandleInput(KeyEvent{"F9", true}) // repeat must not become PTT
	h.HandleInput(KeyEvent{"F9", false})
	for _, c := range []*tc{a, b} {
		if m := c.next(); m["t"] != "bind" || m["key"] != "F9" {
			t.Fatalf("bad bind %v", m)
		}
	}
	mu.Lock()
	if saved != "F9" {
		t.Fatalf("saved %q", saved)
	}
	mu.Unlock()
	h.HandleInput(KeyEvent{KeyMouse4, true}) // old key is dead
	h.HandleInput(KeyEvent{KeyMouse4, false})
	h.HandleInput(KeyEvent{"F9", true})
	a.expectPtt(true)
}

func TestRebindEscCancelsAndTimesOut(t *testing.T) {
	h, srv := setup(t)
	h.Save = func(string) { t.Error("must not save") }
	h.RebindTimeout = 100 * time.Millisecond
	c := dial(t, srv, "")
	c.next()
	c.expectPtt(false)
	c.send(`{"t":"bind_start"}`)
	time.Sleep(30 * time.Millisecond)
	h.HandleInput(KeyEvent{KeyEscape, true})
	if m := c.next(); m["t"] != "bind" || m["key"] != KeyMouse4 {
		t.Fatal(m)
	}
	h.HandleInput(KeyEvent{KeyEscape, false})
	c.send(`{"t":"bind_start"}`)
	if m := c.next(); m["t"] != "bind" || m["key"] != KeyMouse4 { // timeout
		t.Fatal(m)
	}
}

func TestClientGoneIsForgotten(t *testing.T) {
	h, srv := setup(t)
	c := dial(t, srv, "")
	c.next()
	c.expectPtt(false)
	c.conn.Close(websocket.StatusNormalClosure, "")
	deadline := time.Now().Add(2 * time.Second)
	for h.Clients() != 0 && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}
	if h.Clients() != 0 {
		t.Fatal("client not removed")
	}
}

func TestPlainGet(t *testing.T) {
	_, srv := setup(t)
	resp, err := http.Get(srv.URL)
	if err != nil || resp.StatusCode != 200 {
		t.Fatal(err, resp)
	}
}

func TestVKNames(t *testing.T) {
	cases := map[string]string{
		VKName('A', false): "A", VKName('5', false): "5", VKName(0x70, false): "F1", VKName(0x87, false): "F24",
		VKName(0x60, false): "Numpad 0", VKName(0x0D, true): "Numpad Enter", VKName(0x0D, false): "Enter",
		VKName(0xA2, false): "Left Ctrl", VKName(0xC0, false): "`", VKName(0xFF, false): "Key 0xFF",
	}
	for got, want := range cases {
		if got != want {
			t.Errorf("got %q want %q", got, want)
		}
	}
}

func TestConfig(t *testing.T) {
	p := filepath.Join(t.TempDir(), "Callout", "ptt.json")
	if LoadConfig(p).Key != DefaultKey {
		t.Fatal("default")
	}
	if err := SaveConfig(p, Config{Key: "F9"}); err != nil {
		t.Fatal(err)
	}
	if LoadConfig(p).Key != "F9" {
		t.Fatal("roundtrip")
	}
}
