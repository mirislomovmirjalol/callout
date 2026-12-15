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

// Phone deck. Pairing has two steps, so a photographed or leaked QR code is worth little:
//
//  1. The PC asks for a pairing code (deck_open). It is 8 characters of a 32 letter alphabet (40 bits),
//     lives 2 minutes and works once. The QR holds /d/<space>/<code>.
//  2. The phone opens /ws?space=<space>&pair=<code>. The server burns the code, makes a 128 bit token
//     for this phone and sends it in deck_hello. The phone keeps it and from then on reconnects with
//     /ws?space=<space>&deck=<token>, with no code, for as long as this PC socket lives.
//
// Every pairing attempt costs the space one slot of a small budget (see pairGuard), so guessing codes is
// not possible; tokens are 128 bits and need no limit. The PC revokes all phones with deck_close, and
// a PC that leaves takes its codes and tokens with it. Phones are not room members.
//
//	PC    -> server  deck_open, deck_close, deck_state, deck_levels, deck_chat
//	PC    <- server  deck_ready{code,ttl}, deck_joined{phone,count}, deck_left{phone,count}, deck_cmd{from,action,args}
//	phone -> server  deck_cmd{action,args}, ping
//	phone <- server  deck_hello{id,space,token?}, deck_state|deck_levels|deck_chat (as sent), deck_bye{reason}, error, pong

const (
	maxPhonesPerPC = 2
	codeTTL        = 2 * time.Minute
	codeAlphabet   = "23456789abcdefghjkmnpqrstuvwxyz" // no 0 o 1 i l; 31 letters, 8 of them are 39.6 bits
	codeLen        = 8
	// pairGuard: 8 attempts at once for a space, then one every 3 seconds, wrong or right.
	pairBurst = 8
	pairEvery = 3 * time.Second
)

var (
	actionRe = regexp.MustCompile(`^[a-z][a-z0-9_]{0,31}$`)
	tokenRe  = regexp.MustCompile(`^[A-Za-z0-9_-]{22}$`)
)

func newDeckToken() string {
	var b [16]byte // 128 bits
	_, _ = rand.Read(b[:])
	return base64.RawURLEncoding.EncodeToString(b[:])
}

func newDeckCode() string {
	out := make([]byte, codeLen)
	var b [codeLen]byte
	for i := range out {
		for { // rejection sampling: no modulo bias
			_, _ = rand.Read(b[:1])
			if int(b[0]) < 256-256%len(codeAlphabet) {
				out[i] = codeAlphabet[int(b[0])%len(codeAlphabet)]
				break
			}
		}
	}
	return string(out)
}

// deckOpen issues a fresh pairing code. An older unused code stops working.
func (h *Hub) deckOpen(c *Client) error {
	h.mu.Lock()
	defer h.mu.Unlock()
	if c.space == nil {
		return errBadRequest
	}
	if !c.deckOpens.take(time.Now(), 5, time.Second) {
		return errSlowDown
	}
	c.deckCode = newDeckCode()
	c.deckExp = time.Now().Add(codeTTL)
	c.enqueue(mustJSON(map[string]any{"t": "deck_ready", "code": c.deckCode, "ttl": int(codeTTL.Seconds())}))
	return nil
}

// deckClose forgets the code and every token, and sends the phones away.
func (h *Hub) deckClose(c *Client) error {
	h.mu.Lock()
	defer h.mu.Unlock()
	if c.space == nil {
		return errBadRequest
	}
	h.revokeDeck(c, "disconnected")
	return nil
}

// revokeDeck drops codes, tokens and every paired phone (hub.mu held).
func (h *Hub) revokeDeck(c *Client, reason string) {
	c.deckCode, c.deckTokens = "", nil
	phones := c.phones
	c.phones = nil
	bye := mustJSON(map[string]string{"t": "deck_bye", "reason": reason})
	for _, p := range phones {
		p.owner = nil
		p.enqueue(bye)
		// Give the writer a moment to flush the goodbye before the socket goes.
		time.AfterFunc(150*time.Millisecond, p.close)
	}
}

