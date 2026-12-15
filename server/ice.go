package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"os"
	"strings"
	"sync"
	"time"
)

// ICEServer mirrors the browser's RTCIceServer dictionary.
type ICEServer struct {
	URLs       any    `json:"urls"`
	Username   string `json:"username,omitempty"`
	Credential string `json:"credential,omitempty"`
}

// ICEProvider hands out the STUN/TURN servers each browser should use.
//
// STUN is always included and is enough for most home connections.
// A TURN relay is only needed when both sides sit behind strict NATs
// (some game clubs, mobile CGNAT). Configure one of:
//
//	CF_TURN_KEY_ID + CF_TURN_API_TOKEN   Cloudflare Realtime TURN (short-lived creds)
//	TURN_URLS + TURN_USERNAME + TURN_CREDENTIAL   any static TURN server
type ICEProvider struct {
	static []ICEServer

	cfKeyID, cfToken string
	mu               sync.Mutex
	cfCached         []ICEServer
	cfExpires        time.Time
}

func NewICEProviderFromEnv() *ICEProvider {
	p := &ICEProvider{
		static: []ICEServer{{URLs: []string{
			"stun:stun.cloudflare.com:3478",
			"stun:stun.l.google.com:19302",
		}}},
		cfKeyID: os.Getenv("CF_TURN_KEY_ID"),
		cfToken: os.Getenv("CF_TURN_API_TOKEN"),
	}
	if urls := strings.TrimSpace(os.Getenv("TURN_URLS")); urls != "" {
		var list []string
		for _, u := range strings.Split(urls, ",") {
			if u = strings.TrimSpace(u); u != "" {
				list = append(list, u)
			}
		}
		p.static = append(p.static, ICEServer{
			URLs:       list,
			Username:   os.Getenv("TURN_USERNAME"),
			Credential: os.Getenv("TURN_CREDENTIAL"),
		})
	}
	return p
}

func (p *ICEProvider) Describe() string {
	switch {
	case p.cfKeyID != "" && p.cfToken != "":
		return "STUN + Cloudflare TURN relay"
	case len(p.static) > 1:
		return "STUN + custom TURN relay"
	default:
		return "STUN only (no relay configured)"
	}
}

func (p *ICEProvider) Get(ctx context.Context) []ICEServer {
	out := append([]ICEServer(nil), p.static...)
	if p.cfKeyID == "" || p.cfToken == "" {
		return out
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	if time.Now().Before(p.cfExpires) {
		return append(out, p.cfCached...)
	}
	servers, err := p.fetchCloudflare(ctx)
	if err != nil {
		log.Printf("cloudflare turn: %v", err)
		return append(out, p.cfCached...) // stale is better than none
	}
	p.cfCached = servers
	p.cfExpires = time.Now().Add(12 * time.Hour) // creds live 24h
	return append(out, servers...)
}

func (p *ICEProvider) fetchCloudflare(ctx context.Context) ([]ICEServer, error) {
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	url := fmt.Sprintf("https://rtc.live.cloudflare.com/v1/turn/keys/%s/credentials/generate-ice-servers", p.cfKeyID)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, url, bytes.NewReader([]byte(`{"ttl":86400}`)))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+p.cfToken)
	req.Header.Set("Content-Type", "application/json")
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	if res.StatusCode/100 != 2 {
		return nil, fmt.Errorf("status %s", res.Status)
	}
	var body struct {
		ICEServers json.RawMessage `json:"iceServers"`
	}
	if err := json.NewDecoder(res.Body).Decode(&body); err != nil {
		return nil, err
	}
	var raw []struct {
		URLs       []string `json:"urls"`
		Username   string   `json:"username"`
		Credential string   `json:"credential"`
	}
	if err := json.Unmarshal(body.ICEServers, &raw); err != nil {
		// Older endpoint shape: a single object.
		var one struct {
			URLs       []string `json:"urls"`
			Username   string   `json:"username"`
			Credential string   `json:"credential"`
		}
		if err2 := json.Unmarshal(body.ICEServers, &one); err2 != nil {
			return nil, err
		}
		raw = append(raw, one)
	}
	var out []ICEServer
	for _, s := range raw {
		var urls []string
		for _, u := range s.URLs {
			// Browsers time out on port 53; Cloudflare recommends filtering it.
			if !strings.Contains(u, ":53?") && !strings.HasSuffix(u, ":53") {
				urls = append(urls, u)
			}
		}
		if len(urls) > 0 && s.Username != "" { // skip the STUN entry, we have our own
			out = append(out, ICEServer{URLs: urls, Username: s.Username, Credential: s.Credential})
		}
	}
	return out, nil
}
