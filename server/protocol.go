package main

import (
	"encoding/json"
	"errors"
)

// Messages exchanged with the browser. Mirrored by web/src/lib/protocol.ts.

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
	Color    *int            `json:"color,omitempty"` // join: the colour this person would like, used when free
	Glyph    string          `json:"glyph,omitempty"` // join: the glyph this person picked (one of glyphs)
	Text     string          `json:"text,omitempty"`
	Sound    string          `json:"sound,omitempty"`
	Action   string          `json:"action,omitempty"` // deck_cmd
	Args     json.RawMessage `json:"args,omitempty"`   // deck_cmd
	Tokens   []string        `json:"tokens,omitempty"` // deck_restore
}

type peerInfo struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	Muted    bool   `json:"muted"`
	Deafened bool   `json:"deafened"`
	Ptt      bool   `json:"ptt"`
	Away     bool   `json:"away"`
	Color    int    `json:"color"`           // teammate color index, lowest one free in the space
	Glyph    string `json:"glyph,omitempty"` // the glyph chosen on join, if any
}

type channelInfo struct {
	ID    string     `json:"id"`
	Name  string     `json:"name"`
	Peers []peerInfo `json:"peers"`
}

// chatMsg is one text message. Chat is per space, so everyone sees it in every channel.
type chatMsg struct {
	T    string `json:"t"`
	ID   uint64 `json:"id"` // grows by one per message in a space
	From string `json:"from"`
	Name string `json:"name"`
	Text string `json:"text"`
	At   int64  `json:"at"` // unix ms, server clock
}

// Error codes sent to the client as {"t":"error","code":...}.
var (
	errBadRequest  = errors.New("bad_request")
	errPassword    = errors.New("bad_password")
	errSpaceFull   = errors.New("space_full")
	errChannelFull = errors.New("channel_full")
	errJoined      = errors.New("already_joined")
	errTooMany     = errors.New("too_many_channels")
	errSlowDown    = errors.New("slow_down")
	errDeckExpired = errors.New("deck_expired") // phone: pairing code unknown, used or too old
	errDeckInvalid = errors.New("deck_invalid") // phone: token unknown, revoked or its PC is gone
	errDeckFull    = errors.New("deck_full")    // phone: this PC already has two phones
)

func mustJSON(v any) []byte {
	b, err := json.Marshal(v)
	if err != nil {
		panic(err)
	}
	return b
}
