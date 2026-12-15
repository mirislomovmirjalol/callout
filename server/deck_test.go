package main

import (
	"strings"
	"testing"
	"time"
)

func pcWithCode(t *testing.T, hub *Hub, url, space string) (*testClient, string) {
	t.Helper()
	pc := dial(t, url+"/ws")
	pc.join(space, "Pc")
	pc.send(map[string]any{"t": "deck_open"})
	r := pc.next("deck_ready")
	code, _ := r["code"].(string)
	if len(code) != codeLen || r["ttl"].(float64) != 120 {
		t.Fatalf("bad deck_ready: %v", r)
	}
	return pc, code
}

// phone connects and returns its first message ("deck_hello" or "error").
func phone(t *testing.T, url, space, query string) (*testClient, map[string]any) {
	t.Helper()
	p := dial(t, url+"/ws?space="+space+"&"+query)
	for {
		m, ok := <-p.msgs
		if !ok {
			t.Fatal("closed before any message")
		}
		if m["t"] == "deck_hello" || m["t"] == "error" {
			return p, m
		}
	}
}

func TestDeckPairResumeAndRelay(t *testing.T) {
	hub, url := newTestServer(t)
	pc, code := pcWithCode(t, hub, url, "club")
	p, hello := phone(t, url, "club", "pair="+code)
	token, _ := hello["token"].(string)
	if hello["t"] != "deck_hello" || len(token) != 22 {
		t.Fatalf("pair failed: %v", hello)
	}
	if j := pc.next("deck_joined"); j["count"].(float64) != 1 {
		t.Fatalf("joined: %v", j)
	}
	// Commands go to the PC, state comes back.
	p.send(map[string]any{"t": "deck_cmd", "action": "mute", "args": map[string]any{"on": true}})
	cmd := pc.next("deck_cmd")
	if cmd["action"] != "mute" || cmd["from"] != p.id && cmd["from"] != hello["id"] {
		t.Fatalf("cmd: %v", cmd)
	}
	pc.send(map[string]any{"t": "deck_state", "s": map[string]any{"muted": true}})
	if s := p.next("deck_state"); s["s"].(map[string]any)["muted"] != true {
		t.Fatalf("state: %v", s)
	}
	// Reconnect with the token alone, no code.
	_ = p.conn.CloseNow()
	pc.next("deck_left")
	p2, h2 := phone(t, url, "club", "deck="+token)
	if h2["t"] != "deck_hello" || h2["token"] != nil {
		t.Fatalf("resume: %v", h2)
	}
	pc.next("deck_joined")
	_ = p2
	// Opening the same token again replaces the older socket.
	p3, h3 := phone(t, url, "club", "deck="+token)
	if h3["t"] != "deck_hello" {
		t.Fatalf("second resume: %v", h3)
	}
	if b := p2.next("deck_bye"); b["reason"] != "replaced" {
		t.Fatalf("bye: %v", b)
	}
	_ = p3
}

func TestDeckCodeIsSingleUse(t *testing.T) {
	_, url := newTestServer(t)
	_, code := pcWithCode(t, nil, url, "club")
	_, h := phone(t, url, "club", "pair="+code)
	if h["t"] != "deck_hello" {
		t.Fatalf("first use: %v", h)
	}
	_, h = phone(t, url, "club", "pair="+code)
	if h["t"] != "error" || h["code"] != "deck_expired" {
		t.Fatalf("reuse must fail: %v", h)
	}
	// Case does not matter, so a typed code works too.
	pc2, code2 := pcWithCode(t, nil, url, "club2")
	_, h = phone(t, url, "club2", "pair="+strings.ToUpper(code2))
	if h["t"] != "deck_hello" {
		t.Fatalf("upper case: %v", h)
	}
	_ = pc2
}

func TestDeckNewCodeReplacesOld(t *testing.T) {
	_, url := newTestServer(t)
	pc, old := pcWithCode(t, nil, url, "club")
	pc.send(map[string]any{"t": "deck_open"})
	fresh := pc.next("deck_ready")["code"].(string)
	if fresh == old {
		t.Fatal("same code twice")
	}
	if _, h := phone(t, url, "club", "pair="+old); h["code"] != "deck_expired" {
		t.Fatalf("old code worked: %v", h)
	}
	if _, h := phone(t, url, "club", "pair="+fresh); h["t"] != "deck_hello" {
		t.Fatalf("new code failed: %v", h)
	}
}

