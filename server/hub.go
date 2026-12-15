package main

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"log"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/coder/websocket"
)

const (
	maxPeersPerChannel = 10
	maxPeersPerSpace   = 40
	maxChannels        = 12
	maxNameLen         = 24
	sendBuffer         = 256
	pingInterval       = 15 * time.Second
	writeTimeout       = 5 * time.Second

	defaultChannel = "lobby"
)

var spaceRe = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,39}$`)

// defaultChannels are created, in this order, for every new space.
var defaultChannels = []struct{ id, name string }{
	{"lobby", "Lobby"},
	{"team-1", "Team 1"},
	{"team-2", "Team 2"},
	{"afk", "AFK"},
}

// ---- wire protocol -------------------------------------------------------

type inMsg struct {
	T        string          `json:"t"`
	Space    string          `json:"space,omitempty"`
	Room     string          `json:"room,omitempty"` // legacy alias for Space
	Name     string          `json:"name,omitempty"`
	Password string          `json:"password,omitempty"`
	Channel  string          `json:"channel,omitempty"`
	To       string          `json:"to,omitempty"`
	Data     json.RawMessage `json:"data,omitempty"`
	Muted    bool            `json:"muted,omitempty"`
	Deafened bool            `json:"deafened,omitempty"`
	Ptt      *bool           `json:"ptt,omitempty"`
	Away     *bool           `json:"away,omitempty"`
}

type peerInfo struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	Muted    bool   `json:"muted"`
	Deafened bool   `json:"deafened"`
	Ptt      bool   `json:"ptt"`
	Away     bool   `json:"away"`
}

type channelInfo struct {
	ID    string     `json:"id"`
	Name  string     `json:"name"`
	Peers []peerInfo `json:"peers"`
}

// ---- hub -----------------------------------------------------------------

// Hub owns every space. hub.mu guards all Space/Channel/Client-state fields;
// it is never held across network I/O (enqueue only touches a buffered chan).
type Hub struct {
	mu     sync.Mutex
	spaces map[string]*Space
	ice    *ICEProvider
}

type Space struct {
	name     string
	password string
	clients  map[string]*Client
	channels []*Channel // display order: defaults first, then custom in creation order
}

type Channel struct {
	id      string
	name    string
	members []*Client // entry order
}

type Client struct {
	id   string
	conn *websocket.Conn
	send chan []byte
	once sync.Once
	done chan struct{}

	// guarded by hub.mu
	space   *Space
	channel *Channel
	info    peerInfo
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

func mustJSON(v any) []byte {
	b, err := json.Marshal(v)
	if err != nil {
		panic(err)
	}
	return b
}

func (c *Client) enqueue(b []byte) {
	select {
	case <-c.done:
	case c.send <- b:
	default:
		// The client cannot keep up; drop it rather than block the space.
		c.close()
	}
}

func (c *Client) close() {
	c.once.Do(func() {
		close(c.done)
		_ = c.conn.CloseNow()
	})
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
		h.handle(ctx, c, m)
	}
}

// handle dispatches one decoded client message.
func (h *Hub) handle(ctx context.Context, c *Client, m inMsg) {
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
	case "ping":
		c.enqueue([]byte(`{"t":"pong"}`))
	}
	if err != nil {
		c.enqueue(mustJSON(map[string]string{"t": "error", "code": err.Error()}))
	}
}

func (c *Client) writeLoop(ctx context.Context) {
	t := time.NewTicker(pingInterval)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-c.done:
			return
		case b := <-c.send:
			wctx, cancel := context.WithTimeout(ctx, writeTimeout)
			err := c.conn.Write(wctx, websocket.MessageText, b)
			cancel()
			if err != nil {
				c.close()
				return
			}
		case <-t.C:
			pctx, cancel := context.WithTimeout(ctx, 10*time.Second)
			err := c.conn.Ping(pctx)
			cancel()
			if err != nil {
				c.close()
				return
			}
		}
	}
}

var (
	errBadRequest  = errors.New("bad_request")
	errPassword    = errors.New("bad_password")
	errSpaceFull   = errors.New("space_full")
	errChannelFull = errors.New("channel_full")
	errJoined      = errors.New("already_joined")
	errTooMany     = errors.New("too_many_channels")
)

func cleanName(s string) string {
	s = strings.TrimSpace(s)
	s = strings.Map(func(r rune) rune {
		if r < 32 || r == 127 {
			return -1
		}
		return r
	}, s)
	for utf8.RuneCountInString(s) > maxNameLen {
		_, size := utf8.DecodeLastRuneInString(s)
		s = s[:len(s)-size]
	}
	return strings.TrimSpace(s)
}

var slugRe = regexp.MustCompile(`[^a-z0-9]+`)

// channelSlug turns a display name into a url-safe channel id ("" if nothing usable is left).
func channelSlug(name string) string {
	s := strings.Trim(slugRe.ReplaceAllString(strings.ToLower(name), "-"), "-")
	if len(s) > 24 {
		s = strings.Trim(s[:24], "-")
	}
	return s
}

// ---- space helpers (hub.mu held) --------------------------------------------

func newSpace(name, password string) *Space {
	s := &Space{name: name, password: password, clients: map[string]*Client{}}
	for _, d := range defaultChannels {
		s.channels = append(s.channels, &Channel{id: d.id, name: d.name})
	}
	return s
}

func (s *Space) channel(id string) *Channel {
	for _, ch := range s.channels {
		if ch.id == id {
			return ch
		}
	}
	return nil
}

func (s *Space) channelByName(name string) *Channel {
	for _, ch := range s.channels {
		if strings.EqualFold(ch.name, name) {
			return ch
		}
	}
	return nil
}

func (s *Space) snapshot() []channelInfo {
	out := make([]channelInfo, 0, len(s.channels))
	for _, ch := range s.channels {
		peers := make([]peerInfo, 0, len(ch.members))
		for _, m := range ch.members {
			peers = append(peers, m.info)
		}
		out = append(out, channelInfo{ID: ch.id, Name: ch.name, Peers: peers})
	}
	return out
}

// broadcastSnapshot sends the full channel list to everyone in the space.
func (s *Space) broadcastSnapshot() {
	msg := mustJSON(map[string]any{"t": "space", "channels": s.snapshot()})
	for _, c := range s.clients {
		c.enqueue(msg)
	}
}

func (ch *Channel) remove(c *Client) {
	for i, m := range ch.members {
		if m == c {
			ch.members = append(ch.members[:i], ch.members[i+1:]...)
			return
		}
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
	c.info = peerInfo{ID: c.id, Name: name, Muted: m.Muted, Deafened: m.Deafened}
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

func (h *Hub) leave(c *Client) {
	h.mu.Lock()
	s := c.space
	if s == nil {
		h.mu.Unlock()
		return
	}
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

// enter moves c into ch (hub.mu held, capacity already checked) and tells everyone.
func (s *Space) enter(c *Client, ch *Channel) {
	c.channel.remove(c)
	ch.members = append(ch.members, c)
	c.channel = ch
	c.enqueue(mustJSON(map[string]string{"t": "moved", "channel": ch.id}))
	s.broadcastSnapshot()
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
	if len(s.channels) >= maxChannels {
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
