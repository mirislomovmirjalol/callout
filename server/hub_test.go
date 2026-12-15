package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"github.com/coder/websocket"
)

// ---- test harness -------------------------------------------------------------

type testClient struct {
	t    *testing.T
	conn *websocket.Conn
	msgs chan map[string]any
	id   string
}

func newTestServer(t *testing.T) (*Hub, string) {
	t.Helper()
	hub := NewHub(&ICEProvider{}) // no STUN/TURN servers: Get never touches the network
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		conn, err := websocket.Accept(w, r, nil)
		if err != nil {
			return
		}
		hub.Serve(r.Context(), conn)
	}))
	t.Cleanup(srv.Close)
	return hub, "ws" + strings.TrimPrefix(srv.URL, "http")
}

func dial(t *testing.T, url string) *testClient {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	conn, _, err := websocket.Dial(ctx, url, nil)
	if err != nil {
		t.Fatal(err)
	}
	c := &testClient{t: t, conn: conn, msgs: make(chan map[string]any, 512)}
	go func() {
		for {
			_, data, err := conn.Read(context.Background())
			if err != nil {
				close(c.msgs)
				return
			}
			var m map[string]any
			_ = json.Unmarshal(data, &m)
			c.msgs <- m
		}
	}()
	t.Cleanup(func() { _ = conn.CloseNow() })
	return c
}

func (c *testClient) send(v map[string]any) {
	c.t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	if err := c.conn.Write(ctx, websocket.MessageText, mustJSON(v)); err != nil {
		c.t.Fatal(err)
	}
}

// next returns the next message of the given type, skipping others.
func (c *testClient) next(typ string) map[string]any {
	c.t.Helper()
	timeout := time.After(3 * time.Second)
	for {
		select {
		case m, ok := <-c.msgs:
			if !ok {
				c.t.Fatalf("socket closed while waiting for %q", typ)
			}
			if m["t"] == typ {
				return m
			}
		case <-timeout:
			c.t.Fatalf("timed out waiting for %q", typ)
		}
	}
}

// expectNone asserts no message of that type shows up shortly (after a ping round trip
// that proves earlier messages were already delivered).
func (c *testClient) expectNone(typ string) {
	c.t.Helper()
	c.send(map[string]any{"t": "ping"})
	for {
		select {
		case m, ok := <-c.msgs:
			if !ok {
				return
			}
			if m["t"] == typ {
				c.t.Fatalf("unexpected %q message: %v", typ, m)
			}
			if m["t"] == "pong" {
				return
			}
		case <-time.After(3 * time.Second):
			c.t.Fatal("no pong")
		}
	}
}

func (c *testClient) join(space, name string, extra ...map[string]any) map[string]any {
	c.t.Helper()
	m := map[string]any{"t": "join", "space": space, "name": name, "password": "", "muted": false, "deafened": false}
	for _, e := range extra {
		for k, v := range e {
			m[k] = v
		}
	}
	c.send(m)
	w := c.next("welcome")
	c.id = w["id"].(string)
	return w
}

func (c *testClient) errCode() string {
	c.t.Helper()
	return c.next("error")["code"].(string)
}

// snapshot decodes a "space" or "welcome" message into id -> (name, peer ids).
type chView struct {
	name  string
	peers []map[string]any
}

func channelsOf(m map[string]any) map[string]chView {
	out := map[string]chView{}
	for _, raw := range m["channels"].([]any) {
		ch := raw.(map[string]any)
		v := chView{name: ch["name"].(string)}
		for _, p := range ch["peers"].([]any) {
			v.peers = append(v.peers, p.(map[string]any))
		}
		out[ch["id"].(string)] = v
	}
	return out
}

// settle waits until `want` returns true for a space snapshot (the latest ones win).
func (c *testClient) settle(want func(map[string]chView) bool) map[string]chView {
	c.t.Helper()
	timeout := time.After(3 * time.Second)
	for {
		select {
		case m, ok := <-c.msgs:
			if !ok {
				c.t.Fatal("socket closed")
			}
			if m["t"] == "space" {
				if v := channelsOf(m); want(v) {
					return v
				}
			}
		case <-timeout:
			c.t.Fatal("timed out waiting for a matching snapshot")
		}
	}
}

func hasPeer(v chView, id string) bool {
	for _, p := range v.peers {
		if p["id"] == id {
			return true
		}
	}
	return false
}

// ---- tests ---------------------------------------------------------------------------

