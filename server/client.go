package main

import (
	"context"
	"sync"
	"time"

	"github.com/coder/websocket"
)

const (
	sendBuffer   = 256
	pingInterval = 15 * time.Second
	writeTimeout = 5 * time.Second
)

// Client is one websocket connection.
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
	chat    bucket
	sounds  bucket

	// Phone deck (see deck.go), guarded by hub.mu. A PC has deckToken and phones;
	// a phone socket has owner and is not a room member.
	deckCode   string    // PC: the pairing code in the QR, "" when none
	deckExp    time.Time // PC: when it stops working
	deckTokens []string  // PC: one per paired phone
	deckOpens  bucket
	phones     []*Client // PC: phone sockets that are connected now
	owner      *Client   // phone: its PC
	deckTok    string    // phone: its token
	deckCmds   bucket
	levels     bucket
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
