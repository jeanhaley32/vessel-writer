package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

// registeredNames wires the real tools onto a real server and reports what was
// actually registered, so the assertions below cannot pass against a stale
// hand-written list.
func registeredNames(t *testing.T) []string {
	t.Helper()
	srv := mcp.NewServer(&mcp.Implementation{Name: "writer", Version: "test"}, nil)
	return registerTools(srv, &Client{base: "http://127.0.0.1:1"}, &Snapshotter{})
}

// The guarantee this file defends: a tool refuses a malformed call locally,
// before it reaches the writer, so the model gets told what is wrong instead of
// a 400 it has to interpret. Each case asserts the writer is never contacted.

func toolsOnDeadWriter(t *testing.T) *Client {
	t.Helper()
	c, srv := newClient(func(http.ResponseWriter, *http.Request) {
		t.Fatal("the writer was contacted for a call that should have been refused locally")
	})
	t.Cleanup(srv.Close)
	return c
}

func TestCommentPostRefusesAnUnanchoredComment(t *testing.T) {
	c := toolsOnDeadWriter(t)
	_, _, err := postComment(context.Background(), c, commentArgs{Path: "a.md", Text: "floating"})
	if err == nil {
		t.Fatal("a comment with neither quote nor line was accepted")
	}
	if !strings.Contains(err.Error(), "quote or a line") {
		t.Fatalf("error should name the missing anchor, got: %v", err)
	}
}

func TestCommentPostRefusesEmptyText(t *testing.T) {
	c := toolsOnDeadWriter(t)
	_, _, err := postComment(context.Background(), c, commentArgs{Path: "a.md", Line: 1})
	if err == nil || !strings.Contains(err.Error(), "text is required") {
		t.Fatalf("empty text should be refused locally, got: %v", err)
	}
}

func TestCommentPostRefusesEmptyPath(t *testing.T) {
	c := toolsOnDeadWriter(t)
	_, _, err := postComment(context.Background(), c, commentArgs{Text: "hi", Line: 1})
	if err == nil || !strings.Contains(err.Error(), "path is required") {
		t.Fatalf("empty path should be refused locally, got: %v", err)
	}
}

func TestThereIsNoOtherToolThatCanReplaceOrDeleteADocument(t *testing.T) {
	// Documents are the owner's prose, so what can replace or delete one is a
	// short list the owner asked for, kept here by name: a new tool with such a
	// name fails until somebody decides that it belongs. doc_replace writes only
	// over the text the model has read, doc_delete can be undone, folder_delete
	// takes only an empty folder and deleted_list only reads. morning_put writes
	// the Morning page, which is the assistant's own and no document.
	allowed := map[string]bool{"doc_replace": true, "doc_delete": true, "folder_delete": true, "deleted_list": true, "morning_put": true}
	for _, name := range registeredNames(t) {
		if allowed[name] {
			continue
		}
		lower := strings.ToLower(name)
		if strings.Contains(lower, "write") || strings.Contains(lower, "save") ||
			strings.Contains(lower, "put") || strings.Contains(lower, "replace") || strings.Contains(lower, "delete") {
			t.Fatalf("tool %q can mutate a document — see the list above", name)
		}
	}
}

func TestTheExpectedToolsAreAllRegistered(t *testing.T) {
	names := registeredNames(t)
	got := map[string]bool{}
	for _, n := range names {
		got[n] = true
	}
	for _, want := range []string{
		"doc_read", "doc_list", "doc_edit", "doc_create", "doc_delete", "doc_move", "folder_move", "folder_create",
		"doc_replace", "doc_search", "doc_history", "doc_version", "doc_restore", "deleted_list", "folder_delete", "comment_orphans",
		"comment_post", "comment_list", "comment_resolve", "comment_decide",
		"listening_get", "listening_set",
		"board_append", "board_undo", "board_read", "board_snapshot", "board_list",
		"lesson_start", "lesson_narrate", "lesson_say", "lesson_panels", "lesson_sheet",
		"lesson_end", "lesson_resume", "lesson_state", "lesson_recall", "lesson_look", "lesson_atlas",
		"lesson_person", "lesson_thing",
		"morning_put", "morning_get", "morning_reply", "morning_three", "morning_suggest", "morning_link", "doc_show",
		"sign_in", "chat_reply", "room_post", "room_read", "comment_reply", "inbox_list", "inbox_seen", "panes_get", "panes_do", "code_show", "code_tour", "code_tour_go", "code_tour_reply", "code_tour_get",
		"action_template", "action_list", "action_propose", "action_runs",
	} {
		if !got[want] {
			t.Errorf("tool %q is not registered", want)
		}
	}
	if len(got) != 65 {
		t.Errorf("expected exactly 65 tools, got %d: %v", len(got), names)
	}
}

