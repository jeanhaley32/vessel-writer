package main

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"testing"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

// An invented morning with every field, as a model would send it.
const sentMorning = `{"date":"2026-12-29","summary":"Quiet.","generated":"2026-12-29T08:00:00Z",
"sources":[{"id":"calendar","name":"Calendar","ok":true,"checked":"2026-12-29T08:00:00Z"},{"id":"email","name":"Email","ok":false,"note":"signed out"}],
"needs":[{"id":"disk","what":"Free disk","why":"Fills by noon.","source":"calendar","due":"Today","urgent":true,"link":"doc:plans/disk.md","private":true}],
"calendar":[{"id":"event-1","title":"Stand-up","start":"2026-12-29T09:30:00Z","end":"2026-12-29T09:45:00Z","prep":"Say so.","optional":true,"link":"https://example.com/c","private":true}],
"alerts":{"from":"2026-12-28T08:00:00Z","to":"2026-12-29T08:00:00Z","items":[{"id":"a","name":"Disk","severity":"critical","fired":[["2026-12-29T03:00:00Z",null]],"note":"Rising.","week":2,"link":"https://example.com/a","private":true}]},
"waiting":[{"id":"message-1","from":"Ada","where":"email","asks":"The date?","since":"2026-12-28T15:00:00Z","link":"mailto:ada@example.com","private":true}],
"handed":[{"id":"form","who":"Bo","what":"The form.","since":"2026-12-28T09:00:00Z","expected":"Thursday","link":"https://example.com/f","private":true}],
"prs":[{"id":"pr-1","title":"Cache","group":"comments","status":"2 comments","next":"Answer them","who":"You","since":"2026-12-28T09:00:00Z","repo":"example/widgets","number":12,"link":"https://example.com/p/12","need":"disk","private":true},
{"id":"pr-2","title":"Pair","group":"draft","status":"Unfinished","next":"Finish","prs":[{"repo":"example/gears","number":1,"link":"https://example.com/g/1"},{"repo":"example/levers","number":2,"link":"https://example.com/l/2"}]}],
"tickets":{"changed":[{"id":"T-1","title":"Move","change":"In review.","link":"slack://channel","private":true}],"stuck":[{"id":"T-2","title":"Secrets","days":9,"why":"Access.","link":"https://example.com/t","private":true}]}}`

// What the model sends reaches the writer unchanged: a field the types left out would vanish on the way, and the
// writer would refuse the morning or draw less than was meant.
func TestMorningPutSendsTheMorningAsItWasGiven(t *testing.T) {
	var method, path string
	var got []byte
	c, srv := newClient(func(w http.ResponseWriter, r *http.Request) {
		method, path = r.Method, r.URL.Path
		got, _ = io.ReadAll(r.Body)
		w.Write([]byte(`{"ok":true,"date":"2026-12-29","carried":[],"unanswered":[]}`))
	})
	defer srv.Close()

	ctx := context.Background()
	server := mcp.NewServer(&mcp.Implementation{Name: "writer", Version: "test"}, nil)
	registerTools(server, c, &Snapshotter{})
	near, far := mcp.NewInMemoryTransports()
	if _, err := server.Connect(ctx, near, nil); err != nil {
		t.Fatal(err)
	}
	session, err := mcp.NewClient(&mcp.Implementation{Name: "model", Version: "test"}, nil).Connect(ctx, far, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer session.Close()

	var sent map[string]any
	if err := json.Unmarshal([]byte(sentMorning), &sent); err != nil {
		t.Fatal(err)
	}
	res, err := session.CallTool(ctx, &mcp.CallToolParams{Name: "morning_put", Arguments: map[string]any{"morning": sent}})
	if err != nil || res.IsError {
		t.Fatalf("the tool failed: %v %+v", err, res.Content)
	}
	if method != "PUT" || path != "/api/morning/2026-12-29" {
		t.Fatalf("sent %s %s", method, path)
	}
	var arrived map[string]any
	if err := json.Unmarshal(got, &arrived); err != nil {
		t.Fatal(err)
	}
	want, _ := json.Marshal(sent)
	have, _ := json.Marshal(arrived)
	if string(want) != string(have) {
		t.Fatalf("the writer was sent something else:\nwant %s\nhave %s", want, have)
	}
}

func TestMorningPutPassesOnWhatTheWriterFoundWrong(t *testing.T) {
	c, srv := newClient(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusUnprocessableEntity)
		w.Write([]byte(`{"detail":"the morning was not stored","problems":["needs 1 (disk): why is missing"]}`))
	})
	defer srv.Close()
	_, _, err := morningPut(context.Background(), c, morningPutArgs{Morning: morning{Date: "2026-12-29"}})
	if err == nil || !strings.Contains(err.Error(), "needs 1 (disk): why is missing") {
		t.Fatalf("the problems did not reach the model: %v", err)
	}
}

