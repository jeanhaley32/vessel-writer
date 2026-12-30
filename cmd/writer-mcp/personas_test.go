package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

func TestTheKeyComesFromAFileOrTheEnvironmentAndNeverSilentlyFromNowhere(t *testing.T) {
	t.Setenv("WRITER_KEY", "")
	t.Setenv("WRITER_KEY_FILE", "")
	if key, err := loadKey(""); key != "" || err != nil {
		t.Errorf("none asked for: got %q, %v", key, err)
	}
	file := filepath.Join(t.TempDir(), "key")
	if _, err := loadKey(file); err == nil {
		t.Error("a key file that is not there must be an error")
	}
	if err := os.WriteFile(file, []byte(" \n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := loadKey(file); err == nil {
		t.Error("an empty key file must be an error")
	}
	if err := os.WriteFile(file, []byte("vwp_example\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if key, err := loadKey(file); key != "vwp_example" || err != nil {
		t.Errorf("got %q, %v", key, err)
	}
	t.Setenv("WRITER_KEY_FILE", file)
	if key, _ := loadKey(""); key != "vwp_example" {
		t.Errorf("WRITER_KEY_FILE: got %q", key)
	}
}

func TestSignInSaysWhenThereIsNoKeyAndTheKeyGoesWithEveryRequest(t *testing.T) {
	var asked []string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		asked = append(asked, r.Method+" "+r.URL.String()+" "+r.Header.Get("Authorization"))
		out := map[string]any{"role": "assistant", "name": "Helper"}
		if r.Header.Get("Authorization") != "" {
			out = map[string]any{"role": "assistant", "name": "Ada", "id": "a1", "waiting": 2}
		}
		_ = json.NewEncoder(w).Encode(out)
	}))
	defer srv.Close()
	ctx := context.Background()
	_, out, err := signIn(ctx, &Client{base: srv.URL, httpc: srv.Client()})
	if err != nil || out["note"] == nil {
		t.Errorf("without a key: %v, %v", out, err)
	}
	c := &Client{base: srv.URL, token: "vwp_example", httpc: srv.Client()}
	if _, out, err = signIn(ctx, c); err != nil || out["name"] != "Ada" || out["note"] != nil {
		t.Errorf("with one: %v, %v", out, err)
	}
	if _, _, err = inboxList(ctx, c, inboxArgs{Wait: 99}); err == nil {
		t.Error("a wait longer than the client's own must be refused")
	}
	if _, _, err = inboxList(ctx, c, inboxArgs{Wait: 5}); err != nil {
		t.Error(err)
	}
	if last := asked[len(asked)-1]; last != "GET /api/inbox?wait=5 Bearer vwp_example" {
		t.Errorf("asked %q", last)
	}
}
