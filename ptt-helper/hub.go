package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/url"
	"path"
	"strings"
	"sync"
	"time"

	"github.com/coder/websocket"
)

const Version = "1.0.0"

// Messages helper -> page.
type helloMsg struct {
	T       string `json:"t"`
	Version string `json:"version"`
	Key     string `json:"key"`
}
type pttMsg struct {
	T    string `json:"t"`
	Down bool   `json:"down"`
}
type bindMsg struct {
	T   string `json:"t"`
	Key string `json:"key"`
}

type client struct {
	send   chan []byte
	cancel context.CancelFunc
}

// Hub owns the PTT state and fans it out to every connected tab.
type Hub struct {
	HoldLimit     time.Duration // auto-release if no key-up arrives (default 60 s)
	RebindTimeout time.Duration // give up waiting for a key (default 15 s)
	Save          func(key string)
	Logf          func(format string, args ...any)

	origins []string // extra allowed origins (exact, or glob with *)

	mu        sync.Mutex
	key       string
	held      bool
	holdGen   int
	rebinding bool
	pressed   map[string]bool // physical key state, used to drop auto-repeat
	holdTimer *time.Timer
	rebindTmr *time.Timer
	clients   map[*client]struct{}
}

func NewHub(key string, extraOrigins []string) *Hub {
	h := &Hub{
		HoldLimit:     60 * time.Second,
		RebindTimeout: 15 * time.Second,
		Logf:          func(string, ...any) {},
		key:           key,
		pressed:       map[string]bool{},
		clients:       map[*client]struct{}{},
	}
	for _, o := range extraOrigins {
		o = strings.ToLower(strings.TrimRight(strings.TrimSpace(o), "/"))
		if o != "" {
			h.origins = append(h.origins, o)
		}
	}
	return h
}

func marshal(v any) []byte { b, _ := json.Marshal(v); return b }

// broadcast must be called with h.mu held. A client that cannot keep up is dropped.
func (h *Hub) broadcast(msg []byte) {
	for c := range h.clients {
		select {
		case c.send <- msg:
		default:
			c.cancel()
			delete(h.clients, c)
		}
	}
}

// HandleInput consumes one global key/mouse event.
func (h *Hub) HandleInput(ev KeyEvent) {
	h.mu.Lock()
	defer h.mu.Unlock()

	if ev.Down {
		if h.pressed[ev.Key] {
			return // auto-repeat while held
		}
		h.pressed[ev.Key] = true
	} else {
		delete(h.pressed, ev.Key)
	}

	if h.rebinding {
		if !ev.Down {
			return
		}
		h.rebinding = false
		if h.rebindTmr != nil {
			h.rebindTmr.Stop()
		}
		if ev.Key != KeyEscape { // Esc cancels
			h.key = ev.Key
			if h.Save != nil {
				h.Save(ev.Key)
			}
			h.Logf("PTT key is now: %s", ev.Key)
		}
		h.setHeldLocked(false)
		h.broadcast(marshal(bindMsg{"bind", h.key}))
		return
	}

	if ev.Key != h.key {
		return
	}
	h.setHeldLocked(ev.Down)
}

// setHeldLocked updates the held state and broadcasts only real changes.
func (h *Hub) setHeldLocked(down bool) {
	if h.held == down {
		return
	}
	h.held = down
	h.holdGen++
	if h.holdTimer != nil {
		h.holdTimer.Stop()
		h.holdTimer = nil
	}
	if down {
		gen := h.holdGen
		h.holdTimer = time.AfterFunc(h.HoldLimit, func() {
			h.mu.Lock()
			defer h.mu.Unlock()
			if h.held && h.holdGen == gen {
				h.Logf("No key-up for %s, releasing PTT as a safety measure", h.HoldLimit)
				h.held = false
				h.holdTimer = nil
				h.broadcast(marshal(pttMsg{"ptt", false}))
			}
		})
	}
	h.broadcast(marshal(pttMsg{"ptt", down}))
}

// StartRebind makes the next pressed key or mouse button the PTT key.
func (h *Hub) StartRebind() {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.rebinding = true
	h.setHeldLocked(false)
	if h.rebindTmr != nil {
		h.rebindTmr.Stop()
	}
	h.rebindTmr = time.AfterFunc(h.RebindTimeout, func() {
		h.mu.Lock()
		defer h.mu.Unlock()
		if h.rebinding {
			h.rebinding = false
			h.broadcast(marshal(bindMsg{"bind", h.key})) // tells the UI nothing changed
		}
	})
}