func TestMorningGetLooksAnItemUpByItsNumber(t *testing.T) {
	var asked string
	c, srv := newClient(func(w http.ResponseWriter, r *http.Request) {
		asked = r.URL.Path
		w.Write([]byte(`{"number":47,"where":"archive"}`))
	})
	defer srv.Close()
	_, out, err := morningGet(context.Background(), c, morningGetArgs{Number: 47})
	if err != nil || asked != "/api/morning/item/47" || out["where"] != "archive" {
		t.Fatalf("asked %q, got %v, %v", asked, out, err)
	}
}

func TestMorningGetAsksForTheDayOrTheLatest(t *testing.T) {
	var paths []string
	c, srv := newClient(func(w http.ResponseWriter, r *http.Request) {
		paths = append(paths, r.Method+" "+r.URL.RequestURI())
		w.Write([]byte(`{"date":"2026-12-29"}`))
	})
	defer srv.Close()
	for _, date := range []string{"", "2026-12-29"} {
		if _, _, err := morningGet(context.Background(), c, morningGetArgs{Date: date}); err != nil {
			t.Fatal(err)
		}
	}
	if strings.Join(paths, ",") != "GET /api/morning/latest?all=1,GET /api/morning/2026-12-29?all=1" {
		t.Fatalf("asked %v", paths)
	}
}

func TestMorningReplyPosts(t *testing.T) {
	var body []byte
	c, srv := newClient(func(w http.ResponseWriter, r *http.Request) {
		body, _ = io.ReadAll(r.Body)
		w.Write([]byte(`{"ok":true,"id":"r1","date":"2026-12-30"}`))
	})
	defer srv.Close()
	for _, tc := range []struct {
		in   morningReplyArgs
		want string
	}{
		// the arguments there were before there were conversations, and nothing added to them
		{morningReplyArgs{Date: "2026-12-29", ID: "disk", Note: "n1", Text: "Done."}, `{"id":"disk","text":"Done.","date":"2026-12-29","note":"n1"}`},
		{morningReplyArgs{Part: "alerts", ID: "a1", Text: "Fixed.", Handled: true}, `{"part":"alerts","id":"a1","text":"Fixed.","handled":true}`},
		{morningReplyArgs{Part: "prs", ID: "pr-1", Text: "Answered."}, `{"part":"prs","id":"pr-1","text":"Answered."}`},
	} {
		_, out, err := morningReply(context.Background(), c, tc.in)
		if err != nil || out.ID != "r1" || out.Date != "2026-12-30" {
			t.Fatalf("%v %+v", err, out)
		}
		if string(body) != tc.want {
			t.Fatalf("posted %s, want %s", body, tc.want)
		}
	}
}

func TestMorningThreeSuggestAndLinkPost(t *testing.T) {
	var got string
	c, srv := newClient(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		got = r.URL.Path + " " + string(body)
		w.Write([]byte(`{"ok":true}`))
	})
	defer srv.Close()
	ctx, empty := context.Background(), ""
	morningThree(ctx, c, morningThreeArgs{ID: "disk", Next: &empty})
	if got != `/api/morning/three {"id":"disk","next":""}` {
		t.Errorf("sent %s", got)
	}
	morningSuggest(ctx, c, morningSuggestArgs{IDs: []morningSuggestion{{ID: "disk", Why: "It blocks two."}}})
	if got != `/api/morning/suggest {"ids":[{"id":"disk","why":"It blocks two."}]}` {
		t.Errorf("sent %s", got)
	}
	morningSuggest(ctx, c, morningSuggestArgs{})
	if got != `/api/morning/suggest {"ids":[]}` {
		t.Errorf("sent %s", got)
	}
	morningLink(ctx, c, morningLinkArgs{Name: "The app", Link: "/some-app/start"})
	if got != `/api/morning/link {"name":"The app","link":"/some-app/start"}` {
		t.Errorf("sent %s", got)
	}
	if _, _, err := morningThree(ctx, c, morningThreeArgs{ID: "disk"}); err == nil {
		t.Error("nothing to change was sent")
	}
}

func TestMorningToolsRefuseLocally(t *testing.T) {
	c := toolsOnDeadWriter(t)
	ctx := context.Background()
	for _, date := range []string{"", "../doc", "2026-12-29/x", "today"} {
		if _, _, err := morningPut(ctx, c, morningPutArgs{Morning: morning{Date: date}}); err == nil {
			t.Errorf("put with date %q was sent", date)
		}
		if date == "" {
			continue // a reply may leave the day out
		}
		if _, _, err := morningReply(ctx, c, morningReplyArgs{Date: date, ID: "a", Text: "c"}); err == nil {
			t.Errorf("reply with date %q was sent", date)
		}
	}
	for _, date := range []string{"../doc", "latest?x=1"} {
		if _, _, err := morningGet(ctx, c, morningGetArgs{Date: date}); err == nil {
			t.Errorf("get with date %q was sent", date)
		}
	}
	for _, in := range []morningReplyArgs{{ID: "a"}, {Text: "c"}, {Part: "sources", ID: "a", Text: "c"}} {
		if _, _, err := morningReply(ctx, c, in); err == nil {
			t.Errorf("%+v was sent", in)
		}
	}
}
