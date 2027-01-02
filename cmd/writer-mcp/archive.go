package main

import (
	"context"
	"fmt"
	"strconv"
	"strings"
	"time"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

// The tools for keeping a set of documents in order: finding them, reading
// what they used to say, rewriting one whole, and bringing a deleted one back.

type listArgs struct {
	Folder       string `json:"folder,omitempty" jsonschema:"only what is in this folder and the ones below it"`
	UpdatedSince string `json:"updated_since,omitempty" jsonschema:"only documents changed at or after this: a date (2026-12-20, this machine's midnight) or an RFC 3339 time (2026-12-20T15:04:05Z). Folders are left out then"`
}

type docEntry struct {
	Path        string  `json:"path"`
	Title       string  `json:"title"`
	CurrentHash string  `json:"current_hash"`
	CreatedAt   float64 `json:"created_at"`
	UpdatedAt   float64 `json:"updated_at"`
}

type structureOut struct {
	Folders   []string   `json:"folders"`
	Documents []docEntry `json:"documents"`
}

type replaceArgs struct {
	Path           string `json:"path" jsonschema:"the document to rewrite; it must exist"`
	Content        string `json:"content" jsonschema:"the document's whole new text"`
	BaseHash       string `json:"base_hash" jsonschema:"the hash doc_read gave for the text you are replacing"`
	DetachComments bool   `json:"detach_comments,omitempty" jsonschema:"go ahead although the text an open comment is anchored to would be gone; without it such a call is refused"`
}

type replaceOut struct {
	Path             string            `json:"path"`
	Hash             string            `json:"hash"`
	Changed          bool              `json:"changed"`
	DetachedComments []detachedComment `json:"detached_comments,omitempty"`
	MovedComments    []detachedComment `json:"moved_comments,omitempty"`
}

type searchArgs struct {
	Query  string `json:"query" jsonschema:"the text to find, on one line, whatever its case; not a pattern"`
	Folder string `json:"folder,omitempty" jsonschema:"only in this folder and the ones below it"`
	Limit  int    `json:"limit,omitempty" jsonschema:"at most this many lines, 1 to 500; 100 when omitted"`
}

type searchMatch struct {
	Path    string `json:"path"`
	Line    int    `json:"line"`
	Snippet string `json:"snippet"`
}

type searchOut struct {
	Matches    []searchMatch `json:"matches"`
	More       bool          `json:"more"`
	Unreadable []string      `json:"unreadable,omitempty" jsonschema:"documents that were not searched, as their stored text could not be read"`
}

type version struct {
	Hash  string  `json:"hash"`
	At    float64 `json:"at"`
	Words *int    `json:"words"`
	Who   string  `json:"who,omitempty" jsonschema:"the named assistant that wrote in it"`
}

type historyOut struct {
	Versions []version `json:"versions"`
}

type versionArgs struct {
	Path string `json:"path" jsonschema:"the document"`
	Hash string `json:"hash" jsonschema:"the version's hash, from doc_history"`
}

type versionOut struct {
	Path    string `json:"path"`
	Hash    string `json:"hash"`
	Content string `json:"content"`
}

type deletedDoc struct {
	Path      string  `json:"path"`
	DeletedAt float64 `json:"deleted_at"`
}

type deletedOut struct {
	Documents []deletedDoc `json:"documents"`
}

type orphanArgs struct {
	Path   string `json:"path,omitempty" jsonschema:"only this document"`
	Folder string `json:"folder,omitempty" jsonschema:"only documents in this folder and the ones below it"`
}

type orphansOut struct {
	Comments []map[string]any `json:"comments"`
}

// trimFolder is cleanPath for an argument that may be left out: "" is the whole writer.
func trimFolder(folder string) string {
	folder, _ = cleanPath(folder)
	return folder
}

// parseSince reads a day as this machine's midnight, the way a person means it.
func parseSince(value string) (time.Time, error) {
	if day, err := time.ParseInLocation(time.DateOnly, value, time.Local); err == nil {
		return day, nil
	}
	at, err := time.Parse(time.RFC3339, value)
	if err != nil {
		return time.Time{}, fmt.Errorf("updated_since must be a date like 2026-12-20 or a time like 2026-12-20T15:04:05Z, not %q", value)
	}
	return at, nil
}

func listDocs(ctx context.Context, c *Client, in listArgs) (*mcp.CallToolResult, structureOut, error) {
	var since float64
	if in.UpdatedSince != "" {
		at, err := parseSince(in.UpdatedSince)
		if err != nil {
			return nil, structureOut{}, err
		}
		since = float64(at.Unix())
	}
	var all structureOut
	// Hidden folders are hidden from the page, not from the assistant.
	if err := c.do(ctx, "GET", "/api/structure?all=1", nil, &all); err != nil {
		return nil, structureOut{}, err
	}
	folder := trimFolder(in.Folder)
	inside := func(path string) bool { return folder == "" || strings.HasPrefix(path, folder+"/") }
	out := structureOut{Folders: []string{}, Documents: []docEntry{}}
	for _, f := range all.Folders {
		if inside(f) && since == 0 {
			out.Folders = append(out.Folders, f)
		}
	}
	for _, d := range all.Documents {
		if inside(d.Path) && d.UpdatedAt >= since {
			out.Documents = append(out.Documents, d)
		}
	}
	return nil, out, nil
}

func replaceDoc(ctx context.Context, c *Client, in replaceArgs) (*mcp.CallToolResult, replaceOut, error) {
	path, err := cleanPath(in.Path)
	if err != nil {
		return nil, replaceOut{}, err
	}
	if in.BaseHash == "" {
		return nil, replaceOut{}, fmt.Errorf("base_hash is required: read the document first and pass the hash doc_read gave")
	}
	if strings.TrimSpace(in.Content) == "" {
		return nil, replaceOut{}, fmt.Errorf("content is empty; to remove the document, use doc_delete")
	}
	var out replaceOut
	err = c.do(ctx, "POST", "/api/doc/replace", map[string]any{
		"path": path, "content": in.Content, "base_hash": in.BaseHash, "detach_comments": in.DetachComments}, &out)
	return nil, out, err
}

func searchDocs(ctx context.Context, c *Client, in searchArgs) (*mcp.CallToolResult, searchOut, error) {
	if strings.TrimSpace(in.Query) == "" {
		return nil, searchOut{}, fmt.Errorf("query is required")
	}
	params := map[string]string{"q": in.Query, "folder": trimFolder(in.Folder)}
	if in.Limit != 0 {
		params["limit"] = strconv.Itoa(in.Limit)
	}
	var out searchOut
	err := c.do(ctx, "GET", query("/api/search", params), nil, &out)
	return nil, out, err
}

func docHistory(ctx context.Context, c *Client, in pathArgs) (*mcp.CallToolResult, historyOut, error) {
	path, err := cleanPath(in.Path)
	if err != nil {
		return nil, historyOut{}, err
	}
	var out historyOut
	if err := c.do(ctx, "GET", query("/api/history", map[string]string{"path": path}), nil, &out); err != nil {
		return nil, historyOut{}, err
	}
	if len(out.Versions) == 0 { // every document has at least one
		return nil, historyOut{}, fmt.Errorf("no document at %s", path)
	}
	return nil, out, nil
}

func docVersion(ctx context.Context, c *Client, in versionArgs) (*mcp.CallToolResult, versionOut, error) {
	path, err := cleanPath(in.Path)
	if err != nil {
		return nil, versionOut{}, err
	}
	var out versionOut
	err = c.do(ctx, "GET", query("/api/version", map[string]string{"path": path, "hash": in.Hash}), nil, &out)
	return nil, out, err
}

func deletedDocs(ctx context.Context, c *Client) (deletedOut, error) {
	var out deletedOut
	err := c.do(ctx, "GET", "/api/deleted?all=1", nil, &out)
	return out, err
}

// restoreDoc looks first, because the writer answers a restore of a document
// that was never deleted the same way as a real one.
func restoreDoc(ctx context.Context, c *Client, in pathArgs) (*mcp.CallToolResult, map[string]any, error) {
	path, err := cleanPath(in.Path)
	if err != nil {
		return nil, nil, err
	}
	gone, err := deletedDocs(ctx, c)
	if err != nil {
		return nil, nil, err
	}
	for _, d := range gone.Documents {
		if d.Path == path {
			var out map[string]any
			err = c.do(ctx, "POST", "/api/undelete", map[string]any{"path": path}, &out)
			return nil, out, err
		}
	}
	return nil, nil, fmt.Errorf("%s is not among the deleted documents; deleted_list names them", path)
}

func deleteFolder(ctx context.Context, c *Client, in folderArgs) (*mcp.CallToolResult, map[string]any, error) {
	path, err := cleanPath(in.Path)
	if err != nil {
		return nil, nil, err
	}
	var out map[string]any
	err = c.do(ctx, "POST", "/api/rmdir", map[string]any{"path": path, "recursive": false}, &out)
	return nil, out, err
}

func listOrphans(ctx context.Context, c *Client, in orphanArgs) (*mcp.CallToolResult, orphansOut, error) {
	var out orphansOut
	err := c.do(ctx, "GET", query("/api/comments/orphans", map[string]string{
		"path": trimFolder(in.Path), "folder": trimFolder(in.Folder)}), nil, &out)
	return nil, out, err
}

func registerArchiveTools(s *mcp.Server, c *Client, add func(*mcp.Tool) *mcp.Tool) {
	mcp.AddTool(s, add(&mcp.Tool{
		Name: "doc_replace",
		Description: "Replace a document's whole text, only when the owner has asked for a rewrite; for anything " +
			"smaller use doc_edit. Read it first and pass its hash as base_hash: if the document has changed since, " +
			"or someone is typing in it, nothing is written. The old text stays in doc_history. Comments move to " +
			"the new wording of their text; if that text would be gone the call is refused, naming them, unless detach_comments is set.",
	}), func(ctx context.Context, _ *mcp.CallToolRequest, in replaceArgs) (*mcp.CallToolResult, replaceOut, error) {
		return replaceDoc(ctx, c, in)
	})

	mcp.AddTool(s, add(&mcp.Tool{
		Name: "doc_search",
		Description: "Find text in the documents. Returns each line that contains it, with its path, line number " +
			"and the text around the match, in path order. more says that there were others past the limit.",
	}), func(ctx context.Context, _ *mcp.CallToolRequest, in searchArgs) (*mcp.CallToolResult, searchOut, error) {
		return searchDocs(ctx, c, in)
	})

	mcp.AddTool(s, add(&mcp.Tool{
		Name:        "doc_history",
		Description: "List a document's kept versions, the latest first: hash, time (Unix seconds) and word count.",
	}), func(ctx context.Context, _ *mcp.CallToolRequest, in pathArgs) (*mcp.CallToolResult, historyOut, error) {
		return docHistory(ctx, c, in)
	})

	mcp.AddTool(s, add(&mcp.Tool{
		Name:        "doc_version",
		Description: "Read what a document said in one of its versions. It changes nothing.",
	}), func(ctx context.Context, _ *mcp.CallToolRequest, in versionArgs) (*mcp.CallToolResult, versionOut, error) {
		return docVersion(ctx, c, in)
	})

	mcp.AddTool(s, add(&mcp.Tool{
		Name:        "deleted_list",
		Description: "List the deleted documents that can still be restored, the latest first. The reaper purges them for good, after 30 days by default.",
	}), func(ctx context.Context, _ *mcp.CallToolRequest, _ noArgs) (*mcp.CallToolResult, deletedOut, error) {
		out, err := deletedDocs(ctx, c)
		return nil, out, err
	})

	mcp.AddTool(s, add(&mcp.Tool{
		Name:        "doc_restore",
		Description: "Bring a deleted document back to its path, with its history and comments.",
	}), func(ctx context.Context, _ *mcp.CallToolRequest, in pathArgs) (*mcp.CallToolResult, map[string]any, error) {
		return restoreDoc(ctx, c, in)
	})

	mcp.AddTool(s, add(&mcp.Tool{
		Name:        "folder_delete",
		Description: "Remove an empty folder. One that holds documents or folders is refused, so nothing is ever deleted with it.",
	}), func(ctx context.Context, _ *mcp.CallToolRequest, in folderArgs) (*mcp.CallToolResult, map[string]any, error) {
		return deleteFolder(ctx, c, in)
	})

	mcp.AddTool(s, add(&mcp.Tool{
		Name: "comment_orphans",
		Description: "List the comments whose quoted text is no longer in their document, in all documents or in one " +
			"folder or document: open ones, and (archived: true) ones the page put away because their text was gone. " +
			"Comments that somebody resolved are not listed.",
	}), func(ctx context.Context, _ *mcp.CallToolRequest, in orphanArgs) (*mcp.CallToolResult, orphansOut, error) {
		return listOrphans(ctx, c, in)
	})
}