func TestDeckCodeExpires(t *testing.T) {
	hub, url := newTestServer(t)
	_, code := pcWithCode(t, hub, url, "club")
	hub.mu.Lock()
	for _, c := range hub.spaces["club"].clients {
		c.deckExp = time.Now().Add(-time.Second)
	}
	hub.mu.Unlock()
	if _, h := phone(t, url, "club", "pair="+code); h["code"] != "deck_expired" {
		t.Fatalf("expired code worked: %v", h)
	}
}

func TestDeckWrongSpaceAndUnknownToken(t *testing.T) {
	_, url := newTestServer(t)
	_, code := pcWithCode(t, nil, url, "club")
	if _, h := phone(t, url, "other", "pair="+code); h["code"] != "deck_expired" {
		t.Fatalf("code from another space: %v", h)
	}
	if _, h := phone(t, url, "club", "deck=AAAAAAAAAAAAAAAAAAAAAA"); h["code"] != "deck_invalid" {
		t.Fatalf("made-up token: %v", h)
	}
	// A code is not a token and a token is not a code.
	if _, h := phone(t, url, "club", "deck="+code); h["code"] != "deck_invalid" {
		t.Fatalf("code as token: %v", h)
	}
}

func TestDeckGuessingIsLimited(t *testing.T) {
	_, url := newTestServer(t)
	_, code := pcWithCode(t, nil, url, "club")
	expired, slow := 0, 0
	for i := 0; i < 20; i++ {
		_, h := phone(t, url, "club", "pair=zzzzzzzz")
		switch h["code"] {
		case "deck_expired":
			expired++
		case "slow_down":
			slow++
		default:
			t.Fatalf("unexpected: %v", h)
		}
	}
	if expired != pairBurst || slow != 20-pairBurst {
		t.Fatalf("expired=%d slow=%d", expired, slow)
	}
	// While guessing is throttled even the right code is refused: no oracle.
	if _, h := phone(t, url, "club", "pair="+code); h["code"] != "slow_down" {
		t.Fatalf("throttled space accepted a code: %v", h)
	}
}

func TestDeckDisconnectRevokesEverything(t *testing.T) {
	_, url := newTestServer(t)
	pc, code := pcWithCode(t, nil, url, "club")
	p, hello := phone(t, url, "club", "pair="+code)
	token := hello["token"].(string)
	pc.next("deck_joined")
	pc.send(map[string]any{"t": "deck_close"})
	if b := p.next("deck_bye"); b["reason"] != "disconnected" {
		t.Fatalf("bye: %v", b)
	}
	if _, h := phone(t, url, "club", "deck="+token); h["code"] != "deck_invalid" {
		t.Fatalf("token survived disconnect: %v", h)
	}
	// And the PC can pair again with a new code.
	pc.send(map[string]any{"t": "deck_open"})
	c2 := pc.next("deck_ready")["code"].(string)
	if _, h := phone(t, url, "club", "pair="+c2); h["t"] != "deck_hello" {
		t.Fatalf("re-pair: %v", h)
	}
}

func TestDeckDiesWithThePC(t *testing.T) {
	_, url := newTestServer(t)
	pc, code := pcWithCode(t, nil, url, "club")
	p, hello := phone(t, url, "club", "pair="+code)
	token := hello["token"].(string)
	_ = pc.conn.CloseNow()
	if b := p.next("deck_bye"); b["reason"] != "pc_left" {
		t.Fatalf("bye: %v", b)
	}
	time.Sleep(50 * time.Millisecond)
	if _, h := phone(t, url, "club", "deck="+token); h["code"] != "deck_invalid" {
		t.Fatalf("token outlived the PC: %v", h)
	}
}

func TestDeckPhoneLimit(t *testing.T) {
	_, url := newTestServer(t)
	pc, code := pcWithCode(t, nil, url, "club")
	phone(t, url, "club", "pair="+code)
	pc.send(map[string]any{"t": "deck_open"})
	code = pc.next("deck_ready")["code"].(string)
	phone(t, url, "club", "pair="+code)
	pc.send(map[string]any{"t": "deck_open"})
	code = pc.next("deck_ready")["code"].(string)
	if _, h := phone(t, url, "club", "pair="+code); h["code"] != "deck_full" {
		t.Fatalf("third phone: %v", h)
	}
}

