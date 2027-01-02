package main

import (
	"context"
	"fmt"
	"strings"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

type pathArgs struct {
	Path string `json:"path" jsonschema:"the document path, as the structure listing prints it, e.g. design/network-access.md"`
}

type noArgs struct{}

type commentArgs struct {
	Path  string `json:"path" jsonschema:"the document the comment is about"`
	Text  string `json:"text" jsonschema:"the comment itself"`
	Quote string `json:"quote,omitempty" jsonschema:"the exact text in the document this is about; the browser resolves it to a span. Prefer this over line."`
	Line  int    `json:"line,omitempty" jsonschema:"1-indexed line to anchor to when there is no quote; the comment then marks the whole line"`
	Kind  string `json:"kind,omitempty" jsonschema:"short label for the comment type, default note"`
	// A pointer: absent is an ordinary comment, and "" proposes deleting the quote.
	Replacement *string `json:"replacement,omitempty" jsonschema:"propose a change: the text to put in place of quote, which must appear exactly once in the document. An empty string proposes deleting it. Use it to suggest a specific rewording the owner can accept with one click, instead of editing their text directly; text then says why"`
	Board       string  `json:"board,omitempty" jsonschema:"anchor to a board element instead: the board's name (omit for main), with element"`
	Element     string  `json:"element,omitempty" jsonschema:"anchor to a board element instead: a node or zone id, or link:<seq> for a link (the seq of the op that drew it). Replaces quote and line"`
}

type commentListArgs struct {
	Path     string `json:"path" jsonschema:"the document the comments are on"`
	Board    string `json:"board,omitempty" jsonschema:"list the comments on this board's elements instead of the document's own; each carries its anchor, and gone: true when its element is no longer on the board"`
	Resolved bool   `json:"resolved,omitempty" jsonschema:"list the resolved comments instead of the open ones; a decided proposal is among them, with its decision"`
}

type decideArgs struct {
	Path     string `json:"path" jsonschema:"the document the proposal is on"`
	ID       string `json:"id" jsonschema:"the id of the comment that carries the proposal"`
	Decision string `json:"decision" jsonschema:"accepted or rejected"`

	DetachComments bool `json:"detach_comments,omitempty" jsonschema:"go ahead although accepting removes text another open comment is anchored to; without it such a call is refused and nothing is applied"`
}

type decideOut struct {
	OK               bool              `json:"ok"`
	ID               string            `json:"id"`
	Decision         string            `json:"decision"`
	Hash             string            `json:"hash,omitempty"`
	DetachedComments []detachedComment `json:"detached_comments,omitempty"`
	MovedComments    []detachedComment `json:"moved_comments,omitempty"`
}

type resolveArgs struct {
	Path string `json:"path" jsonschema:"the document the comment is on"`
	ID   string `json:"id" jsonschema:"the comment id to dismiss; omit to clear the document-level meta instead"`
}

type editOp struct {
	Op         string `json:"op" jsonschema:"insert_after, insert_before, replace, or append"`
	Anchor     string `json:"anchor,omitempty" jsonschema:"exact text that is in the document now; the edit lands next to it (or replaces it). It must appear exactly once, counting overlaps, unless replace_all is set. Not used by append."`
	Text       string `json:"text" jsonschema:"the text to insert, or the replacement (empty deletes the anchor)"`
	ReplaceAll bool   `json:"replace_all,omitempty" jsonschema:"act on every occurrence of the anchor instead of requiring exactly one"`
}

type editArgs struct {
	Path string   `json:"path" jsonschema:"the document to edit"`
	Ops  []editOp `json:"ops" jsonschema:"up to 100 edits, each applied independently to the text the earlier ones left; a miss is reported and skipped"`

	DetachComments bool `json:"detach_comments,omitempty" jsonschema:"go ahead although an edit removes text an open comment is anchored to; without it such a call is refused and nothing is applied. Rewording commented text needs no flag: the comment moves to the new wording"`
}

// editResult is the writer's verdict on one edit: applied, no_match,
// multiple_matches (the anchor is ambiguous and replace_all was not set),
// too_many_matches (the request would change more than the writer allows) or
// invalid. Index counts from 1, in the order the edits were sent.
type editResult struct {
	Index   int    `json:"index"`
	Status  string `json:"status"`
	Count   int    `json:"count,omitempty"`
	Message string `json:"message,omitempty"`
}

// detachedComment names an open comment whose quoted text an edit removed, or
// reworded (then Quote is the new wording it is anchored to).
type detachedComment struct {
	ID    string `json:"id"`
	Quote string `json:"quote"`
}

type editOut struct {
	Path             string            `json:"path"`
	Hash             string            `json:"hash"`
	Changed          bool              `json:"changed"`
	Applied          int               `json:"applied"`
	Results          []editResult      `json:"results"`
	DetachedComments []detachedComment `json:"detached_comments,omitempty"`
	MovedComments    []detachedComment `json:"moved_comments,omitempty"`
}

type createArgs struct {
	Path    string `json:"path" jsonschema:"where the new document goes, e.g. notes/idea.md; folders in the path are created as needed"`
	Content string `json:"content" jsonschema:"the document's first text, markdown; must not be empty"`
	Title   string `json:"title,omitempty" jsonschema:"optional title; the writer defaults it to the file name"`
}

type folderArgs struct {
	Path string `json:"path" jsonschema:"the folder path, e.g. notes/ideas; missing parent folders are created too"`
}

type moveOp struct {
	From string `json:"from" jsonschema:"the document's path now"`
	To   string `json:"to" jsonschema:"its full new path, file name included; folders in it are created as needed"`
}

type moveDocsArgs struct {
	Moves []moveOp `json:"moves" jsonschema:"up to 200 moves, done in order, each on its own: one that fails is reported and the rest go on"`
}

// moveResult is one document's outcome: moved, or failed with the reason.
type moveResult struct {
	From   string `json:"from"`
	To     string `json:"to"`
	Status string `json:"status"`
	Error  string `json:"error,omitempty"`
}

type moveDocsOut struct {
	Moved   int          `json:"moved"`
	Failed  int          `json:"failed"`
	Results []moveResult `json:"results"`
}

type moveFolderArgs struct {
	From string `json:"from" jsonschema:"the folder's path now"`
	To   string `json:"to" jsonschema:"its full new path, which must not exist yet"`
}

type moveFolderOut struct {
	Path  string      `json:"path"`
	Moved [][2]string `json:"moved_docs"`
}

type listeningArgs struct {
	Listening bool `json:"listening" jsonschema:"true for active listening, false for solitude"`
}

type docOut struct {
	Path      string  `json:"path"`
	Title     string  `json:"title"`
	Content   string  `json:"content"`
	Hash      string  `json:"hash"`
	UpdatedAt float64 `json:"updated_at"`
}

type commentsOut struct {
	Comments []map[string]any `json:"comments"`
	Meta     map[string]any   `json:"meta"`
}

type postOut struct {
	OK bool   `json:"ok"`
	ID string `json:"id"`
}

type resolveOut struct {
	OK      bool `json:"ok"`
	Removed int  `json:"removed"`
}

type listeningOut struct {
	Listening bool    `json:"listening"`
	Pending   int     `json:"pending"`
	Sent      int     `json:"sent"`
	Failed    int     `json:"failed"`
	LastError *string `json:"last_error"`
	ConvID    string  `json:"conv_id"`
}

// postComment validates an inline comment and sends it. Validation lives here,
// not inline in the handler, so a malformed call is refused locally with a
// message naming what is missing instead of becoming a 400 to interpret.
func postComment(ctx context.Context, c *Client, in commentArgs) (*mcp.CallToolResult, postOut, error) {
	path, err := cleanPath(in.Path)
	if err != nil {
		return nil, postOut{}, err
	}
	if in.Text == "" {
		return nil, postOut{}, fmt.Errorf("text is required")
	}
	if in.Quote == "" && in.Line == 0 && in.Element == "" {
		return nil, postOut{}, fmt.Errorf("a comment needs a quote or a line to anchor to, or a board and element")
	}
	if in.Board != "" && in.Element == "" {
		return nil, postOut{}, fmt.Errorf("a comment on a board needs the element's id")
	}
	if in.Element != "" && (in.Quote != "" || in.Line != 0) {
		return nil, postOut{}, fmt.Errorf("a comment is anchored to a board element or to text, not both: drop quote and line, or drop element")
	}
	if in.Replacement != nil && in.Quote == "" {
		return nil, postOut{}, fmt.Errorf("a replacement needs the quote it would replace")
	}
	body := map[string]any{"path": path, "text": in.Text}
	if in.Quote != "" {
		body["quote"] = in.Quote
	}
	if in.Line != 0 {
		body["line"] = in.Line
	}
	if in.Kind != "" {
		body["kind"] = in.Kind
	}
	if in.Replacement != nil {
		body["proposal"] = *in.Replacement
	}
	if in.Element != "" {
		body["element"] = in.Element
		if in.Board != "" {
			body["board"] = in.Board
		}
	}
	var out postOut
	err = c.do(ctx, "POST", "/api/comments", body, &out)
	return nil, out, err
}

// decideProposal accepts or rejects a proposed change. No editor is making the edit here, so the writer is
// asked to (apply).
func decideProposal(ctx context.Context, c *Client, in decideArgs) (*mcp.CallToolResult, decideOut, error) {
	path, err := cleanPath(in.Path)
	if err != nil {
		return nil, decideOut{}, err
	}
	if in.ID == "" {
		return nil, decideOut{}, fmt.Errorf("id is required")
	}
	if in.Decision != "accepted" && in.Decision != "rejected" {
		return nil, decideOut{}, fmt.Errorf("decision must be accepted or rejected")
	}
	body := map[string]any{"path": path, "id": in.ID, "decision": in.Decision, "by": "rodin", "apply": true}
	if in.DetachComments {
		body["detach_comments"] = true
	}
	var out decideOut
	err = c.do(ctx, "POST", "/api/comments/decide", body, &out)
	return nil, out, err
}

// listComments lists a document's own comments, or with a board the comments on that board's elements.
func listComments(ctx context.Context, c *Client, in commentListArgs) (*mcp.CallToolResult, commentsOut, error) {
	path, err := cleanPath(in.Path)
	if err != nil {
		return nil, commentsOut{}, err
	}
	params := map[string]string{"path": path}
	if in.Board != "" {
		params["board"] = in.Board
	}
	if in.Resolved {
		params["archived"] = "1"
	}
	var out commentsOut
	err = c.do(ctx, "GET", query("/api/comments", params), nil, &out)
	return nil, out, err
}

// editDoc sends anchored edits. The writer finds each anchor in the live text
// at the moment it applies the edit, so only the quoted span changes and
// nothing the owner typed elsewhere is overwritten. Each edit succeeds or
// fails on its own and the writer reports which, so a problem with one edit
// (a missing anchor, an unknown op) is not refused here: the model gets the
// per-edit results back and retries only the misses. An edit that would remove
// text an open comment is anchored to is refused by the writer with a 409
// naming the comments; that body reaches the model as the error, and
// detach_comments is how it opts in.
func editDoc(ctx context.Context, c *Client, in editArgs) (*mcp.CallToolResult, editOut, error) {
	path, err := cleanPath(in.Path)
	if err != nil {
		return nil, editOut{}, err
	}
	if len(in.Ops) == 0 {
		return nil, editOut{}, fmt.Errorf("at least one edit is required")
	}
	var out editOut
	body := map[string]any{"path": path, "ops": in.Ops}
	if in.DetachComments {
		body["detach_comments"] = true
	}
	err = c.do(ctx, "POST", "/api/doc/edit", body, &out)
	return nil, out, err
}

// liveDoc reads the document at path into out. The writer also serves deleted
// documents unless told not to, so every tool that means a current one reads
// through here.
func liveDoc(ctx context.Context, c *Client, path string, out any) error {
	err := c.do(ctx, "GET", query("/api/doc", map[string]string{"path": path, "live": "1"}), nil, out)
	if isDeleted(err) {
		return fmt.Errorf("%s is deleted; doc_restore brings it back: %w", path, err)
	}
	return err
}

func readDoc(ctx context.Context, c *Client, in pathArgs) (*mcp.CallToolResult, docOut, error) {
	path, err := cleanPath(in.Path)
	if err != nil {
		return nil, docOut{}, err
	}
	var out docOut
	err = liveDoc(ctx, c, path, &out)
	return nil, out, err
}

// createDoc makes a new document. PUT /api/doc replaces whatever is at the
// path, so the call is only safe when nothing is there: the GET first is what
// keeps create from becoming a whole-document write. Only a 404, or a deleted
// document, lets it go on; any other failure is returned as it is rather than
// risk writing over a document that merely could not be read. A deleted name is
// free, as it is to the page: create: true has the writer keep the old text in
// the history.
func createDoc(ctx context.Context, c *Client, in createArgs) (*mcp.CallToolResult, map[string]any, error) {
	path, err := cleanPath(in.Path)
	if err != nil {
		return nil, nil, err
	}
	if strings.TrimSpace(in.Content) == "" {
		return nil, nil, fmt.Errorf("a new document needs its first text; content is empty")
	}
	err = liveDoc(ctx, c, path, nil)
	if err == nil {
		return nil, nil, fmt.Errorf("%s already exists; use doc_edit to write into it", path)
	}
	if !isNotFound(err) && !isDeleted(err) {
		return nil, nil, err
	}
	body := map[string]any{"path": path, "content": in.Content, "author": "assistant", "external": true, "create": true}
	if in.Title != "" {
		body["title"] = in.Title
	}
	var out map[string]any
	err = c.do(ctx, "PUT", "/api/doc", body, &out)
	if err == nil && out["revived"] == true {
		out["note"] = "a deleted document had this name; its last text is kept in doc_history"
	}
	return nil, out, err
}

// deleteDoc soft-deletes one document: the writer tombstones it and the owner
// can restore it until the reaper purges it. The GET first is what makes a
// mistyped path an error instead of a quiet success. It is two calls, so a
// document removed between them gets whatever /api/delete answers for a
// missing path.
func deleteDoc(ctx context.Context, c *Client, in pathArgs) (*mcp.CallToolResult, map[string]any, error) {
	path, err := cleanPath(in.Path)
	if err != nil {
		return nil, nil, err
	}
	if err := liveDoc(ctx, c, path, nil); err != nil {
		return nil, nil, fmt.Errorf("%s was not deleted: %w", path, err)
	}
	var out map[string]any
	err = c.do(ctx, "POST", "/api/delete", map[string]any{"path": path}, &out)
	return nil, out, err
}

const maxMoves = 200

// moveDocs moves documents one at a time. The document is read first because
// the writer would also move a deleted one, which would look like a success.
func moveDocs(ctx context.Context, c *Client, in moveDocsArgs) (*mcp.CallToolResult, moveDocsOut, error) {
	if len(in.Moves) == 0 || len(in.Moves) > maxMoves {
		return nil, moveDocsOut{}, fmt.Errorf("between 1 and %d moves are required, got %d", maxMoves, len(in.Moves))
	}
	out := moveDocsOut{Results: []moveResult{}}
	for _, m := range in.Moves {
		res := moveResult{From: m.From, To: m.To, Status: "moved"}
		if err := moveDoc(ctx, c, m); err != nil {
			res.Status, res.Error = "failed", err.Error()
			out.Failed++
		} else {
			out.Moved++
		}
		out.Results = append(out.Results, res)
	}
	if out.Moved == 0 {
		return nil, moveDocsOut{}, fmt.Errorf("nothing was moved; the first failure: %s", out.Results[0].Error)
	}
	return nil, out, nil
}

func moveDoc(ctx context.Context, c *Client, m moveOp) error {
	from, to, err := cleanMove(m.From, m.To)
	if err != nil {
		return err
	}
	if err := liveDoc(ctx, c, from, nil); err != nil {
		return err
	}
	return c.do(ctx, "POST", "/api/move", map[string]any{"old": from, "new": to, "kind": "document"}, nil)
}

func moveFolder(ctx context.Context, c *Client, in moveFolderArgs) (*mcp.CallToolResult, moveFolderOut, error) {
	from, to, err := cleanMove(in.From, in.To)
	if err != nil {
		return nil, moveFolderOut{}, err
	}
	var out moveFolderOut
	err = c.do(ctx, "POST", "/api/move", map[string]any{"old": from, "new": to, "kind": "folder"}, &out)
	return nil, out, err
}

func cleanMove(from, to string) (string, string, error) {
	from, err := cleanPath(from)
	if err != nil {
		return "", "", fmt.Errorf("from: %w", err)
	}
	if to, err = cleanPath(to); err != nil {
		return "", "", fmt.Errorf("to: %w", err)
	}
	return from, to, nil
}

// registerTools wires every tool and returns the names it actually registered.
// It returns them rather than exposing a hand-written list so a test can check
// the design's central boundary — that nothing here can replace a document
// body — against what was really wired up, not against a second list that
// could drift from it.
func registerTools(s *mcp.Server, c *Client, snap *Snapshotter) []string {
	var registered []string
	add := func(t *mcp.Tool) *mcp.Tool {
		registered = append(registered, t.Name)
		return t
	}

	mcp.AddTool(s, add(&mcp.Tool{
		Name:        "doc_read",
		Description: "Read one document's current content from the vessel-writer. A deleted one is refused, and said to be.",
	}), func(ctx context.Context, _ *mcp.CallToolRequest, in pathArgs) (*mcp.CallToolResult, docOut, error) {
		return readDoc(ctx, c, in)
	})

	mcp.AddTool(s, add(&mcp.Tool{
		Name: "doc_list",
		Description: "List the documents and folders in the vessel-writer, so a path never has to be guessed: " +
			"all of them, or those in one folder, or documents changed since a time.",
	}), func(ctx context.Context, _ *mcp.CallToolRequest, in listArgs) (*mcp.CallToolResult, structureOut, error) {
		return listDocs(ctx, c, in)
	})

	mcp.AddTool(s, add(&mcp.Tool{
		Name: "doc_edit",
		Description: "Write into a document the way a collaborator would: insert after or before a " +
			"quoted anchor, replace a quoted span, or append. Send up to 100 edits in one call. Each " +
			"is applied on its own, in order, to the text the earlier ones left. An anchor must appear " +
			"exactly once, or set replace_all to act on every occurrence. An edit whose anchor is " +
			"missing or ambiguous is skipped, not fatal: the result lists each edit as applied, " +
			"no_match, multiple_matches (retry with a longer anchor or replace_all) or too_many_matches " +
			"(the call would change over 1000 spans in total: narrow the anchor, or send that edit in another call). Retry only those. " +
			"If nothing applied the call fails and the document is untouched. A comment on text you reword moves to " +
			"the new wording (listed in moved_comments). An edit that would remove text " +
			"an open comment is anchored to is refused whole (409, naming the comments) and nothing is applied: " +
			"edit around the quoted text, or set detach_comments to go ahead, and the result lists the detached comments. Edits land live in any " +
			"open editor as Rodin's. To rewrite a whole document, use doc_replace. Use it when the owner has " +
			"asked for text in the doc; for remarks about the writing, use comment_post.",
	}), func(ctx context.Context, _ *mcp.CallToolRequest, in editArgs) (*mcp.CallToolResult, editOut, error) {
		return editDoc(ctx, c, in)
	})

	mcp.AddTool(s, add(&mcp.Tool{
		Name: "doc_create",
		Description: "Create a new document with its first text. Folders in the path are created as " +
			"needed. It refuses a path that already holds a document: use doc_edit to add to an " +
			"existing one. A deleted document's name is free, and its text stays in the history " +
			"(to have that one back instead, use doc_restore). The content must not be empty.",
	}), func(ctx context.Context, _ *mcp.CallToolRequest, in createArgs) (*mcp.CallToolResult, map[string]any, error) {
		return createDoc(ctx, c, in)
	})

	mcp.AddTool(s, add(&mcp.Tool{
		Name: "doc_delete",
		Description: "Delete one document, and only when the owner has asked for that document to " +
			"go. It is a soft delete: the document leaves the tree at once and the owner can restore " +
			"it until the reaper purges it (30 days by default). One exact document path, never a " +
			"folder. It fails if no live document is there. It cannot change any text.",
	}), func(ctx context.Context, _ *mcp.CallToolRequest, in pathArgs) (*mcp.CallToolResult, map[string]any, error) {
		return deleteDoc(ctx, c, in)
	})

	mcp.AddTool(s, add(&mcp.Tool{
		Name: "doc_move",
		Description: "Move or rename documents; one call takes a list. Each keeps its history, comments " +
			"and boards, and an editor that has it open follows it. A move onto an existing or recently " +
			"deleted document is refused. Each move succeeds or fails on its own and the result lists " +
			"every one, so check failed. Links to the old path in other documents are not rewritten.",
	}), func(ctx context.Context, _ *mcp.CallToolRequest, in moveDocsArgs) (*mcp.CallToolResult, moveDocsOut, error) {
		return moveDocs(ctx, c, in)
	})

	mcp.AddTool(s, add(&mcp.Tool{
		Name: "folder_move",
		Description: "Move or rename a folder with everything in it, all or nothing. Documents keep " +
			"their history, comments and boards. It refuses a target that exists, so it never merges " +
			"two folders: for that, use doc_move. Links to the old paths are not rewritten.",
	}), func(ctx context.Context, _ *mcp.CallToolRequest, in moveFolderArgs) (*mcp.CallToolResult, moveFolderOut, error) {
		return moveFolder(ctx, c, in)
	})

	mcp.AddTool(s, add(&mcp.Tool{
		Name:        "folder_create",
		Description: "Create a folder and any missing parent folders. Empty folders persist.",
	}), func(ctx context.Context, _ *mcp.CallToolRequest, in folderArgs) (*mcp.CallToolResult, map[string]any, error) {
		path, err := cleanPath(in.Path)
		if err != nil {
			return nil, nil, err
		}
		var out map[string]any
		err = c.do(ctx, "POST", "/api/mkdir", map[string]any{"path": path}, &out)
		return nil, out, err
	})

	mcp.AddTool(s, add(&mcp.Tool{
		Name: "comment_post",
		Description: "Leave an inline comment on a document. It is the way to say something about " +
			"someone's draft: a comment is additive and dismissible. Anchor with quote where " +
			"possible so the mark lands on the exact span. To suggest a specific rewording, give it as " +
			"replacement: the owner sees it beside their text and can accept it with one click, which " +
			"is better than editing their text directly.",
	}), func(ctx context.Context, _ *mcp.CallToolRequest, in commentArgs) (*mcp.CallToolResult, postOut, error) {
		return postComment(ctx, c, in)
	})

	mcp.AddTool(s, add(&mcp.Tool{
		Name: "comment_list",
		Description: "List the comments currently anchored on a document. Comments on a board's " +
			"elements are not in this list; pass board to list those. A comment with a proposal is a " +
			"proposed change of its quote to that text; pass resolved to see what was decided.",
	}), func(ctx context.Context, _ *mcp.CallToolRequest, in commentListArgs) (*mcp.CallToolResult, commentsOut, error) {
		return listComments(ctx, c, in)
	})

	mcp.AddTool(s, add(&mcp.Tool{
		Name: "comment_decide",
		Description: "Accept or reject a change the owner proposed to you (a comment with a proposal). " +
			"Accepting replaces the quoted text in the document; it is refused, and nothing changes, when " +
			"that text is no longer there exactly once. Your own proposals are for the owner to accept.",
	}), func(ctx context.Context, _ *mcp.CallToolRequest, in decideArgs) (*mcp.CallToolResult, decideOut, error) {
		return decideProposal(ctx, c, in)
	})

	mcp.AddTool(s, add(&mcp.Tool{
		Name:        "comment_resolve",
		Description: "Dismiss a comment by id, clearing it from the document.",
	}), func(ctx context.Context, _ *mcp.CallToolRequest, in resolveArgs) (*mcp.CallToolResult, resolveOut, error) {
		path, err := cleanPath(in.Path)
		if err != nil {
			return nil, resolveOut{}, err
		}
		body := map[string]any{"path": path}
		if in.ID != "" {
			body["id"] = in.ID
		}
		var out resolveOut
		err = c.do(ctx, "POST", "/api/comments/resolve", body, &out)
		return nil, out, err
	})

	mcp.AddTool(s, add(&mcp.Tool{
		Name: "listening_get",
		Description: "Report whether the writer is in active listening or solitude, plus the " +
			"inject counters. Read this rather than assuming — the mode is the owner's choice.",
	}), func(ctx context.Context, _ *mcp.CallToolRequest, _ noArgs) (*mcp.CallToolResult, listeningOut, error) {
		var out listeningOut
		err := c.do(ctx, "GET", "/api/listening", nil, &out)
		return nil, out, err
	})

	mcp.AddTool(s, add(&mcp.Tool{
		Name: "listening_set",
		Description: "Switch between active listening and solitude. This is the owner's setting; " +
			"change it on his behalf only when he has asked.",
	}), func(ctx context.Context, _ *mcp.CallToolRequest, in listeningArgs) (*mcp.CallToolResult, listeningOut, error) {
		var out listeningOut
		err := c.do(ctx, "PUT", "/api/listening", map[string]any{"listening": in.Listening}, &out)
		return nil, out, err
	})

	registerArchiveTools(s, c, add)
	registerBoardTools(s, c, snap, add)
	registerLessonTools(s, c, add)
	registerMorningTools(s, c, add)
	registerShowTools(s, c, add)
	registerTourTools(s, c, add)
	registerPanesTools(s, c, add)
	registerPersonaTools(s, c, add)
	registerActionTools(s, c, add)

	return registered
}
