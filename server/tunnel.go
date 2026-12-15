// Running cloudflared and printing the invite link.

package main

import (
	"bufio"
	"context"
	"fmt"
	"log"
	"os"
	"os/exec"
	"regexp"
	"strings"
)

var tunnelURLRe = regexp.MustCompile(`https://[a-z0-9-]+\.trycloudflare\.com`)

// runTunnel starts cloudflared. With TUNNEL_TOKEN set it runs your named
// tunnel (stable domain, PUBLIC_URL is printed); otherwise a free quick
// tunnel with a random https://*.trycloudflare.com address.
func runTunnel(ctx context.Context, addr string) {
	if _, err := exec.LookPath("cloudflared"); err != nil {
		fmt.Println("  cloudflared not found — install it with: brew install cloudflared")
		return
	}
	var cmd *exec.Cmd
	if tok := os.Getenv("TUNNEL_TOKEN"); tok != "" {
		cmd = exec.CommandContext(ctx, "cloudflared", "tunnel", "--no-autoupdate", "run", "--token", tok)
		if u := os.Getenv("PUBLIC_URL"); u != "" {
			printInvite(strings.TrimRight(u, "/"))
		}
	} else {
		cmd = exec.CommandContext(ctx, "cloudflared", "tunnel", "--no-autoupdate", "--url", "http://"+addr)
	}
	stderr, err := cmd.StderrPipe()
	if err != nil {
		log.Print(err)
		return
	}
	if err := cmd.Start(); err != nil {
		log.Printf("cloudflared: %v", err)
		return
	}
	sc := bufio.NewScanner(stderr)
	printed := false
	for sc.Scan() {
		line := sc.Text()
		if !printed {
			if u := tunnelURLRe.FindString(line); u != "" {
				printed = true
				printInvite(u)
			}
		}
		if os.Getenv("TUNNEL_DEBUG") != "" {
			fmt.Println("  [tunnel]", line)
		}
	}
	_ = cmd.Wait()
	if ctx.Err() == nil {
		fmt.Println("  Tunnel exited. Restart Callout to get a new link.")
	}
}

func printInvite(base string) {
	fmt.Printf("\n  ┌──────────────────────────────────────────────────────────────\n")
	fmt.Printf("  │  Share this link with your team:\n")
	fmt.Printf("  │  %s/r/squad\n", base)
	fmt.Printf("  │  (any space name works: %s/r/<name>)\n", base)
	fmt.Printf("  └──────────────────────────────────────────────────────────────\n\n")
}
