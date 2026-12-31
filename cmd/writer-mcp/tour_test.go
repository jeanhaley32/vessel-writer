package main

import (
	"context"
	"io"
	"net/http"
	"strings"
	"testing"
)

// What the model sends reaches the writer under the names the writer reads, and nothing it did not send is added.
func TestCodeTourSendsTheTourAsItWasGiven(t *testing.T) {
	var method, path string
	var got []byte
	c, srv := newClient(func(w http.ResponseWriter, r *http.Request) {
		method, path = r.Method, r.URL.Path
		got, _ = io.ReadAll(r.Body)
		w.Write([]byte(`{"ok":true,"id":"t1"}`))
	})
	defer srv.Close()
	_, out, err := codeTour(context.Background(), c, codeTourArgs{ID: "t1", Title: "Cache", Repo: "/srv/example", Base: "main",
		Stops: []tourStop{{Title: "Here", Note: "New.", File: "a.py", Lines: []int{1, 2}}}})
	if err != nil || out["id"] != "t1" {
		t.Fatalf("the tool failed: %v %v", err, out)
	}
	if method != "POST" || path != "/api/tour" {
		t.Fatalf("sent %s %s", method, path)
	}
	want := `{"id":"t1","title":"Cache","repo":"/srv/example","base":"main","stops":[{"title":"Here","note":"New.","file":"a.py","lines":[1,2]}]}`
	if string(got) != want {
		t.Fatalf("the writer was sent something else:\nwant %s\nhave %s", want, got)
	}
}

func TestCodeTourPassesOnWhatTheWriterFoundWrong(t *testing.T) {
	c, srv := newClient(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusUnprocessableEntity)
		w.Write([]byte(`{"detail":"the tour was not stored","problems":["stop 1 (Here): note is missing"]}`))
	})
	defer srv.Close()
	_, _, err := codeTour(context.Background(), c, codeTourArgs{ID: "t1"})
	if err == nil || !strings.Contains(err.Error(), "stop 1 (Here): note is missing") {
		t.Fatalf("the problems did not reach the model: %v", err)
	}
}

func TestCodeTourGoReplyAndGet(t *testing.T) {
	var asked []string
	c, srv := newClient(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		asked = append(asked, r.Method+" "+r.URL.Path+" "+string(body))
		w.Write([]byte(`{"ok":true}`))
	})
	defer srv.Close()
	ctx := context.Background()
	for _, err := range []error{
		third(codeTourGo(ctx, c, codeTourGoArgs{To: "next"})),
		third(codeTourGo(ctx, c, codeTourGoArgs{N: 3})),
		third(codeTourReply(ctx, c, codeTourReplyArgs{Tour: "t", N: 2, Text: "Because."})),
		third(codeTourGet(ctx, c)),
	} {
		if err != nil {
			t.Fatal(err)
		}
	}
	want := []string{`POST /api/tour/go {"to":"next"}`, `POST /api/tour/go {"n":3}`, `POST /api/tour/reply {"tour":"t","n":2,"text":"Because."}`, `GET /api/tour `}
	if strings.Join(asked, "\n") != strings.Join(want, "\n") {
		t.Fatalf("asked:\n%s", strings.Join(asked, "\n"))
	}
}

func TestCodeTourRefusesAnUnclearCallLocally(t *testing.T) {
	c := toolsOnDeadWriter(t)
	ctx := context.Background()
	for _, err := range []error{
		third(codeTourGo(ctx, c, codeTourGoArgs{})),
		third(codeTourGo(ctx, c, codeTourGoArgs{N: 1, To: "next"})),
		third(codeTourGo(ctx, c, codeTourGoArgs{To: "last"})),
		third(codeTourReply(ctx, c, codeTourReplyArgs{Text: "no stop"})),
	} {
		if err == nil || strings.Contains(err.Error(), "unreachable") {
			t.Fatalf("it should be refused before it is sent: %v", err)
		}
	}
}

func third[A, B any](_ A, _ B, err error) error { return err }
