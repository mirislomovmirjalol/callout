package main

import (
	"strings"
	"testing"
	"time"
)

func joinAs(t *testing.T, url, space, name, channel string) *testClient {
	t.Helper()
	c := dial(t, url)
	c.send(map[string]any{"t": "join", "space": space, "name": name, "channel": channel})
	c.id = c.next("welcome")["id"].(string)
	return c
}

func TestChatReachesEveryChannelAndIsReplayed(t *testing.T) {
	_, url := newTestServer(t)
	a := joinAs(t, url, "chat", "Anna", "lobby")
	b := joinAs(t, url, "chat", "Boris", "lobby")
	b.makeChannels("Team 1")
	b.send(map[string]any{"t": "move", "channel": "team-1"})
	b.next("moved")

	a.send(map[string]any{"t": "chat", "text": "  rush\nB ‮ "})
	for _, c := range []*testClient{a, b} {
		m := c.next("chat")
		if m["text"] != "rush B" || m["name"] != "Anna" || m["from"] != a.id {
			t.Fatalf("unexpected chat message: %v", m)
		}
	}

	late := dial(t, url)
	late.send(map[string]any{"t": "join", "space": "chat", "name": "Late"})
	history := late.next("welcome")["chat"].([]any)
	if len(history) != 1 || history[0].(map[string]any)["text"] != "rush B" {
		t.Fatalf("history not replayed: %v", history)
	}
}

func TestChatLimits(t *testing.T) {
	_, url := newTestServer(t)
	a := joinAs(t, url, "limits", "Anna", "")
	a.send(map[string]any{"t": "chat", "text": strings.Repeat("ж", 900)})
	if n := len([]rune(a.next("chat")["text"].(string))); n != maxChatLen {
		t.Fatalf("text cut to %d runes, want %d", n, maxChatLen)
	}
	for range 8 {
		a.send(map[string]any{"t": "chat", "text": "spam"})
	}
	if code := a.next("error")["code"]; code != "slow_down" {
		t.Fatalf("flooding gave %v, want slow_down", code)
	}
}

func TestSoundStaysInChannel(t *testing.T) {
	_, url := newTestServer(t)
	a := joinAs(t, url, "sounds", "Anna", "lobby")
	b := joinAs(t, url, "sounds", "Boris", "lobby")
	c := joinAs(t, url, "sounds", "Cem", "lobby")
	c.makeChannels("Team 1")
	c.send(map[string]any{"t": "move", "channel": "team-1"})
	c.next("moved")
	a.send(map[string]any{"t": "sound", "sound": "airhorn"})
	if m := b.next("sound"); m["sound"] != "airhorn" || m["from"] != a.id {
		t.Fatalf("unexpected sound: %v", m)
	}
	// A chat after the sound proves the sound would have arrived by now.
	a.send(map[string]any{"t": "chat", "text": "done"})
	for m := range c.msgs {
		if m["t"] == "sound" {
			t.Fatal("sound leaked into another channel")
		}
		if m["t"] == "chat" {
			break
		}
	}
	a.send(map[string]any{"t": "sound", "sound": "../etc"})
	if code := a.next("error")["code"]; code != "bad_request" {
		t.Fatalf("bad sound name gave %v", code)
	}
}

func TestBucketRefills(t *testing.T) {
	var b bucket
	now := time.Now()
	for range 3 {
		if !b.take(now, 3, time.Second) {
			t.Fatal("burst refused")
		}
	}
	if b.take(now, 3, time.Second) {
		t.Fatal("burst not limited")
	}
	if !b.take(now.Add(time.Second), 3, time.Second) {
		t.Fatal("bucket did not refill")
	}
}

func TestColorsAreReusedWhenFree(t *testing.T) {
	_, url := newTestServer(t)
	colorOf := func(m map[string]any, id string) any {
		for _, ch := range m["channels"].([]any) {
			for _, p := range ch.(map[string]any)["peers"].([]any) {
				if p := p.(map[string]any); p["id"] == id {
					return p["color"]
				}
			}
		}
		return nil
	}
	a := joinAs(t, url, "colors", "Anna", "")
	b := joinAs(t, url, "colors", "Boris", "")
	if got := colorOf(a.next("space"), b.id); got != float64(1) {
		t.Fatalf("second person got color %v, want 1", got)
	}
	_ = a.conn.CloseNow()
	b.next("space") // Anna left
	c := joinAs(t, url, "colors", "Cem", "")
	if got := colorOf(b.next("space"), c.id); got != float64(0) {
		t.Fatalf("free color not reused: %v", got)
	}
}