func TestJoinWelcomeAndSnapshot(t *testing.T) {
	_, url := newTestServer(t)
	a, b := dial(t, url), dial(t, url)

	w := a.join("squad", "Alice")
	if w["channel"] != "lobby" || w["space"] != "squad" || w["locked"] != false {
		t.Fatalf("bad welcome: %v", w)
	}
	chs := channelsOf(w)
	var order []string
	for _, raw := range w["channels"].([]any) {
		order = append(order, raw.(map[string]any)["id"].(string))
	}
	if strings.Join(order, ",") != "lobby,team-1,team-2,afk" {
		t.Fatalf("default channels: %v", order)
	}
	if chs["team-1"].name != "Team 1" || chs["afk"].name != "AFK" {
		t.Fatalf("names: %v", chs)
	}
	if len(chs["lobby"].peers) != 1 || chs["lobby"].peers[0]["name"] != "Alice" || chs["lobby"].peers[0]["id"] != a.id {
		t.Fatalf("lobby: %v", chs["lobby"])
	}
	// Peer objects carry the v2 fields.
	for _, k := range []string{"muted", "deafened", "ptt", "away"} {
		if _, ok := chs["lobby"].peers[0][k]; !ok {
			t.Fatalf("peer info lacks %q", k)
		}
	}
	if len(chs["team-1"].peers) != 0 {
		t.Fatal("empty channels must still list (as empty)")
	}

	// A second joiner: both get a snapshot with two people.
	b.join("squad", "Bob", map[string]any{"muted": true})
	v := a.settle(func(v map[string]chView) bool { return len(v["lobby"].peers) == 2 })
	if v["lobby"].peers[1]["name"] != "Bob" || v["lobby"].peers[1]["muted"] != true {
		t.Fatalf("snapshot after join: %v", v["lobby"])
	}
}

func TestLegacyRoomKeyAndBadRequests(t *testing.T) {
	_, url := newTestServer(t)
	a := dial(t, url)
	a.send(map[string]any{"t": "join", "room": "oldstyle", "name": "Al"})
	if w := a.next("welcome"); w["space"] != "oldstyle" {
		t.Fatalf("legacy room alias: %v", w)
	}
	b := dial(t, url)
	b.send(map[string]any{"t": "join", "space": "Bad Name!", "name": "x"})
	if code := b.errCode(); code != "bad_request" {
		t.Fatalf("got %s", code)
	}
	b.send(map[string]any{"t": "join", "space": "ok", "name": "   "})
	if code := b.errCode(); code != "bad_request" {
		t.Fatalf("got %s", code)
	}
	a.send(map[string]any{"t": "join", "space": "oldstyle", "name": "Al"})
	if code := a.errCode(); code != "already_joined" {
		t.Fatalf("got %s", code)
	}
}

func TestPassword(t *testing.T) {
	_, url := newTestServer(t)
	a, b := dial(t, url), dial(t, url)
	if w := a.join("locked", "A", map[string]any{"password": "pw"}); w["locked"] != true {
		t.Fatal("space should be locked")
	}
	b.send(map[string]any{"t": "join", "space": "locked", "name": "B", "password": "nope"})
	if code := b.errCode(); code != "bad_password" {
		t.Fatalf("got %s", code)
	}
	b.join("locked", "B", map[string]any{"password": "pw"})
}

func TestMove(t *testing.T) {
	_, url := newTestServer(t)
	a, b := dial(t, url), dial(t, url)
	a.join("s", "A")
	b.join("s", "B")

	a.send(map[string]any{"t": "move", "channel": "team-1"})
	if m := a.next("moved"); m["channel"] != "team-1" {
		t.Fatalf("moved: %v", m)
	}
	v := b.settle(func(v map[string]chView) bool { return len(v["team-1"].peers) == 1 })
	if !hasPeer(v["team-1"], a.id) || hasPeer(v["lobby"], a.id) || !hasPeer(v["lobby"], b.id) {
		t.Fatalf("snapshot after move: %+v", v)
	}
	b.expectNone("moved") // only the mover is told

	// Unknown channel and no-op moves.
	a.send(map[string]any{"t": "move", "channel": "nope"})
	if code := a.errCode(); code != "bad_request" {
		t.Fatalf("got %s", code)
	}
	a.send(map[string]any{"t": "move", "channel": "team-1"})
	a.expectNone("moved")
}