// deckRelay forwards the PC's snapshot, levels or chat to its phones, exactly as sent.
// With "to" set (a phone id) only that phone gets it.
func (h *Hub) deckRelay(c *Client, m inMsg, raw []byte) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if c.space == nil || len(c.phones) == 0 {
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

// tokenIndex reports whether token is one of tokens, comparing in constant time.
func tokenIndex(tokens []string, token string) bool {
	hit := 0
	for _, t := range tokens {
		hit |= subtle.ConstantTimeCompare([]byte(t), []byte(token))
	}
	return hit == 1
}

// evictIdleToken frees a slot by dropping the oldest token whose phone is not connected: a phone that
// lost its page and scanned again must not use up the slots for good. False when every token is in use.
func (c *Client) evictIdleToken() bool {
	for i, t := range c.deckTokens {
		live := false
		for _, p := range c.phones {
			live = live || p.deckTok == t
		}
		if !live {
			c.deckTokens = append(c.deckTokens[:i:i], c.deckTokens[i+1:]...)
			return true
		}
	}
	return false
}

// deckRestore gives a PC that reconnected its phones' tokens back, so they can come back too.
func (h *Hub) deckRestore(c *Client, tokens []string) error {
	h.mu.Lock()
	defer h.mu.Unlock()
	if c.space == nil || len(tokens) > maxPhonesPerPC {
		return errBadRequest
	}
	if !c.deckOpens.take(time.Now(), 5, time.Second) {
		return errSlowDown
	}
	for _, t := range tokens {
		if !tokenRe.MatchString(t) {
			return errBadRequest
		}
	}
	c.deckTokens = append([]string(nil), tokens...)
	return nil
}

// pair resolves a phone's credentials (hub.mu held). With a code it burns the code and makes a token.
// It returns the PC, the phone's token, and whether the token is new.
func (h *Hub) pair(s *Space, code, token string) (*Client, string, bool, error) {
	if s == nil {
		if code != "" {
			return nil, "", false, errDeckExpired
		}
		return nil, "", false, errDeckInvalid
	}
	if code != "" {
		now := time.Now()
		if !s.pairGuard.take(now, pairBurst, pairEvery) {
			return nil, "", false, errSlowDown
		}
		var pc *Client
		for _, cl := range s.clients {
			if cl.deckCode != "" && now.Before(cl.deckExp) && subtle.ConstantTimeCompare([]byte(cl.deckCode), []byte(code)) == 1 {
				pc = cl
			}
		}
		if pc == nil {
			return nil, "", false, errDeckExpired
		}
		if len(pc.deckTokens) >= maxPhonesPerPC && !pc.evictIdleToken() {
			return nil, "", false, errDeckFull
		}
		pc.deckCode = ""
		tok := newDeckToken()
		pc.deckTokens = append(pc.deckTokens, tok)
		return pc, tok, true, nil
	}
	for _, cl := range s.clients {
		if tokenIndex(cl.deckTokens, token) {
			return cl, token, false, nil
		}
	}
	return nil, "", false, errDeckInvalid
}

// ServeDeck runs one phone socket, opened with either a pairing code or a token. A failed
// attempt gets an error and a close, so the page can say what to do.
func (h *Hub) ServeDeck(ctx context.Context, conn *websocket.Conn, space, code, token string) {
	conn.SetReadLimit(8 << 10)
	space = strings.ToLower(strings.TrimSpace(space))
	p := &Client{id: h.nextID(), conn: conn, send: make(chan []byte, sendBuffer), done: make(chan struct{})}

	h.mu.Lock()
	pc, tok, fresh, fail := h.pair(h.spaces[space], code, token)
	if fail != nil {
		h.mu.Unlock()
		wctx, cancel := context.WithTimeout(ctx, writeTimeout)
		_ = conn.Write(wctx, websocket.MessageText, mustJSON(map[string]string{"t": "error", "code": fail.Error()}))
		cancel()
		_ = conn.Close(websocket.StatusNormalClosure, fail.Error())
		return
	}
	// The same phone again (a reload, or the page open twice): the newest socket wins.
	for i, old := range pc.phones {
		if old.deckTok == tok {
			old.owner = nil
			old.enqueue([]byte(`{"t":"deck_bye","reason":"replaced"}`))
			time.AfterFunc(150*time.Millisecond, old.close)
			pc.phones = append(pc.phones[:i:i], pc.phones[i+1:]...)
			pc.enqueue(mustJSON(map[string]any{"t": "deck_left", "phone": old.id, "count": len(pc.phones)}))
			break
		}
	}
	p.owner, p.deckTok = pc, tok
	pc.phones = append(pc.phones, p)
	n := len(pc.phones)
	hello := map[string]string{"t": "deck_hello", "id": p.id, "space": space}
	if fresh {
		hello["token"] = tok
	}
	p.enqueue(mustJSON(hello))
	joined := map[string]any{"t": "deck_joined", "phone": p.id, "count": n}
	if fresh {
		joined["token"] = tok // so a reconnecting PC can restore it (deck_restore)
	}
	pc.enqueue(mustJSON(joined))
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
		q := r.URL.Query()
		if code, tok := q.Get("pair"), q.Get("deck"); code != "" || tok != "" {
			h.ServeDeck(r.Context(), conn, q.Get("space"), strings.ToLower(code), tok)
			return
		}
		h.Serve(r.Context(), conn)
	})
}
