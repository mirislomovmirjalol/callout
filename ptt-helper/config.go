package main

import (
	"encoding/json"
	"os"
	"path/filepath"
)

type Config struct {
	Key string `json:"key"`
}

// DefaultConfigPath is %APPDATA%\Callout\ptt.json on Windows.
func DefaultConfigPath() string {
	dir, err := os.UserConfigDir()
	if err != nil || dir == "" {
		return "ptt.json"
	}
	return filepath.Join(dir, "Callout", "ptt.json")
}

// LoadConfig never fails: a missing or broken file yields the default binding.
func LoadConfig(path string) Config {
	cfg := Config{Key: DefaultKey}
	b, err := os.ReadFile(path)
	if err != nil {
		return cfg
	}
	var got Config
	if json.Unmarshal(b, &got) == nil && got.Key != "" {
		cfg.Key = got.Key
	}
	return cfg
}

func SaveConfig(path string, cfg Config) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	b, _ := json.MarshalIndent(cfg, "", "  ")
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, b, 0o644); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}
