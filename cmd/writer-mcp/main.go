// Command writer-mcp is the agent-facing adapter for the vessel-writer. It
// speaks MCP over stdio and translates tool calls into HTTP requests against
// the writer's local API.
//
// Why this exists. Before it, every read of a document was a hand-assembled
// curl with a throwaway Python parser piped onto the end. That has three costs:
// a schema change surfaces as empty output rather than an error, nothing
// accumulates between sessions, and relayC — which is meant to be the client —
// got talked to over raw HTTP while its owner used a real UI.
//
// Documents are the owner's prose. The model writes into a draft through
// comments and through doc_edit, whose edits are anchored to quoted text and
// change only that span. doc_replace rewrites a whole document, when the owner
// asks for that, and only over the exact text the model has read; what it
// replaces stays in the history. There is no tool that writes over a document
// unseen, and none that deletes one for good.
package main

import (
	"context"
	"flag"
	"log"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

func main() {
	base := flag.String("base", "http://127.0.0.1:8791", "base URL of the vessel-writer")
	tokenFile := flag.String("token-file", "~/vessel-writer/state/token",
		"file holding the writer's token, when its auth is on (WRITER_TOKEN overrides)")
	python := flag.String("python", "~/vessel-writer/.venv/bin/python", "python that runs the board snapshot tool")
	snapshot := flag.String("snapshot", "~/vessel-writer/tools/board_snapshot.py", "the board snapshot tool")
	flag.Parse()

	tok := loadToken(*tokenFile)
	c := &Client{base: *base, token: tok, httpc: &http.Client{Timeout: 15 * time.Second}}
	snap := &Snapshotter{Python: expandHome(*python), Script: expandHome(*snapshot), Base: *base, Token: tok,
		Timeout: 150 * time.Second}

	srv := mcp.NewServer(&mcp.Implementation{
		Name:    "writer",
		Title:   "vessel-writer (anchored edits and comments; no whole-document writes)",
		Version: "0.1.0",
	}, nil)

	registerTools(srv, c, snap)

	// stdout is the MCP transport; a stray log line there corrupts the protocol.
	log.SetOutput(os.Stderr)

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	log.Printf("writer-mcp: serving over stdio, writer=%s", *base)
	if err := srv.Run(ctx, &mcp.StdioTransport{}); err != nil {
		log.Printf("mcp server exited: %v", err)
	}
}

// loadToken returns the writer's token, or "" when none is configured, in
// which case requests go out without one, as they do to a writer with auth off.
func loadToken(path string) string {
	if t := strings.TrimSpace(os.Getenv("WRITER_TOKEN")); t != "" {
		return t
	}
	raw, err := os.ReadFile(expandHome(path))
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(raw))
}

func expandHome(path string) string {
	if rest, ok := strings.CutPrefix(path, "~/"); ok {
		if home, err := os.UserHomeDir(); err == nil {
			return filepath.Join(home, rest)
		}
	}
	return path
}