func TestDocEditRefusesAnEmptyCallLocally(t *testing.T) {
	c := toolsOnDeadWriter(t)
	cases := []struct {
		name string
		in   editArgs
		want string
	}{
		{"no edits", editArgs{Path: "a.md"}, "at least one edit"},
		{"no path", editArgs{Ops: []editOp{{Op: "append", Text: "x"}}}, "path is required"},
	}
	for _, tc := range cases {
		_, _, err := editDoc(context.Background(), c, tc.in)
		if err == nil || !strings.Contains(err.Error(), tc.want) {
			t.Errorf("%s: want error containing %q, got %v", tc.name, tc.want, err)
		}
	}
}

func TestDocEditLeavesJudgingEachEditToTheWriter(t *testing.T) {
	// A bad edit among good ones must not stop the call here: the writer
	// reports it per edit and the rest apply.
	var gotBody struct {
		Ops []map[string]any `json:"ops"`
	}
	c, srv := newClient(func(w http.ResponseWriter, r *http.Request) {
		json.NewDecoder(r.Body).Decode(&gotBody)
		w.Write([]byte(`{"path":"a.md","hash":"h","changed":true,"applied":1,"results":[` +
			`{"index":1,"status":"applied","count":3},{"index":2,"status":"no_match"},` +
			`{"index":3,"status":"invalid","message":"unknown op \"overwrite\""}]}`))
	})
	defer srv.Close()
	_, out, err := editDoc(context.Background(), c, editArgs{Path: "a.md", Ops: []editOp{
		{Op: "replace", Anchor: "cat", Text: "dog", ReplaceAll: true},
		{Op: "replace", Anchor: "missing", Text: "x"},
		{Op: "overwrite", Text: "x"},
	}})
	if err != nil {
		t.Fatal(err)
	}
	if len(gotBody.Ops) != 3 || gotBody.Ops[0]["replace_all"] != true {
		t.Fatalf("replace_all was not passed through: %v", gotBody.Ops)
	}
	if _, sent := gotBody.Ops[1]["replace_all"]; sent {
		t.Fatalf("replace_all should be omitted when unset: %v", gotBody.Ops[1])
	}
	if len(out.Results) != 3 || out.Results[0].Count != 3 || out.Results[1].Status != "no_match" ||
		out.Results[2].Message == "" {
		t.Fatalf("per-edit results did not reach the model: %+v", out.Results)
	}
}

func TestDocEditReportsAnAllMissCallAsAnErrorCarryingTheResults(t *testing.T) {
	c, srv := newClient(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusBadRequest)
		w.Write([]byte(`{"detail":"no edit applied; the document is unchanged","applied":0,` +
			`"results":[{"index":1,"status":"no_match"}]}`))
	})
	defer srv.Close()
	_, _, err := editDoc(context.Background(), c, editArgs{Path: "a.md",
		Ops: []editOp{{Op: "replace", Anchor: "missing", Text: "x"}}})
	if err == nil || !strings.Contains(err.Error(), "no_match") {
		t.Fatalf("a call where nothing applied must fail and say why, got: %v", err)
	}
}

func TestDocEditSendsTheEditsToTheEditEndpoint(t *testing.T) {
	var gotPath string
	var gotBody map[string]any
	c, srv := newClient(func(w http.ResponseWriter, r *http.Request) {
		gotPath = r.URL.Path
		json.NewDecoder(r.Body).Decode(&gotBody)
		w.Write([]byte(`{"path":"a.md","hash":"h","changed":true,"applied":1}`))
	})
	defer srv.Close()
	_, out, err := editDoc(context.Background(), c, editArgs{Path: "/a.md",
		Ops: []editOp{{Op: "insert_after", Anchor: "Intro", Text: " more"}}})
	if err != nil {
		t.Fatal(err)
	}
	if gotPath != "/api/doc/edit" || gotBody["path"] != "a.md" || out.Applied != 1 {
		t.Fatalf("path=%s body=%v out=%+v", gotPath, gotBody, out)
	}
}

