package main

import (
	"bufio"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func runWizard(t *testing.T, dir, input string) {
	old := reader
	defer func() { reader = old }()
	reader = bufio.NewReader(strings.NewReader(input + "sentinel\n"))
	install(dir)
	if line, _ := reader.ReadString('\n'); line != "sentinel\n" {
		t.Fatal("unexpected number of prompts")
	}
}

func content(t *testing.T, path string) string {
	t.Helper()
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

func TestUpgrade(t *testing.T) {
	for _, name := range []string{"opencode.json", "opencode.jsonc"} {
		t.Run(name, func(t *testing.T) {
			dir := t.TempDir()
			plugins := filepath.Join(dir, "plugins")
			js := filepath.Join(plugins, "9router-sync.js")
			if err := os.Mkdir(plugins, 0755); err != nil {
				t.Fatal(err)
			}
			const old = `const PROVIDER_ID = "Office$1";`
			if err := os.WriteFile(js, []byte(old), 0644); err != nil {
				t.Fatal(err)
			}
			path := filepath.Join(dir, name)
			cfg := "\ufeff// keep\n" + `{"providers":{"Office$1":{"models":{},"settings":{"baseURL":"{env:URL}","dashboardPassword":"test,}",},}},}`
			if err := os.WriteFile(path, []byte(cfg), 0600); err != nil {
				t.Fatal(err)
			}
			runWizard(t, dir, "n\n")
			if content(t, js) != old {
				t.Fatal("cancel wrote plugin")
			}
			runWizard(t, dir, "\n")
			if content(t, path) != cfg || content(t, js) == old || !strings.Contains(content(t, js), old) {
				t.Fatal("upgrade did not preserve settings")
			}
			for file, want := range map[string][]byte{"init.js": guiScript, "plugin.toml": guiManifest} {
				if content(t, filepath.Join(plugins, "ninerouter-quota", file)) != string(want) {
					t.Fatal(file)
				}
			}
			if name == "opencode.jsonc" {
				if _, err := os.Stat(filepath.Join(dir, "opencode.json")); !os.IsNotExist(err) {
					t.Fatal("shadow config")
				}
			}
		})
	}
}

func TestFreshInstall(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/models" || r.Header.Get("Authorization") != "Bearer test" {
			t.Error("unexpected request")
		}
		w.Write([]byte(`{"data":[]}`))
	}))
	defer server.Close()
	dir := t.TempDir()
	runWizard(t, dir, "\n"+server.URL+"/v1\ntest\n\n")
	var cfg struct {
		Providers map[string]struct{ Settings map[string]string }
	}
	if err := json.Unmarshal([]byte(content(t, filepath.Join(dir, "opencode.json"))), &cfg); err != nil {
		t.Fatal(err)
	}
	s := cfg.Providers["VPS"].Settings
	if s["apiKey"] != "test" || s["baseURL"] != server.URL+"/v1" {
		t.Fatal("wrong settings")
	}
	server.Close()
	runWizard(t, dir, "y\n")
}
