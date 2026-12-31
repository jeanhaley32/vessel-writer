package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestActionToolsAskForWhatTheySay(t *testing.T) {
	var asked []string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body map[string]any
		_ = json.NewDecoder(r.Body).Decode(&body)
		sent, _ := json.Marshal(body)
		asked = append(asked, r.Method+" "+r.URL.String()+" "+string(sent))
		_, _ = w.Write([]byte(`{}`))
	}))
	defer srv.Close()
	c, ctx := &Client{base: srv.URL, httpc: srv.Client()}, context.Background()
	_, _, _ = actionTemplate(ctx, c)
	_, _, _ = actionList(ctx, c, actionOneArgs{})
	_, _, _ = actionList(ctx, c, actionOneArgs{ID: "lab/a&b"})
	_, _, _ = actionRuns(ctx, c, actionRunsArgs{Path: "a b.md"})
	if _, _, err := actionPropose(ctx, c, actionProposeArgs{ID: "lab/a", Settings: map[string]any{"title": "A"}, Script: "true"}); err != nil {
		t.Fatal(err)
	}
	if _, _, err := actionPropose(ctx, c, actionProposeArgs{ID: "lab/a", Script: "true"}); err == nil {
		t.Error("without settings it must be refused here")
	}
	want := []string{
		"GET /api/actions/template null", "GET /api/actions null", "GET /api/actions/one?id=lab%2Fa%26b null", "GET /api/actions/runs?doc=a+b.md null",
		`POST /api/actions/propose {"action_json":"{\n  \"title\": \"A\"\n}\n","id":"lab/a","script":"true"}`,
	}
	if got := strings.Join(asked, "\n"); got != strings.Join(want, "\n") {
		t.Errorf("asked:\n%s", got)
	}
}