func TestDocEditPassesDetachCommentsThroughAndSurfacesTheRefusal(t *testing.T) {
	var gotBody map[string]any
	refuse := true
	c, srv := newClient(func(w http.ResponseWriter, r *http.Request) {
		gotBody = nil
		json.NewDecoder(r.Body).Decode(&gotBody)
		if refuse && gotBody["detach_comments"] != true {
			w.WriteHeader(http.StatusConflict)
			w.Write([]byte(`{"detail":"nothing applied: the edit would remove text that open comments are anchored to: ab12 (\"First\")","comments":[{"id":"ab12","quote":"First"}]}`))
			return
		}
		w.Write([]byte(`{"path":"a.md","hash":"h","changed":true,"applied":1,"detached_comments":[{"id":"ab12","quote":"First"}]}`))
	})
	defer srv.Close()
	ops := []editOp{{Op: "replace", Anchor: "First", Text: "1st"}}
	_, _, err := editDoc(context.Background(), c, editArgs{Path: "a.md", Ops: ops})
	if err == nil || !strings.Contains(err.Error(), "409") || !strings.Contains(err.Error(), "ab12") {
		t.Fatalf("the refusal must reach the model naming the comment, got: %v", err)
	}
	if _, sent := gotBody["detach_comments"]; sent {
		t.Fatalf("detach_comments should be omitted when unset: %v", gotBody)
	}
	_, out, err := editDoc(context.Background(), c, editArgs{Path: "a.md", Ops: ops, DetachComments: true})
	if err != nil {
		t.Fatal(err)
	}
	if len(out.DetachedComments) != 1 || out.DetachedComments[0].ID != "ab12" {
		t.Fatalf("detached comments did not reach the model: %+v", out)
	}
}

func TestDocCreateRefusesAPathThatAlreadyHoldsADocument(t *testing.T) {
	var methods []string
	c, srv := newClient(func(w http.ResponseWriter, r *http.Request) {
		methods = append(methods, r.Method)
		w.Write([]byte(`{"path":"a.md","title":"a","content":"mine","hash":"h","updated_at":1}`))
	})
	defer srv.Close()
	_, _, err := createDoc(context.Background(), c, createArgs{Path: "a.md", Content: "new text"})
	if err == nil || !strings.Contains(err.Error(), "already exists") {
		t.Fatalf("an existing path must be refused, got: %v", err)
	}
	for _, m := range methods {
		if m != "GET" {
			t.Fatalf("a %s was sent for a path that already holds a document", m)
		}
	}
}

func TestDocCreateWritesANewDocumentAsTheAssistant(t *testing.T) {
	var putBody map[string]any
	c, srv := newClient(func(w http.ResponseWriter, r *http.Request) {
		switch r.Method {
		case "GET":
			w.WriteHeader(http.StatusNotFound)
			w.Write([]byte(`{"detail":"not found"}`))
		case "PUT":
			json.NewDecoder(r.Body).Decode(&putBody)
			w.Write([]byte(`{"ok":true}`))
		}
	})
	defer srv.Close()
	_, out, err := createDoc(context.Background(), c, createArgs{Path: "/notes/a.md", Content: "first text"})
	if err != nil {
		t.Fatal(err)
	}
	if putBody["path"] != "notes/a.md" || putBody["content"] != "first text" ||
		putBody["author"] != "assistant" || putBody["external"] != true {
		t.Fatalf("unexpected PUT body: %v", putBody)
	}
	if _, sent := putBody["title"]; sent {
		t.Fatalf("title should be omitted when not given: %v", putBody)
	}
	if out["ok"] != true {
		t.Fatalf("the writer's body did not come back: %v", out)
	}
}

func TestDocCreateDoesNotWriteWhenTheCheckFailsForAnyOtherReason(t *testing.T) {
	var methods []string
	c, srv := newClient(func(w http.ResponseWriter, r *http.Request) {
		methods = append(methods, r.Method)
		w.WriteHeader(http.StatusInternalServerError)
	})
	defer srv.Close()
	_, _, err := createDoc(context.Background(), c, createArgs{Path: "a.md", Content: "x"})
	if err == nil || !strings.Contains(err.Error(), "500") {
		t.Fatalf("a failed existence check must be returned, got: %v", err)
	}
	if len(methods) != 1 {
		t.Fatalf("only the check should have been sent, got %v", methods)
	}
}

func TestDocCreateRefusesWhitespaceOnlyContentLocally(t *testing.T) {
	c := toolsOnDeadWriter(t)
	_, _, err := createDoc(context.Background(), c, createArgs{Path: "a.md", Content: " \n\t "})
	if err == nil || !strings.Contains(err.Error(), "first text") {
		t.Fatalf("whitespace-only content should be refused locally, got: %v", err)
	}
}

