package main

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"log"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/coder/websocket"
)

// Hub owns every space. hub.mu guards all Space/Channel/Client-state fields;
// it is never held across network I/O (enqueue only touches a buffered chan).
type Hub struct {
	mu     sync.Mutex
	spaces map[string]*Space
	ice    *ICEProvider
}

func NewHub(ice *ICEProvider) *Hub {
	return &Hub{spaces: map[string]*Space{}, ice: ice}
}

func (h *Hub) nextID() string {
	const alphabet = "abcdefghijkmnpqrstuvwxyz23456789"
	var buf [10]byte
	_, _ = rand.Read(buf[:])
	for i := range buf {
		buf[i] = alphabet[int(buf[i])%len(alphabet)]
	}
	return string(buf[:])
}

// Serve runs one websocket session until the socket closes.
func (h *Hub) Serve(ctx context.Context, conn *websocket.Conn) {
	conn.SetReadLimit(64 << 10)
	c := &Client{id: h.nextID(), conn: conn, send: make(chan []byte, sendBuffer), done: make(chan struct{})}
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()

	go c.writeLoop(ctx)
	defer func() {
		h.leave(c)
		c.close()
	}()

	for {
		_, data, err := conn.Read(ctx)
		if err != nil {
			return
		}
		var m inMsg
		if err := json.Unmarshal(data, &m); err != nil {
			continue
		}
		h.handle(ctx, c, m, data)
	}
}

// handle dispatches one decoded client message.
func (h *Hub) handle(ctx context.Context, c *Client, m inMsg, raw []byte) {
	var err error
	switch m.T {
	case "join":
		err = h.join(ctx, c, m)
	case "move":
		err = h.move(c, m.Channel)
	case "create_channel":
		err = h.createChannel(c, m.Name)
	case "signal":
		h.relay(c, m)
	case "state":
		h.setState(c, m)
	case "chat":
		err = h.sendChat(c, m)
	case "vote":
		err = h.vote(c, m.D)
	case "sound":
		err = h.playSound(c, m.Sound)
	case "ping":
		c.enqueue([]byte(`{"t":"pong"}`))
	case "deck_open":
		err = h.deckOpen(c)
	case "deck_close":
		err = h.deckClose(c)
	case "deck_restore":
		err = h.deckRestore(c, m.Tokens)
	case "deck_state", "deck_levels", "deck_chat":
		h.deckRelay(c, m, raw)
	}
	if err != nil {
		e := map[string]string{"t": "error", "code": err.Error()}
		// Says which message was refused.
		if cid := cleanCid(m.Cid); m.T == "chat" && cid != "" {
			e["cid"] = cid
		}
		c.enqueue(mustJSON(e))
	}
}

func (h *Hub) join(ctx context.Context, c *Client, m inMsg) error {
	spaceName := m.Space
	if spaceName == "" {
		spaceName = m.Room
	}
	spaceName = strings.ToLower(strings.TrimSpace(spaceName))
	name := cleanName(m.Name)
	if !spaceRe.MatchString(spaceName) || name == "" || len(m.Password) > 128 {
		return errBadRequest
	}
	wantChannel := strings.ToLower(strings.TrimSpace(m.Channel))
	if wantChannel == "" {
		wantChannel = defaultChannel
	}
	// Fetch ICE servers before taking the lock (may hit the network).
	ice := h.ice.Get(ctx)

	h.mu.Lock()
	if c.space != nil {
		h.mu.Unlock()
		return errJoined
	}
	s := h.spaces[spaceName]
	created := false
	if s == nil {
		s = newSpace(spaceName, m.Password)
		created = true
	} else if s.password != "" && s.password != m.Password {
		h.mu.Unlock()
		return errPassword
	}
	if len(s.clients) >= maxPeersPerSpace {
		h.mu.Unlock()
		return errSpaceFull
	}
	ch := s.channel(wantChannel)
	if ch == nil {
		ch = s.channel(defaultChannel) // unknown/removed channel: fall back to the lobby
	}
	if len(ch.members) >= maxPeersPerChannel {
		h.mu.Unlock()
		return errChannelFull
	}
	if created {
		h.spaces[spaceName] = s
	}
	c.space, c.channel = s, ch
	c.info = peerInfo{ID: c.id, Name: name, Muted: m.Muted, Deafened: m.Deafened, Color: s.pickColor(m.Color), Glyph: cleanGlyph(m.Glyph)}
	if m.Ptt != nil {
		c.info.Ptt = *m.Ptt
	}
	if m.Away != nil {
		c.info.Away = *m.Away
	}
	ch.members = append(ch.members, c)
	s.clients[c.id] = c

	channels := s.snapshot()
	c.enqueue(mustJSON(map[string]any{
		"t":          "welcome",
		"id":         c.id,
		"space":      spaceName,
		"channel":    ch.id,
		"locked":     s.password != "",
		"channels":   channels,
		"iceServers": ice,
		"chat":       s.history(),
	}))
	snap := mustJSON(map[string]any{"t": "space", "channels": channels})
	for id, p := range s.clients {
		if id != c.id {
			p.enqueue(snap)
		}
	}
	n := len(s.clients)
	h.mu.Unlock()
	log.Printf("space %q: %s joined #%s (%d online)", spaceName, name, ch.id, n)
	return nil
}