func TestChannelFullOnMoveAndJoin(t *testing.T) {
	_, url := newTestServer(t)
	var clients []*testClient
	for i := 0; i < maxPeersPerChannel; i++ {
		c := dial(t, url)
		c.join("full", fmt.Sprintf("P%d", i))
		clients = append(clients, c)
	}
	late := dial(t, url)
	late.send(map[string]any{"t": "join", "space": "full", "name": "Late"})
	if code := late.errCode(); code != "channel_full" {
		t.Fatalf("join into full lobby: got %s", code)
	}
	// A different channel is open: the late client can still join the space there.
	late.join("full", "Late", map[string]any{"channel": "team-2"})
	late.send(map[string]any{"t": "move", "channel": "lobby"})
	if code := late.errCode(); code != "channel_full" {
		t.Fatalf("move into full lobby: got %s", code)
	}
	// Someone leaves, now it fits.
	_ = clients[0].conn.Close(websocket.StatusNormalClosure, "")
	late.settle(func(v map[string]chView) bool { return len(v["lobby"].peers) == maxPeersPerChannel-1 })
	late.send(map[string]any{"t": "move", "channel": "lobby"})
	late.next("moved")
}

func TestSpaceFull(t *testing.T) {
	_, url := newTestServer(t)
	channels := []string{"lobby", "team-1", "team-2", "afk"}
	n := 0
	for _, ch := range channels {
		for i := 0; i < maxPeersPerChannel; i++ {
			c := dial(t, url)
			c.join("big", fmt.Sprintf("P%d", n), map[string]any{"channel": ch})
			n++
		}
	}
	if n != maxPeersPerSpace {
		t.Fatalf("setup: %d", n)
	}
	extra := dial(t, url)
	extra.send(map[string]any{"t": "join", "space": "big", "name": "X"})
	if code := extra.errCode(); code != "space_full" {
		t.Fatalf("got %s", code)
	}
}

func TestCreateChannel(t *testing.T) {
	hub, url := newTestServer(t)
	a, b := dial(t, url), dial(t, url)
	a.join("s", "A")
	b.join("s", "B")

	a.send(map[string]any{"t": "create_channel", "name": "Scrim Room"})
	m := a.next("moved")
	id := m["channel"].(string)
	if id != "scrim-room" {
		t.Fatalf("id: %q", id)
	}
	v := b.settle(func(v map[string]chView) bool { _, ok := v[id]; return ok })
	if v[id].name != "Scrim Room" || !hasPeer(v[id], a.id) || hasPeer(v["lobby"], a.id) {
		t.Fatalf("snapshot: %+v", v)
	}
	// Custom channels sort after the defaults.
	a.send(map[string]any{"t": "ping"})

	// Same name again goes to the existing channel instead of duplicating it.
	b.send(map[string]any{"t": "create_channel", "name": "scrim room"})
	if m := b.next("moved"); m["channel"] != id {
		t.Fatalf("dup create should move to existing: %v", m)
	}

	// A default's name resolves to the default.
	b.send(map[string]any{"t": "create_channel", "name": "team 1"})
	if m := b.next("moved"); m["channel"] != "team-1" {
		t.Fatalf("got %v", m)
	}

	// Bad names.
	a.send(map[string]any{"t": "create_channel", "name": "  "})
	if code := a.errCode(); code != "bad_request" {
		t.Fatalf("got %s", code)
	}
	// Names are capped at 24 characters.
	a.send(map[string]any{"t": "create_channel", "name": strings.Repeat("x", 40)})
	m = a.next("moved")
	v = a.settle(func(v map[string]chView) bool { _, ok := v[m["channel"].(string)]; return ok })
	if got := len(v[m["channel"].(string)].name); got != maxNameLen {
		t.Fatalf("name length %d", got)
	}

	// Up to 12 channels; the 13th is refused.
	for i := len(defaultChannels) + 2; i < maxChannels; i++ {
		a.send(map[string]any{"t": "create_channel", "name": fmt.Sprintf("Extra %d", i)})
		a.next("moved")
	}
	a.send(map[string]any{"t": "create_channel", "name": "One Too Many"})
	if code := a.errCode(); code != "too_many_channels" {
		t.Fatalf("got %s", code)
	}

	// Custom channels vanish with the space.
	_ = a.conn.Close(websocket.StatusNormalClosure, "")
	_ = b.conn.Close(websocket.StatusNormalClosure, "")
	deadline := time.Now().Add(3 * time.Second)
	for {
		hub.mu.Lock()
		left := len(hub.spaces)
		hub.mu.Unlock()
		if left == 0 {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("space not cleaned up")
		}
		time.Sleep(10 * time.Millisecond)
	}
	c := dial(t, url)
	w := c.join("s", "C")
	if len(channelsOf(w)) != len(defaultChannels) {
		t.Fatalf("fresh space should only have defaults: %v", channelsOf(w))
	}
}