func TestDocDeleteRefusesAMissingDocumentWithoutPosting(t *testing.T) {
	var methods []string
	c, srv := newClient(func(w http.ResponseWriter, r *http.Request) {
		methods = append(methods, r.Method)
		w.WriteHeader(http.StatusNotFound)
		w.Write([]byte(`{"detail":"not found"}`))
	})
	defer srv.Close()
	_, _, err := deleteDoc(context.Background(), c, pathArgs{Path: "typo.md"})
	if err == nil || !strings.Contains(err.Error(), "was not deleted") {
		t.Fatalf("a missing document must be an error, got: %v", err)
	}
	for _, m := range methods {
		if m == "POST" {
			t.Fatal("a delete was sent for a document that is not there")
		}
	}
}

func TestDocDeleteSoftDeletesALiveDocument(t *testing.T) {
	var postPath string
	var postBody map[string]any
	c, srv := newClient(func(w http.ResponseWriter, r *http.Request) {
		switch r.Method {
		case "GET":
			w.Write([]byte(`{"path":"notes/a.md","title":"a","content":"x","hash":"h","updated_at":1}`))
		case "POST":
			postPath = r.URL.Path
			json.NewDecoder(r.Body).Decode(&postBody)
			w.Write([]byte(`{"deleted":"notes/a.md"}`))
		}
	})
	defer srv.Close()
	_, out, err := deleteDoc(context.Background(), c, pathArgs{Path: "/notes/a.md"})
	if err != nil {
		t.Fatal(err)
	}
	if postPath != "/api/delete" || postBody["path"] != "notes/a.md" {
		t.Fatalf("path=%s body=%v", postPath, postBody)
	}
	if out["deleted"] != "notes/a.md" {
		t.Fatalf("the deleted path did not come back: %v", out)
	}
}

func TestCommentPostOnABoardElementSendsTheAnchorAndNeedsNoQuote(t *testing.T) {
	var got map[string]any
	c, srv := newClient(func(w http.ResponseWriter, r *http.Request) {
		if err := json.NewDecoder(r.Body).Decode(&got); err != nil {
			t.Error(err)
		}
		_, _ = w.Write([]byte(`{"ok":true,"id":"abc"}`))
	})
	t.Cleanup(srv.Close)
	_, out, err := postComment(context.Background(), c, commentArgs{Path: "a.md", Text: "why?", Board: "flow", Element: "db"})
	if err != nil || out.ID != "abc" {
		t.Fatalf("a comment on a board element was refused: %v", err)
	}
	if got["board"] != "flow" || got["element"] != "db" || got["quote"] != nil || got["line"] != nil {
		t.Fatalf("anchor not sent as given: %v", got)
	}
}

func TestCommentPostRefusesABoardWithoutAnElement(t *testing.T) {
	c := toolsOnDeadWriter(t)
	_, _, err := postComment(context.Background(), c, commentArgs{Path: "a.md", Text: "why?", Board: "flow", Line: 1})
	if err == nil || !strings.Contains(err.Error(), "element") {
		t.Fatalf("a board with no element should be refused locally, got: %v", err)
	}
}

func TestCommentPostRefusesAnElementWithAQuoteOrALine(t *testing.T) {
	c := toolsOnDeadWriter(t)
	for _, in := range []commentArgs{
		{Path: "a.md", Text: "why?", Element: "db", Quote: "some text"},
		{Path: "a.md", Text: "why?", Element: "db", Line: 3},
	} {
		_, _, err := postComment(context.Background(), c, in)
		if err == nil || !strings.Contains(err.Error(), "not both") {
			t.Fatalf("an element with text to anchor to should be refused locally, got: %v", err)
		}
	}
}

func TestCommentListWithABoardAsksForThatBoardsComments(t *testing.T) {
	var got string
	c, srv := newClient(func(w http.ResponseWriter, r *http.Request) {
		got = r.URL.RawQuery
		_, _ = w.Write([]byte(`{"comments":[{"id":"abc","gone":false}],"meta":{}}`))
	})
	t.Cleanup(srv.Close)
	_, out, err := listComments(context.Background(), c, commentListArgs{Path: "a.md", Board: "flow"})
	if err != nil || len(out.Comments) != 1 {
		t.Fatalf("listing a board's comments failed: %v", err)
	}
	if got != "board=flow&path=a.md" {
		t.Fatalf("query = %q, want the path and the board", got)
	}
	if _, _, err := listComments(context.Background(), c, commentListArgs{Path: "a.md"}); err != nil || got != "path=a.md" {
		t.Fatalf("without a board the query must not name one, got %q (%v)", got, err)
	}
}

