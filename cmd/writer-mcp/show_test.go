package main

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// sentBy runs the call against a stand-in writer and returns what was sent to it.
func sentBy(t *testing.T, in showArgs) map[string]any {
	t.Helper()
	var sent map[string]any
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "POST" || r.URL.Path != "/api/show" {
			t.Errorf("asked %s %s", r.Method, r.URL.Path)
		}
		body, _ := io.ReadAll(r.Body)
		if err := json.Unmarshal(body, &sent); err != nil {
			t.Error(err)
		}
		io.WriteString(w, `{"ok": true}`)
	}))
	defer server.Close()
	if _, _, err := showDoc(context.Background(), &Client{base: server.URL, httpc: server.Client()}, in); err != nil {
		t.Fatal(err)
	}
	return sent
}

func TestDocShowSendsThePassagesInOrder(t *testing.T) {
	sent := sentBy(t, showArgs{Path: "/notes/plan.md", Passages: []showPassage{{Quote: "one", Note: "first"}, {Quote: "two", Occurrence: 2}}})
	got, err := json.Marshal(sent)
	if err != nil {
		t.Fatal(err)
	}
	want := `{"passages":[{"note":"first","quote":"one"},{"occurrence":2,"quote":"two"}],"path":"notes/plan.md"}`
	if string(got) != want {
		t.Errorf("sent %s, want %s", got, want)
	}
}

func TestDocShowHandsOnWhatCameOfIt(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		io.WriteString(w, `{"ok": true, "shown": null, "reason": "no answer", "pages": 1, "answered": 0}`)
	}))
	defer server.Close()
	_, out, err := showDoc(context.Background(), &Client{base: server.URL, httpc: server.Client()}, showArgs{Path: "a.md"})
	if err != nil {
		t.Fatal(err)
	}
	if shown, there := out["shown"]; !there || shown != nil || out["reason"] != "no answer" {
		t.Errorf("answered %v", out)
	}
}

func TestDocShowClearNeedsNoPath(t *testing.T) {
	sent := sentBy(t, showArgs{Clear: true})
	if len(sent) != 1 || sent["clear"] != true {
		t.Errorf("sent %v", sent)
	}
}

func TestDocShowCanShowTheMorningPage(t *testing.T) {
	sent := sentBy(t, showArgs{Morning: true, Date: "2026-12-29", Row: "disk"})
	if len(sent) != 3 || sent["morning"] != true || sent["date"] != "2026-12-29" || sent["row"] != "disk" {
		t.Errorf("sent %v", sent)
	}
}

func TestDocShowRefusesWhatCannotBeShownWithoutAsking(t *testing.T) {
	c := toolsOnDeadWriter(t)
	for name, in := range map[string]showArgs{
		"no path":        {Heading: "Plan"},
		"too many":       {Path: "a.md", Passages: make([]showPassage, 9)},
		"an empty quote": {Path: "a.md", Passages: []showPassage{{Quote: " "}}},
		"both":           {Morning: true, Path: "a.md"},
		"a row alone":    {Path: "a.md", Row: "disk"},
		"clear and more": {Clear: true, Quote: "a"},
	} {
		_, _, err := showDoc(context.Background(), c, in)
		if err == nil || strings.Contains(err.Error(), "unreachable") {
			t.Errorf("%s: %v", name, err)
		}
	}
}
