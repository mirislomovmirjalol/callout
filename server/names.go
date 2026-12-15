package main

import (
	"regexp"
	"strings"
	"unicode/utf8"
)

var spaceRe = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,39}$`)

func cleanName(s string) string { return cleanLine(s, maxNameLen) }

// cleanLine trims s, drops control and text-direction override characters, and cuts it to max runes.
func cleanLine(s string, max int) string {
	s = strings.Map(func(r rune) rune {
		switch {
		case r == '\n' || r == '\t':
			return ' '
		case r < 32 || (r >= 127 && r < 160), r >= 0x202a && r <= 0x202e, r >= 0x2066 && r <= 0x2069:
			return -1
		}
		return r
	}, strings.ToValidUTF8(s, ""))
	s = strings.TrimSpace(s)
	if utf8.RuneCountInString(s) > max {
		s = strings.TrimSpace(string([]rune(s)[:max]))
	}
	return s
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