func TestAskedColorIsGivenWhenFree(t *testing.T) {
	_, url := newTestServer(t)
	colorOf := func(m map[string]any, id string) any {
		for _, ch := range m["channels"].([]any) {
			for _, p := range ch.(map[string]any)["peers"].([]any) {
				if pm := p.(map[string]any); pm["id"] == id {
					return pm["color"]
				}
			}
		}
		return nil
	}
	a := dial(t, url)
	a.send(map[string]any{"t": "join", "space": "asked", "name": "Anna", "color": 7})
	aw := a.next("welcome")
	if got := colorOf(aw, aw["id"].(string)); got != float64(7) {
		t.Fatalf("asked colour 7, got %v", got)
	}
	b := dial(t, url)
	b.send(map[string]any{"t": "join", "space": "asked", "name": "Boris", "color": 7})
	bw := b.next("welcome")
	if got := colorOf(bw, bw["id"].(string)); got != float64(0) {
		t.Fatalf("taken colour should fall back to the lowest free one, got %v", got)
	}
	c := dial(t, url)
	c.send(map[string]any{"t": "join", "space": "asked", "name": "Cem", "color": 99})
	cw := c.next("welcome")
	if got := colorOf(cw, cw["id"].(string)); got != float64(1) {
		t.Fatalf("out of range colour should fall back, got %v", got)
	}
}

func TestChatKindsCidAndPoll(t *testing.T) {
	_, url := newTestServer(t)
	a := joinAs(t, url, "fun", "Anna", "")
	b := joinAs(t, url, "fun", "Boris", "")

	a.send(map[string]any{"t": "chat", "text": "hi", "cid": "c-1"})
	first := b.next("chat")
	if first["cid"] != "c-1" || first["kind"] != nil {
		t.Fatalf("cid not echoed: %v", first)
	}
	a.next("chat")
	// A retry of the same message is answered to the sender only and stored once.
	a.send(map[string]any{"t": "chat", "text": "hi", "cid": "c-1"})
	if again := a.next("chat"); again["id"] != first["id"] {
		t.Fatalf("retry made a new message: %v", again)
	}
	// Old clients send no cid and get none back.
	a.send(map[string]any{"t": "chat", "text": "old", "cid": 5})
	if m := b.next("chat"); m["text"] != "old" || m["cid"] != nil {
		t.Fatalf("unexpected: %v", m)
	}

	a.send(map[string]any{"t": "chat", "text": "to Boris: ns", "kind": "word", "d": map[string]any{"word": "ns", "to": b.id}})
	if m := b.next("chat"); m["kind"] != "word" || m["d"].(map[string]any)["toName"] != "Boris" {
		t.Fatalf("word: %v", m)
	}
	a.send(map[string]any{"t": "chat", "text": "x", "kind": "coin", "d": map[string]any{"side": "edge"}, "cid": "c-2"})
	if e := a.next("error"); e["code"] != "bad_request" || e["cid"] != "c-2" {
		t.Fatalf("bad coin: %v", e)
	}

	a.send(map[string]any{"t": "chat", "text": "Eco or force?", "kind": "poll"})
	poll := b.next("chat")
	if left := poll["d"].(map[string]any)["left"].(float64); left <= 0 || left > 15000 {
		t.Fatalf("left: %v", left)
	}
	for _, option := range []int{0, 1} { // the second vote replaces the first
		b.send(map[string]any{"t": "vote", "d": map[string]any{"poll": poll["id"], "option": option}})
	}
	b.next("poll")
	votes := b.next("poll")["votes"].([]any)
	if len(votes[0].([]any)) != 0 || len(votes[1].([]any)) != 1 {
		t.Fatalf("votes: %v", votes)
	}

	late := dial(t, url)
	late.send(map[string]any{"t": "join", "space": "fun", "name": "Late"})
	history := late.next("welcome")["chat"].([]any)
	last := history[len(history)-1].(map[string]any)
	if last["kind"] != "poll" || last["d"].(map[string]any)["left"].(float64) <= 0 {
		t.Fatalf("history: %v", last)
	}
}