func TestCommentPostSendsAReplacementAsTheProposalEvenWhenEmpty(t *testing.T) {
	var got map[string]any
	c, srv := newClient(func(w http.ResponseWriter, r *http.Request) {
		got = nil
		if err := json.NewDecoder(r.Body).Decode(&got); err != nil {
			t.Error(err)
		}
		_, _ = w.Write([]byte(`{"ok":true,"id":"abc"}`))
	})
	t.Cleanup(srv.Close)
	for _, replacement := range []string{"  better words\n", ""} {
		in := commentArgs{Path: "a.md", Text: "why", Quote: "old words", Replacement: &replacement}
		if _, _, err := postComment(context.Background(), c, in); err != nil {
			t.Fatal(err)
		}
		if sent, ok := got["proposal"]; !ok || sent != replacement {
			t.Fatalf("proposal = %v (sent: %v), want %q", sent, ok, replacement)
		}
	}
	if _, _, err := postComment(context.Background(), c, commentArgs{Path: "a.md", Text: "why", Quote: "old words"}); err != nil {
		t.Fatal(err)
	}
	if _, sent := got["proposal"]; sent {
		t.Fatalf("an ordinary comment must carry no proposal: %v", got)
	}
}

func TestCommentPostRefusesAReplacementWithNoQuote(t *testing.T) {
	c := toolsOnDeadWriter(t)
	replacement := "x"
	_, _, err := postComment(context.Background(), c, commentArgs{Path: "a.md", Text: "why", Line: 1, Replacement: &replacement})
	if err == nil || !strings.Contains(err.Error(), "needs the quote") {
		t.Fatalf("a replacement of nothing should be refused locally, got: %v", err)
	}
}

func TestCommentListShowsAProposalAndItsDecision(t *testing.T) {
	var asked string
	c, srv := newClient(func(w http.ResponseWriter, r *http.Request) {
		asked = r.URL.RawQuery
		_, _ = w.Write([]byte(`{"comments":[{"id":"abc","quote":"old","proposal":"new","decision":"rejected","decided_by":"jean"}],"meta":{}}`))
	})
	t.Cleanup(srv.Close)
	_, out, err := listComments(context.Background(), c, commentListArgs{Path: "a.md", Resolved: true})
	if err != nil || len(out.Comments) != 1 {
		t.Fatalf("listing the resolved comments failed: %v", err)
	}
	if asked != "archived=1&path=a.md" {
		t.Fatalf("query = %q, want the resolved ones", asked)
	}
	if out.Comments[0]["proposal"] != "new" || out.Comments[0]["decision"] != "rejected" {
		t.Fatalf("the proposal and its decision did not reach the model: %v", out.Comments[0])
	}
}

func TestCommentDecideAsksTheWriterToApplyAsTheAssistant(t *testing.T) {
	var got map[string]any
	var where string
	c, srv := newClient(func(w http.ResponseWriter, r *http.Request) {
		where = r.Method + " " + r.URL.Path
		if err := json.NewDecoder(r.Body).Decode(&got); err != nil {
			t.Error(err)
		}
		_, _ = w.Write([]byte(`{"ok":true,"id":"abc","decision":"accepted","hash":"h"}`))
	})
	t.Cleanup(srv.Close)
	_, out, err := decideProposal(context.Background(), c, decideArgs{Path: "/a.md", ID: "abc", Decision: "accepted"})
	if err != nil || out.Decision != "accepted" || out.Hash != "h" {
		t.Fatalf("deciding failed: %+v %v", out, err)
	}
	want := map[string]any{"path": "a.md", "id": "abc", "decision": "accepted", "by": "rodin", "apply": true}
	if where != "POST /api/comments/decide" || !reflect.DeepEqual(got, want) {
		t.Fatalf("sent %s %v, want %v", where, got, want)
	}
}

func TestCommentDecideRefusesAnIncompleteCallLocally(t *testing.T) {
	c := toolsOnDeadWriter(t)
	for want, in := range map[string]decideArgs{
		"path is required": {ID: "abc", Decision: "accepted"},
		"id is required":   {Path: "a.md", Decision: "accepted"},
		"accepted or":      {Path: "a.md", ID: "abc", Decision: "yes"},
	} {
		if _, _, err := decideProposal(context.Background(), c, in); err == nil || !strings.Contains(err.Error(), want) {
			t.Errorf("want error containing %q, got %v", want, err)
		}
	}
}

