package main

import (
	"encoding/json"
	"regexp"
	"slices"
	"time"
)

// bucket is a token bucket: up to burst messages at once, refilled at one per every.
// The zero value is a full bucket. Guarded by hub.mu.
type bucket struct {
	used float64
	last time.Time
}

func (b *bucket) take(now time.Time, burst float64, every time.Duration) bool {
	b.used = max(0, b.used-float64(now.Sub(b.last))/float64(every))
	b.last = now
	if b.used+1 > burst {
		return false
	}
	b.used++
	return true
}

const (
	pollTime  = 15 * time.Second
	pollGrace = 1500 * time.Millisecond // a vote sent just before the end still counts
)

var (
	cidRe     = regexp.MustCompile(`^[A-Za-z0-9-]{1,36}$`)
	chatWords = []string{"ns", "nt", "gg", "wp", "ty", "clutch"}
)

func rawString(raw json.RawMessage) string {
	var s string
	_ = json.Unmarshal(raw, &s)
	return s
}

// cleanCid is the client's message id, or "" when it sent none or something else.
func cleanCid(raw json.RawMessage) string {
	if s := rawString(raw); cidRe.MatchString(s) {
		return s
	}
	return ""
}

// wire is a stored message as sent now: a poll says how long it has left (clients' clocks do not agree with ours).
func wire(m chatMsg, now time.Time) chatMsg {
	if m.Kind == "poll" && m.D != nil {
		d := *m.D
		d.Left = max(0, d.Until-now.UnixMilli())
		m.D = &d
	}
	return m
}

// chatKind checks a kind and its payload and builds what is stored. The server never picks a result.
// Called with h.mu held.
func chatKind(s *Space, kind string, raw json.RawMessage, now time.Time) (*chatData, error) {
	var in struct {
		To   string `json:"to"`
		Word string `json:"word"`
		Side string `json:"side"`
		Secs int    `json:"secs"`
	}
	if len(raw) > 256 || (len(raw) > 0 && json.Unmarshal(raw, &in) != nil) {
		return nil, errBadRequest
	}
	person := func(d *chatData) error {
		p := s.clients[in.To]
		if p == nil {
			return errBadRequest
		}
		color := p.info.Color
		d.To, d.ToName, d.ToColor = p.id, p.info.Name, &color
		return nil
	}
	switch kind {
	case "":
		return nil, nil
	case "word":
		d := &chatData{Word: in.Word}
		if !slices.Contains(chatWords, in.Word) {
			return nil, errBadRequest
		}
		return d, person(d)
	case "pick":
		d := &chatData{}
		return d, person(d)
	case "coin":
		if in.Side != "CT" && in.Side != "T" {
			return nil, errBadRequest
		}
		return &chatData{Side: in.Side}, nil
	case "replay":
		if in.Secs < 1 || in.Secs > 10 {
			return nil, errBadRequest
		}
		return &chatData{Secs: in.Secs}, nil
	case "poll":
		// One poll at a time.
		for _, m := range s.chat {
			if m.Kind == "poll" && m.D != nil && m.D.Until > now.UnixMilli() {
				return nil, errSlowDown
			}
		}
		return &chatData{Votes: [][]voter{{}, {}}, Until: now.Add(pollTime).UnixMilli()}, nil
	}
	return nil, errBadRequest
}

// sendChat stores a message and shows it to the whole space, the sender included
// (so everyone sees the same order).
func (h *Hub) sendChat(c *Client, in inMsg) error {
	text := cleanLine(in.Text, maxChatLen)
	if text == "" {
		return nil
	}
	cid, kind := cleanCid(in.Cid), rawString(in.Kind)
	if len(in.Kind) > 0 && kind == "" {
		return errBadRequest
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	s := c.space
	if s == nil {
		return errBadRequest
	}
	now := time.Now()
	if !c.chat.take(now, 6, time.Second) {
		return errSlowDown
	}
	// A retry of a message that did arrive: tell the sender again, store nothing.
	if cid != "" {
		for _, m := range s.chat {
			if m.Cid == cid && m.Name == c.info.Name {
				c.enqueue(mustJSON(wire(m, now)))
				return nil
			}
		}
	}
	d, err := chatKind(s, kind, in.D, now)
	if err != nil {
		return err
	}
	s.chatSeq++
	m := chatMsg{T: "chat", ID: s.chatSeq, From: c.id, Name: c.info.Name, Text: text, At: now.UnixMilli(), Cid: cid, Kind: kind, D: d}
	if len(s.chat) >= maxChatHistory {
		s.chat = append(s.chat[:0], s.chat[1:]...)
	}
	s.chat = append(s.chat, m)
	b := mustJSON(wire(m, now))
	for _, p := range s.clients {
		p.enqueue(b)
	}
	return nil
}

// vote puts the sender on one side of an open poll (one vote each, and it can be changed).
func (h *Hub) vote(c *Client, raw json.RawMessage) error {
	var in struct {
		Poll   uint64 `json:"poll"`
		Option *int   `json:"option"`
	}
	if len(raw) > 256 || json.Unmarshal(raw, &in) != nil || in.Option == nil || *in.Option < 0 || *in.Option > 1 {
		return errBadRequest
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	s := c.space
	if s == nil {
		return errBadRequest
	}
	now := time.Now()
	i := slices.IndexFunc(s.chat, func(m chatMsg) bool { return m.ID == in.Poll && m.Kind == "poll" })
	if i < 0 || s.chat[i].D == nil || now.UnixMilli() > s.chat[i].D.Until+pollGrace.Milliseconds() {
		return nil // closed or gone
	}
	if !c.chat.take(now, 6, time.Second) {
		return errSlowDown
	}
	d := s.chat[i].D
	for o := range d.Votes {
		d.Votes[o] = slices.DeleteFunc(d.Votes[o], func(v voter) bool {
			// Somebody who reconnected has a new id: their old vote goes.
			return v.ID == c.id || (v.Name == c.info.Name && s.clients[v.ID] == nil)
		})
	}
	d.Votes[*in.Option] = append(d.Votes[*in.Option], voter{ID: c.id, Name: c.info.Name, Color: c.info.Color})
	b := mustJSON(map[string]any{"t": "poll", "id": in.Poll, "votes": d.Votes, "left": max(0, d.Until-now.UnixMilli())})
	for _, p := range s.clients {
		p.enqueue(b)
	}
	return nil
}

var soundRe = regexp.MustCompile(`^[a-z0-9-]{1,24}$`)

// playSound tells everyone in the sender's channel to play a built-in soundboard clip.
// The clips ship with the apps, so only the name travels.
func (h *Hub) playSound(c *Client, sound string) error {
	if !soundRe.MatchString(sound) {
		return errBadRequest
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	if c.space == nil {
		return errBadRequest
	}
	if !c.sounds.take(time.Now(), 3, 2*time.Second) {
		return errSlowDown
	}
	b := mustJSON(map[string]string{"t": "sound", "from": c.id, "sound": sound})
	for _, p := range c.channel.members {
		p.enqueue(b)
	}
	return nil
}
