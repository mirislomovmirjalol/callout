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

// Error codes sent to the client as {"t":"error","code":...}.
var (
	errBadRequest  = errors.New("bad_request")
	errPassword    = errors.New("bad_password")
	errSpaceFull   = errors.New("space_full")
	errChannelFull = errors.New("channel_full")
	errJoined      = errors.New("already_joined")
	errTooMany     = errors.New("too_many_channels")
)

func mustJSON(v any) []byte {
	b, err := json.Marshal(v)
	if err != nil {
		panic(err)
	}
	return b
}