func TestDeckCommandsAreLimitedAndValidated(t *testing.T) {
	_, url := newTestServer(t)
	pc, code := pcWithCode(t, nil, url, "club")
	p, _ := phone(t, url, "club", "pair="+code)
	pc.next("deck_joined")
	p.send(map[string]any{"t": "deck_cmd", "action": "Not Valid"})
	if e := p.next("error"); e["code"] != "bad_request" {
		t.Fatalf("bad action: %v", e)
	}
	for i := 0; i < 30; i++ {
		p.send(map[string]any{"t": "deck_cmd", "action": "volume"})
	}
	if e := p.next("error"); e["code"] != "slow_down" {
		t.Fatalf("flood: %v", e)
	}
	// A phone is not a room member: it cannot chat or see the room.
	p.send(map[string]any{"t": "chat", "text": "hi"})
	p.send(map[string]any{"t": "join", "space": "club", "name": "x"})
	pc.expectNone("chat")
}

func TestDeckRescanDoesNotUseUpTheSlots(t *testing.T) {
	_, url := newTestServer(t)
	pc, code := pcWithCode(t, nil, url, "club")
	// The same phone scans three times, each time having lost its page (no live socket) before the next scan.
	var first string
	for i := 0; i < 3; i++ {
		p, h := phone(t, url, "club", "pair="+code)
		if h["t"] != "deck_hello" {
			t.Fatalf("scan %d refused: %v", i, h)
		}
		if i == 0 {
			first = h["token"].(string)
		}
		_ = p.conn.CloseNow()
		pc.next("deck_left")
		pc.send(map[string]any{"t": "deck_open"})
		code = pc.next("deck_ready")["code"].(string)
	}
	if _, h := phone(t, url, "club", "deck="+first); h["code"] != "deck_invalid" {
		t.Fatalf("the oldest token should have been dropped: %v", h)
	}
}

func TestDeckFullWhenBothPhonesAreLive(t *testing.T) {
	_, url := newTestServer(t)
	pc, code := pcWithCode(t, nil, url, "club")
	for i := 0; i < 2; i++ {
		phone(t, url, "club", "pair="+code)
		pc.send(map[string]any{"t": "deck_open"})
		code = pc.next("deck_ready")["code"].(string)
	}
	if _, h := phone(t, url, "club", "pair="+code); h["code"] != "deck_full" {
		t.Fatalf("both phones are connected, a third must be refused: %v", h)
	}
}

func TestDeckRestoreAfterThePCReconnects(t *testing.T) {
	_, url := newTestServer(t)
	pc, code := pcWithCode(t, nil, url, "club")
	_, h := phone(t, url, "club", "pair="+code)
	token := h["token"].(string)
	if j := pc.next("deck_joined"); j["token"] != token {
		t.Fatalf("the PC is told the token so it can restore it: %v", j)
	}
	// The PC's socket drops and it joins again: the old token died with the old socket.
	_ = pc.conn.CloseNow()
	time.Sleep(100 * time.Millisecond)
	pc2 := dial(t, url+"/ws")
	pc2.join("club", "Pc")
	if _, h := phone(t, url, "club", "deck="+token); h["code"] != "deck_invalid" {
		t.Fatalf("before the restore the token is dead: %v", h)
	}
	pc2.send(map[string]any{"t": "deck_restore", "tokens": []string{token}})
	p2, h2 := phone(t, url, "club", "deck="+token)
	if h2["t"] != "deck_hello" {
		t.Fatalf("after the restore the phone comes back: %v", h2)
	}
	pc2.next("deck_joined")
	_ = p2
	pc2.send(map[string]any{"t": "deck_restore", "tokens": []string{"short"}})
	if e := pc2.next("error"); e["code"] != "bad_request" {
		t.Fatalf("a malformed token is refused: %v", e)
	}
	pc2.send(map[string]any{"t": "deck_restore", "tokens": []string{token, token, token}})
	if e := pc2.next("error"); e["code"] != "bad_request" {
		t.Fatalf("too many tokens: %v", e)
	}
}