func TestDocMoveReportsEachMove(t *testing.T) {
	var moved []string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == "GET" {
			if r.URL.Query().Get("path") == "gone.md" {
				http.Error(w, "not found", http.StatusNotFound)
				return
			}
			_, _ = w.Write([]byte("{}"))
			return
		}
		var body map[string]string
		_ = json.NewDecoder(r.Body).Decode(&body)
		if body["kind"] != "document" {
			t.Errorf("kind = %q", body["kind"])
		}
		if body["new"] == "taken.md" {
			http.Error(w, "something already exists", http.StatusConflict)
			return
		}
		moved = append(moved, body["old"]+">"+body["new"])
		_, _ = w.Write([]byte("{}"))
	}))
	defer srv.Close()
	c := &Client{base: srv.URL, httpc: srv.Client()}
	_, out, err := moveDocs(context.Background(), c, moveDocsArgs{Moves: []moveOp{
		{From: "gone.md", To: "x.md"}, {From: "a.md", To: "taken.md"}, {From: "/b.md", To: "old/b.md"}, {From: "c.md"},
	}})
	if err != nil {
		t.Fatal(err)
	}
	if out.Moved != 1 || out.Failed != 3 || len(moved) != 1 || moved[0] != "b.md>old/b.md" {
		t.Fatalf("out = %+v, moved = %v", out, moved)
	}
	if _, _, err := moveDocs(context.Background(), c, moveDocsArgs{Moves: []moveOp{{From: "gone.md", To: "x.md"}}}); err == nil {
		t.Fatal("a call that moved nothing should be an error")
	}
}

// deletedWriter answers as the writer does for a deleted document: 410 when only a live one is asked for, and
// the document otherwise. It records every request that is not a read.
func deletedWriter(t *testing.T, sent *[]string, put *map[string]any) *Client {
	t.Helper()
	c, srv := newClient(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == "GET" && r.URL.Query().Get("live") == "1" {
			http.Error(w, `{"detail":"that document is deleted"}`, http.StatusGone)
			return
		}
		if r.Method != "GET" {
			*sent = append(*sent, r.Method+" "+r.URL.Path)
		}
		if r.Method == "PUT" {
			_ = json.NewDecoder(r.Body).Decode(put)
			w.Write([]byte(`{"path":"a.md","hash":"h","revived":true}`))
			return
		}
		w.Write([]byte(`{"path":"a.md","title":"a","content":"old text","hash":"h","updated_at":1}`))
	})
	t.Cleanup(srv.Close)
	return c
}

func TestADeletedDocumentIsNotReadMovedOrDeletedAgain(t *testing.T) {
	var sent []string
	c := deletedWriter(t, &sent, nil)
	ctx := context.Background()
	_, _, read := readDoc(ctx, c, pathArgs{Path: "a.md"})
	_, _, gone := deleteDoc(ctx, c, pathArgs{Path: "a.md"})
	_, _, moved := moveDocs(ctx, c, moveDocsArgs{Moves: []moveOp{{From: "a.md", To: "b.md"}}})
	for name, err := range map[string]error{"doc_read": read, "doc_delete": gone, "doc_move": moved} {
		if err == nil || !strings.Contains(err.Error(), "a.md is deleted") || !strings.Contains(err.Error(), "doc_restore") {
			t.Errorf("%s should say the document is deleted and name doc_restore, got: %v", name, err)
		}
	}
	if len(sent) != 0 {
		t.Fatalf("nothing should have been written, got %v", sent)
	}
}

func TestDocCreateAtADeletedNameMakesANewDocument(t *testing.T) {
	var sent []string
	var put map[string]any
	c := deletedWriter(t, &sent, &put)
	_, out, err := createDoc(context.Background(), c, createArgs{Path: "a.md", Content: "new text"})
	if err != nil {
		t.Fatal(err)
	}
	// create: true is what has the writer keep the deleted text in the history
	if put["create"] != true || put["content"] != "new text" {
		t.Fatalf("unexpected PUT body: %v", put)
	}
	if note, _ := out["note"].(string); !strings.Contains(note, "deleted") || !strings.Contains(note, "doc_history") {
		t.Fatalf("the model should be told what was at the name, got: %v", out)
	}
}