// history is the chat as a joiner gets it (never nil).
func (s *Space) history() []chatMsg {
	now := time.Now()
	out := make([]chatMsg, len(s.chat))
	for i, m := range s.chat {
		out[i] = wire(m, now)
	}
	return out
}

func (h *Hub) leave(c *Client) {
	h.mu.Lock()
	s := c.space
	if s == nil {
		h.mu.Unlock()
		return
	}
	h.revokeDeck(c, "pc_left")
	c.channel.remove(c)
	c.space, c.channel = nil, nil
	delete(s.clients, c.id)
	n := len(s.clients)
	if n == 0 {
		delete(h.spaces, s.name) // custom channels go with it
	} else {
		s.broadcastSnapshot()
	}
	h.mu.Unlock()
	log.Printf("space %q: %s left (%d online)", s.name, c.info.Name, n)
}

func (h *Hub) move(c *Client, channelID string) error {
	channelID = strings.ToLower(strings.TrimSpace(channelID))
	h.mu.Lock()
	defer h.mu.Unlock()
	s := c.space
	if s == nil {
		return errBadRequest
	}
	ch := s.channel(channelID)
	if ch == nil {
		return errBadRequest
	}
	if ch == c.channel {
		return nil
	}
	if len(ch.members) >= maxPeersPerChannel {
		return errChannelFull
	}
	s.enter(c, ch)
	return nil
}

func (h *Hub) createChannel(c *Client, rawName string) error {
	name := cleanName(rawName)
	if name == "" {
		return errBadRequest
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	s := c.space
	if s == nil {
		return errBadRequest
	}
	// Creating a channel whose name already exists just goes there.
	if ch := s.channelByName(name); ch != nil {
		if ch == c.channel {
			return nil
		}
		if len(ch.members) >= maxPeersPerChannel {
			return errChannelFull
		}
		s.enter(c, ch)
		return nil
	}
	if len(s.channels) >= maxChannels && !s.reclaimEmpty() {
		return errTooMany
	}
	base := channelSlug(name)
	if base == "" {
		base = "channel"
	}
	id := base
	for i := 2; s.channel(id) != nil; i++ {
		id = base + "-" + strconv.Itoa(i)
	}
	ch := &Channel{id: id, name: name}
	s.channels = append(s.channels, ch)
	s.enter(c, ch)
	return nil
}

// relay forwards a WebRTC signal, but only between members of the same channel.
func (h *Hub) relay(c *Client, m inMsg) {
	if len(m.Data) == 0 {
		return
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	if c.space == nil {
		return
	}
	target := c.space.clients[m.To]
	if target == nil || target.channel != c.channel {
		return
	}
	target.enqueue(mustJSON(map[string]any{"t": "signal", "from": c.id, "data": m.Data}))
}

func (h *Hub) setState(c *Client, m inMsg) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if c.space == nil {
		return
	}
	c.info.Muted, c.info.Deafened = m.Muted, m.Deafened
	if m.Ptt != nil {
		c.info.Ptt = *m.Ptt
	}
	if m.Away != nil {
		c.info.Away = *m.Away
	}
	c.space.broadcastSnapshot()
}
