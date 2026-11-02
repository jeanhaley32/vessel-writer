package main

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"testing"
)

func TestPanelOpsAreRefusedLocallyWhenCertainlyWrong(t *testing.T) {
	for name, ops := range map[string][]lessonPanelOp{
		"no id":            {{Widget: "list"}},
		"unknown widget":   {{ID: "a", Widget: "radar"}},
		"html without it":  {{ID: "a", Widget: "html"}},
		"shell without it": {{ID: "a", Widget: "shell"}},
		"empty append":     {{ID: "a", Op: "append"}},
		"unknown op":       {{ID: "a", Op: "explode"}},
	} {
		if err := checkPanelOps(ops); err == nil {
			t.Errorf("%s: accepted", name)
		}
	}
	ok := []lessonPanelOp{
		{ID: "inv", Widget: "list", Data: []string{"rope"}},
		{ID: "inv", Op: "append", Items: []any{"lamp"}},
		{ID: "inv", Op: "patch", Badge: "2"},
		{ID: "deck", Widget: "shell", Shell: &lessonShell{Container: "lesson-x"}},
		{ID: "inv", Op: "remove"},
	}
	if err := checkPanelOps(ok); err != nil {
		t.Errorf("a good batch was refused: %v", err)
	}
}

func TestAPanelOpEncodesOnlyTheFieldsGiven(t *testing.T) {
	var got map[string]any
	c, srv := newClient(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/lessons/panels" {
			t.Fatalf("called %s", r.URL.Path)
		}
		raw, _ := io.ReadAll(r.Body)
		_ = json.Unmarshal(raw, &got)
		_, _ = w.Write([]byte(`{"ok":true}`))
	})
	t.Cleanup(srv.Close)
	body := map[string]any{"ops": []lessonPanelOp{{ID: "inv", Op: "patch", Badge: "3/5"}}}
	var out map[string]any
	if err := c.do(context.Background(), "POST", "/api/lessons/panels", body, &out); err != nil {
		t.Fatal(err)
	}
	op := got["ops"].([]any)[0].(map[string]any)
	want := map[string]bool{"id": true, "op": true, "badge": true}
	for k := range op {
		if !want[k] {
			t.Errorf("unset field %q went out on the wire", k)
		}
	}
	if len(op) != len(want) {
		t.Errorf("sent %v, want exactly id, op and badge", op)
	}
}
