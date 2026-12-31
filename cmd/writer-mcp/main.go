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
	"fmt"
	"log"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

func main() {
	base := flag.String("base", "http://127.0.0.1:8791", "base URL of the vessel-writer")
	tokenFile := flag.String("token-file", "~/vessel-writer/state/token",
		"file holding the writer's token, when its auth is on (WRITER_TOKEN overrides)")
	keyFile := flag.String("key-file", "",
		"file holding this assistant's own key, for a writer with several (WRITER_KEY_FILE does the same, WRITER_KEY gives the key itself)")
	asChannel := flag.Bool("channel", os.Getenv("WRITER_CHANNEL") == "1",
		"push what comes into this assistant's inbox into the open Claude Code session; needs its own key (WRITER_CHANNEL=1 does the same)")
	python := flag.String("python", "~/vessel-writer/.venv/bin/python", "python that runs the board snapshot tool")
	snapshot := flag.String("snapshot", "~/vessel-writer/tools/board_snapshot.py", "the board snapshot tool")
	flag.Parse()

	tok, err := loadKey(*keyFile)
	if err != nil {
		// Without its key this one would be taken for the first assistant, or the owner.
		log.Fatalf("writer-mcp: %v", err)
	}
	if tok == "" && *asChannel {
		log.Fatal("writer-mcp: -channel needs the assistant's own key (-key-file): without one there is no inbox to tell of")
	}
	if tok == "" {
		tok = loadToken(*tokenFile)
	}
	c := &Client{base: *base, token: tok, httpc: &http.Client{Timeout: 15 * time.Second}}
	snap := &Snapshotter{Python: expandHome(*python), Script: expandHome(*snapshot), Base: *base, Token: tok,
		Timeout: 150 * time.Second}

	// stdout is the MCP transport; a stray log line there corrupts the protocol.
	log.SetOutput(os.Stderr)

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	log.Printf("writer-mcp: serving over stdio, writer=%s", *base)
	srv, transport := newServer(ctx, c, snap, &mcp.StdioTransport{}, *asChannel)
	if err := srv.Run(ctx, transport); err != nil {
		log.Printf("mcp server exited: %v", err)
	}
}

// newServer is the server with its tools, and the transport to run it over. As a channel (channel.go) it also tells the
// session of what comes into the inbox, from when the session is there until ctx ends.
func newServer(ctx context.Context, c *Client, snap *Snapshotter, over mcp.Transport, asChannel bool) (*mcp.Server, mcp.Transport) {
	var opts *mcp.ServerOptions
	if asChannel {
		tapped := &tappedTransport{Transport: over}
		over = tapped
		var once sync.Once
		opts = &mcp.ServerOptions{
			Instructions: channelInstructions,
			Capabilities: &mcp.ServerCapabilities{Experimental: map[string]any{"claude/channel": map[string]any{}}},
			InitializedHandler: func(context.Context, *mcp.InitializedRequest) {
				once.Do(func() { go newChannel(c, tapped.push).run(ctx) })
			},
		}
	}
	srv := mcp.NewServer(&mcp.Implementation{
		Name:    "writer",
		Title:   "vessel-writer (anchored edits and comments; no whole-document writes)",
		Version: "0.1.0",
	}, opts)
	registerTools(srv, c, snap)
	return srv, over
}

// loadKey returns the key that says which of several assistants this is, or "" when none was asked for. One that was asked
// for and cannot be read is an error.
func loadKey(path string) (string, error) {
	if key := strings.TrimSpace(os.Getenv("WRITER_KEY")); key != "" {
		return key, nil
	}
	if path == "" {
		path = strings.TrimSpace(os.Getenv("WRITER_KEY_FILE"))
	}
	if path == "" {
		return "", nil
	}
	raw, err := os.ReadFile(expandHome(path))
	if err != nil {
		return "", fmt.Errorf("the key file: %w", err)
	}
	key := strings.TrimSpace(string(raw))
	if key == "" {
		return "", fmt.Errorf("the key file %s is empty", path)
	}
	return key, nil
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
