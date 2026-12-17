package main

import (
	"strings"
)

// Space and Channel methods assume hub.mu is held.

const (
	maxPeersPerChannel = 10
	maxPeersPerSpace   = 40
	maxChannels        = 12
	maxNameLen         = 24
	maxChatLen         = 500
	maxChatHistory     = 50

	defaultChannel = "lobby"
)

// defaultChannels are created for every new space: the Lobby only. Anything else is made by somebody (create_channel).
var defaultChannels = []struct{ id, name string }{
	{"lobby", "Lobby"},
}

// glyphs are the look names a person can pick on join (same list as the account API and the Worker).
var glyphs = []string{"bolt", "moon", "flame", "leaf", "star", "crown", "ghost", "wave"}

// cleanGlyph returns g when it is one of the known glyph names, else "" (anything else is ignored).
func cleanGlyph(g string) string {
	for _, k := range glyphs {
		if g == k {
			return g
		}
	}
	return ""
}

type Space struct {
	name     string
	password string
	clients  map[string]*Client
	channels []*Channel // display order: the Lobby first, then made channels in creation order
	chat     []chatMsg  // the last maxChatHistory messages, oldest first
	chatSeq  uint64

	pairGuard bucket // every phone pairing attempt in this space takes from it
}

type Channel struct {
	id      string
	name    string
	members []*Client // entry order
}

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

// maxPersonColors is the length of the people palette in shared/tokens.json.
const maxPersonColors = 10

// pickColor gives the colour a person asked for when nobody in the space has it, else the lowest free one.
// Asking lets a device keep one colour in every space it joins.
func (s *Space) pickColor(want *int) int {
	if want != nil && *want >= 0 && *want < maxPersonColors {
		taken := false
		for _, c := range s.clients {
			if c.info.Color == *want {
				taken = true
				break
			}
		}
		if !taken {
			return *want
		}
	}
	return s.freeColor()
}

// freeColor returns the lowest color index nobody in the space has.
func (s *Space) freeColor() int {
	used := make(map[int]bool, len(s.clients))
	for _, c := range s.clients {
		used[c.info.Color] = true
	}
	for i := 0; ; i++ {
		if !used[i] {
			return i
		}
	}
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

// reclaimEmpty drops channels somebody made and nobody is in (never the Lobby) and reports whether any went.
// Used only at the channel limit, so a room never gets stuck full of empty channels.
func (s *Space) reclaimEmpty() bool {
	kept := s.channels[:0:0]
	for _, ch := range s.channels {
		if ch.id == defaultChannel || len(ch.members) > 0 {
			kept = append(kept, ch)
		}
	}
	changed := len(kept) != len(s.channels)
	s.channels = kept
	return changed
}

func (ch *Channel) remove(c *Client) {
	for i, m := range ch.members {
		if m == c {
			ch.members = append(ch.members[:i], ch.members[i+1:]...)
			return
		}
	}
}

// enter moves c into ch (hub.mu held, capacity already checked) and tells everyone.
func (s *Space) enter(c *Client, ch *Channel) {
	c.channel.remove(c)
	ch.members = append(ch.members, c)
	c.channel = ch
	c.enqueue(mustJSON(map[string]string{"t": "moved", "channel": ch.id}))
	s.broadcastSnapshot()
}
