package main

import (
	"regexp"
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

// sendChat stores a message and shows it to the whole space, the sender included
// (so everyone sees the same order).
func (h *Hub) sendChat(c *Client, raw string) error {
	text := cleanLine(raw, maxChatLen)
	if text == "" {
		return nil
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
	s.chatSeq++
	m := chatMsg{T: "chat", ID: s.chatSeq, From: c.id, Name: c.info.Name, Text: text, At: now.UnixMilli()}
	if len(s.chat) >= maxChatHistory {
		s.chat = append(s.chat[:0], s.chat[1:]...)
	}
	s.chat = append(s.chat, m)
	b := mustJSON(m)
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