func (h *Hub) CancelRebind() {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.rebinding {
		h.rebinding = false
		if h.rebindTmr != nil {
			h.rebindTmr.Stop()
		}
		h.broadcast(marshal(bindMsg{"bind", h.key}))
	}
}

func (h *Hub) Key() string  { h.mu.Lock(); defer h.mu.Unlock(); return h.key }
func (h *Hub) Held() bool   { h.mu.Lock(); defer h.mu.Unlock(); return h.held }
func (h *Hub) Clients() int { h.mu.Lock(); defer h.mu.Unlock(); return len(h.clients) }

// OriginAllowed implements the allowlist. Browsers always send Origin on
// WebSocket handshakes; a missing header means a non-browser local client.
func (h *Hub) OriginAllowed(origin string) bool {
	if origin == "" {
		return true
	}
	o := strings.ToLower(strings.TrimRight(origin, "/"))
	u, err := url.Parse(o)
	if err != nil || u.Host == "" || u.User != nil {
		return false
	}
	host := u.Hostname()
	switch {
	case u.Scheme == "https" && strings.HasSuffix(host, ".trycloudflare.com") && len(host) > len(".trycloudflare.com"):
		return true
	case (u.Scheme == "http" || u.Scheme == "https") && (host == "localhost" || host == "127.0.0.1"):
		return true
	}
	for _, allowed := range h.origins {
		if allowed == o {
			return true
		}
		if strings.Contains(allowed, "*") {
			if ok, _ := path.Match(allowed, o); ok {
				return true
			}
		}
	}
	return false
}

// ServeHTTP upgrades WebSocket requests; anything else gets a friendly line.
func (h *Hub) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if !strings.EqualFold(r.Header.Get("Upgrade"), "websocket") {
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		_, _ = w.Write([]byte("Callout PTT helper " + Version + " is running.\n"))
		return
	}
	if !h.OriginAllowed(r.Header.Get("Origin")) {
		h.Logf("Rejected connection from origin %q", r.Header.Get("Origin"))
		http.Error(w, "origin not allowed", http.StatusForbidden)
		return
	}
	conn, err := websocket.Accept(w, r, &websocket.AcceptOptions{InsecureSkipVerify: true}) // origin checked above
	if err != nil {
		return
	}
	conn.SetReadLimit(4096)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	cl := &client{send: make(chan []byte, 32), cancel: cancel}

	// Register and queue the initial state atomically so no broadcast can
	// slip in front of it.
	h.mu.Lock()
	cl.send <- marshal(helloMsg{"hello", Version, h.key})
	cl.send <- marshal(pttMsg{"ptt", h.held})
	h.clients[cl] = struct{}{}
	n := len(h.clients)
	h.mu.Unlock()
	h.Logf("Callout tab connected (%d open)", n)

	defer func() {
		h.mu.Lock()
		delete(h.clients, cl)
		n := len(h.clients)
		h.mu.Unlock()
		_ = conn.CloseNow()
		h.Logf("Callout tab disconnected (%d open)", n)
	}()

	go func() { // writer + keepalive
		tick := time.NewTicker(20 * time.Second)
		defer tick.Stop()
		for {
			select {
			case <-ctx.Done():
				_ = conn.CloseNow()
				return
			case m := <-cl.send:
				wctx, wc := context.WithTimeout(ctx, 5*time.Second)
				err := conn.Write(wctx, websocket.MessageText, m)
				wc()
				if err != nil {
					cancel()
					_ = conn.CloseNow()
					return
				}
			case <-tick.C:
				pctx, pc := context.WithTimeout(ctx, 10*time.Second)
				err := conn.Ping(pctx)
				pc()
				if err != nil {
					cancel()
					_ = conn.CloseNow()
					return
				}
			}
		}
	}()

	for {
		_, data, err := conn.Read(ctx)
		if err != nil {
			return
		}
		var m struct {
			T string `json:"t"`
		}
		if json.Unmarshal(data, &m) != nil {
			continue
		}
		switch m.T {
		case "bind_start":
			h.StartRebind()
		case "bind_cancel":
			h.CancelRebind()
		}
	}
}