func TestRelayIsolationBetweenChannels(t *testing.T) {
	_, url := newTestServer(t)
	a, b, c := dial(t, url), dial(t, url), dial(t, url)
	a.join("s", "A")
	b.join("s", "B")
	c.join("s", "C")
	c.send(map[string]any{"t": "move", "channel": "team-1"})
	c.next("moved")
	b.settle(func(v map[string]chView) bool { return hasPeer(v["team-1"], c.id) })

	data := map[string]any{"candidate": map[string]any{"candidate": "x"}, "gen": 1}

	// Same channel: delivered with the sender id.
	a.send(map[string]any{"t": "signal", "to": b.id, "data": data})
	if m := b.next("signal"); m["from"] != a.id {
		t.Fatalf("signal: %v", m)
	}
	// Across channels: dropped in both directions.
	a.send(map[string]any{"t": "signal", "to": c.id, "data": data})
	c.send(map[string]any{"t": "signal", "to": a.id, "data": data})
	c.expectNone("signal")
	a.expectNone("signal")

	// Once c joins A's channel, signals flow again.
	c.send(map[string]any{"t": "move", "channel": "lobby"})
	c.next("moved")
	a.settle(func(v map[string]chView) bool { return hasPeer(v["lobby"], c.id) })
	a.send(map[string]any{"t": "signal", "to": c.id, "data": data})
	c.next("signal")
}

func TestStateBroadcastsPttAndAway(t *testing.T) {
	_, url := newTestServer(t)
	a, b := dial(t, url), dial(t, url)
	a.join("s", "A")
	b.join("s", "B")

	a.send(map[string]any{"t": "state", "muted": true, "deafened": false, "ptt": true, "away": true})
	v := b.settle(func(v map[string]chView) bool {
		for _, p := range v["lobby"].peers {
			if p["id"] == a.id {
				return p["muted"] == true && p["ptt"] == true && p["away"] == true
			}
		}
		return false
	})
	_ = v
	// ptt/away omitted: they keep their values.
	a.send(map[string]any{"t": "state", "muted": false, "deafened": true})
	b.settle(func(v map[string]chView) bool {
		for _, p := range v["lobby"].peers {
			if p["id"] == a.id {
				return p["muted"] == false && p["deafened"] == true && p["ptt"] == true && p["away"] == true
			}
		}
		return false
	})
	// Explicit false clears it.
	a.send(map[string]any{"t": "state", "muted": false, "deafened": false, "ptt": false, "away": false})
	b.settle(func(v map[string]chView) bool {
		for _, p := range v["lobby"].peers {
			if p["id"] == a.id {
				return p["ptt"] == false && p["away"] == false
			}
		}
		return false
	})
}

func TestLeaveBroadcastsSnapshot(t *testing.T) {
	_, url := newTestServer(t)
	a, b := dial(t, url), dial(t, url)
	a.join("s", "A")
	b.join("s", "B")
	a.settle(func(v map[string]chView) bool { return len(v["lobby"].peers) == 2 })
	_ = b.conn.Close(websocket.StatusNormalClosure, "")
	v := a.settle(func(v map[string]chView) bool { return len(v["lobby"].peers) == 1 })
	if !hasPeer(v["lobby"], a.id) {
		t.Fatal("A should remain")
	}
}

func TestPendingMessagesBeforeJoinAreIgnored(t *testing.T) {
	_, url := newTestServer(t)
	a := dial(t, url)
	a.send(map[string]any{"t": "move", "channel": "team-1"})
	if code := a.errCode(); code != "bad_request" {
		t.Fatalf("got %s", code)
	}
	a.send(map[string]any{"t": "state", "muted": true})
	a.send(map[string]any{"t": "signal", "to": "zzz", "data": map[string]any{"gen": 1}})
	a.expectNone("space")
}

func TestDownloadHandler(t *testing.T) {
	h := downloadHandler(fstest.MapFS{})
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest("GET", "/download/callout-ptt.exe", nil))
	if rec.Code != 404 || !strings.Contains(rec.Body.String(), "not bundled") {
		t.Fatalf("missing file: %d %q", rec.Code, rec.Body.String())
	}
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest("GET", "/download/other.txt", nil))
	if rec.Code != 404 {
		t.Fatalf("other path: %d", rec.Code)
	}
	// Present: served as an attachment.
	h = downloadHandler(fstest.MapFS{"download/callout-ptt.exe": {Data: []byte("MZ-fake")}})
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest("GET", "/download/callout-ptt.exe", nil))
	if rec.Code != 200 || rec.Body.String() != "MZ-fake" || !strings.Contains(rec.Header().Get("Content-Disposition"), "attachment") {
		t.Fatalf("present file: %d %q %v", rec.Code, rec.Body.String(), rec.Header())
	}
}
