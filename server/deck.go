package main

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"regexp"
	"strings"
	"time"

	"github.com/coder/websocket"
)

// Phone deck: a phone opens /ws?space=<space>&deck=<token> and is paired with the PC
// that issued the token. The server only relays. Phones are not room members.
//
//	PC    -> server  deck_open, deck_close, deck_state, deck_levels, deck_chat
//	PC    <- server  deck_ready{token}, deck_joined{phone,count}, deck_left{phone,count}, deck_cmd{from,action,args}
//	phone -> server  deck_cmd{action,args}, ping
//	phone <- server  deck_hello{id,space}, deck_state|deck_levels|deck_chat (as sent), deck_bye, error, pong

const maxPhonesPerPC = 2

var actionRe = regexp.MustCompile(`^[a-z][a-z0-9_]{0,31}$`)

func newDeckToken() string {
	var b [16]byte // 128 bits
	_, _ = rand.Read(b[:])
	return base64.RawURLEncoding.EncodeToString(b[:])
}

// deckOpen issues (or re-reads) the pairing token of a PC.
func (h *Hub) deckOpen(c *Client) error {
	h.mu.Lock()
	defer h.mu.Unlock()
	if c.space == nil {
		return errBadRequest
	}
	if c.deckToken == "" {
		c.deckToken = newDeckToken()
	}
	c.enqueue(mustJSON(map[string]string{"t": "deck_ready", "token": c.deckToken}))
	return nil
}

func (h *Hub) deckClose(c *Client) error {
	h.mu.Lock()
	defer h.mu.Unlock()
	if c.space == nil {
		return errBadRequest
	}
	h.revokeDeck(c)
	return nil
}

// revokeDeck drops the token and every paired phone (hub.mu held).
func (h *Hub) revokeDeck(c *Client) {
	c.deckToken = ""
	phones := c.phones
	c.phones = nil
	for _, p := range phones {
		p.owner = nil
		p.enqueue([]byte(`{"t":"deck_bye"}`))
		// Give the writer a moment to flush the goodbye before the socket goes.
		time.AfterFunc(150*time.Millisecond, p.close)
	}
}

// deckRelay forwards the PC's snapshot, levels or chat to its phones, exactly as sent.
// With "to" set (a phone id) only that phone gets it.
func (h *Hub) deckRelay(c *Client, m inMsg, raw []byte) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if c.space == nil || c.deckToken == "" || len(c.phones) == 0 {
		return
	}
	if m.T == "deck_levels" && !c.levels.take(time.Now(), 5, 50*time.Millisecond) {
		return // more than ~20 per second: drop
	}
	b := append([]byte(nil), raw...)
	for _, p := range c.phones {
		if m.To == "" || m.To == p.id {
			p.enqueue(b)
		}
	}
}

// deckCmd passes a phone command to its PC.
func (h *Hub) deckCmd(p *Client, m inMsg) error {
	if !actionRe.MatchString(m.Action) || len(m.Args) > 2048 {
		return errBadRequest
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	pc := p.owner
	if pc == nil {
		return errDeckInvalid
	}
	if !p.deckCmds.take(time.Now(), 10, 200*time.Millisecond) {
		return errSlowDown
	}
	msg := map[string]any{"t": "deck_cmd", "from": p.id, "action": m.Action}
	if len(m.Args) > 0 {
		msg["args"] = m.Args
	}
	pc.enqueue(mustJSON(msg))
	return nil
}

// ServeDeck runs one phone socket. The token is looked up in the space; a wrong one
// gets deck_invalid and a close, so the page can show "rescan".
func (h *Hub) ServeDeck(ctx context.Context, conn *websocket.Conn, space, token string) {
	conn.SetReadLimit(8 << 10)
	space = strings.ToLower(strings.TrimSpace(space))
	p := &Client{id: h.nextID(), conn: conn, send: make(chan []byte, sendBuffer), done: make(chan struct{})}

	h.mu.Lock()
	var pc *Client
	if s := h.spaces[space]; s != nil && token != "" {
		for _, cl := range s.clients {
			if cl.deckToken != "" && subtle.ConstantTimeCompare([]byte(cl.deckToken), []byte(token)) == 1 {
				pc = cl
				break
			}
		}
	}
	var fail error
	switch {
	case pc == nil:
		fail = errDeckInvalid
	case len(pc.phones) >= maxPhonesPerPC:
		fail = errDeckFull
	}
	if fail != nil {
		h.mu.Unlock()
		wctx, cancel := context.WithTimeout(ctx, writeTimeout)
		_ = conn.Write(wctx, websocket.MessageText, mustJSON(map[string]string{"t": "error", "code": fail.Error()}))
		cancel()
		_ = conn.Close(websocket.StatusNormalClosure, fail.Error())
		return
	}
	p.owner = pc
	pc.phones = append(pc.phones, p)
	n := len(pc.phones)
	p.enqueue(mustJSON(map[string]string{"t": "deck_hello", "id": p.id, "space": space}))
	pc.enqueue(mustJSON(map[string]any{"t": "deck_joined", "phone": p.id, "count": n}))
	h.mu.Unlock()

	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	go p.writeLoop(ctx)
	defer func() {
		h.phoneLeft(p)
		p.close()
	}()
	for {
		_, data, err := conn.Read(ctx)
		if err != nil {
			return
		}
		var m inMsg
		if json.Unmarshal(data, &m) != nil {
			continue
		}
		var herr error
		switch m.T {
		case "ping":
			p.enqueue([]byte(`{"t":"pong"}`))
		case "deck_cmd":
			herr = h.deckCmd(p, m)
		}
		if herr != nil {
			p.enqueue(mustJSON(map[string]string{"t": "error", "code": herr.Error()}))
		}
	}
}

func (h *Hub) phoneLeft(p *Client) {
	h.mu.Lock()
	defer h.mu.Unlock()
	pc := p.owner
	if pc == nil {
		return
	}
	p.owner = nil
	for i, x := range pc.phones {
		if x == p {
			pc.phones = append(pc.phones[:i:i], pc.phones[i+1:]...)
			break
		}
	}
	pc.enqueue(mustJSON(map[string]any{"t": "deck_left", "phone": p.id, "count": len(pc.phones)}))
}

// Handler upgrades /ws. A request with ?deck=<token> is a phone; anything else is a room member.
func (h *Hub) Handler(origins []string) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		conn, err := websocket.Accept(w, r, &websocket.AcceptOptions{OriginPatterns: origins})
		if err != nil {
			return
		}
		if tok := r.URL.Query().Get("deck"); tok != "" {
			h.ServeDeck(r.Context(), conn, r.URL.Query().Get("space"), tok)
			return
		}
		h.Serve(r.Context(), conn)
	})
}
