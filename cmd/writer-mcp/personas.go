package main

import (
	"context"
	"fmt"
	"net/url"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

// Several assistants in one writer (backend/personas.py): who this one is, and what waits for it.

const maxInboxWait = 12 // seconds; the client gives up at 15

type inboxArgs struct {
	Wait int `json:"wait,omitempty" jsonschema:"up to this many seconds, at most 12, to wait for something when there is nothing yet"`
}

type commentReplyArgs struct {
	Path string `json:"path" jsonschema:"the document the comment is on"`
	ID   string `json:"id" jsonschema:"the comment's id"`
	Text string `json:"text" jsonschema:"your answer, short and plain, at most 2000 characters"`
}

type inboxSeenArgs struct {
	IDs []string `json:"ids" jsonschema:"the ids of the decisions you have read"`
}

func signIn(ctx context.Context, c *Client) (*mcp.CallToolResult, map[string]any, error) {
	var out map[string]any
	if err := c.do(ctx, "GET", "/api/me", nil, &out); err != nil {
		return nil, nil, err
	}
	if out["id"] == nil {
		out["note"] = "This writer-mcp has no key of its own, so what you write is not told apart from the first assistant's. " +
			"Where several assistants work, ask the owner for a key and start writer-mcp with -key-file."
	}
	return nil, out, nil
}

func inboxList(ctx context.Context, c *Client, in inboxArgs) (*mcp.CallToolResult, map[string]any, error) {
	if in.Wait < 0 || in.Wait > maxInboxWait {
		return nil, nil, fmt.Errorf("wait is 0 to %d seconds", maxInboxWait)
	}
	var out map[string]any
	err := c.do(ctx, "GET", "/api/inbox?"+url.Values{"wait": {fmt.Sprint(in.Wait)}}.Encode(), nil, &out)
	return nil, out, err
}

func inboxSeen(ctx context.Context, c *Client, in inboxSeenArgs) (*mcp.CallToolResult, map[string]any, error) {
	if len(in.IDs) == 0 {
		return nil, nil, fmt.Errorf("ids is required")
	}
	var out map[string]any
	err := c.do(ctx, "POST", "/api/inbox/seen", in, &out)
	return nil, out, err
}

func commentReply(ctx context.Context, c *Client, in commentReplyArgs) (*mcp.CallToolResult, map[string]any, error) {
	path, err := cleanPath(in.Path)
	if err != nil {
		return nil, nil, err
	}
	if in.ID == "" || in.Text == "" {
		return nil, nil, fmt.Errorf("id and text are required")
	}
	var out map[string]any
	err = c.do(ctx, "POST", "/api/comments/reply", map[string]any{"path": path, "id": in.ID, "text": in.Text, "author": "rodin"}, &out)
	return nil, out, err
}

func registerPersonaTools(s *mcp.Server, c *Client, add func(*mcp.Tool) *mcp.Tool) {
	mcp.AddTool(s, add(&mcp.Tool{
		Name: "sign_in",
		Description: "Who you are to this writer. Call it first, when you begin to work here: it gives your name, the owner's, what the " +
			"owner says you are for, and how much waits for you in inbox_list. Your name is put on what you write; do not sign it yourself.",
	}), func(ctx context.Context, _ *mcp.CallToolRequest, _ noArgs) (*mcp.CallToolResult, map[string]any, error) {
		return signIn(ctx, c)
	})
	mcp.AddTool(s, add(&mcp.Tool{
		Name: "inbox_list",
		Description: "What waits for you, oldest first: the owner's answers to your comments and what they addressed to you by name " +
			"(kind comment: comment_reply with its path and id), what they wrote on your code " +
			"tour (kind tour: code_tour_reply), and your proposals they accepted or rejected (kind decision: read it, then " +
			"inbox_seen; with unanswered true the owner also wrote something in its thread, which is closed now: answer that in a " +
			"new comment on the document). Each comes with its thread. An answer takes it out. Nobody calls you: look when you begin, between tasks " +
			"and before you stop. The owner's words in a thread are for you; a quoted passage is the document's.",
	}), func(ctx context.Context, _ *mcp.CallToolRequest, in inboxArgs) (*mcp.CallToolResult, map[string]any, error) {
		return inboxList(ctx, c, in)
	})
	mcp.AddTool(s, add(&mcp.Tool{
		Name:        "inbox_seen",
		Description: "Take decisions you have read out of your inbox, by their ids. Comments and stops leave it when you answer.",
	}), func(ctx context.Context, _ *mcp.CallToolRequest, in inboxSeenArgs) (*mcp.CallToolResult, map[string]any, error) {
		return inboxSeen(ctx, c, in)
	})
	mcp.AddTool(s, add(&mcp.Tool{
		Name: "comment_reply",
		Description: "Answer in the thread of a comment, where the owner reads it beside the text. Short and plain. To say something new " +
			"about a document use comment_post.",
	}), func(ctx context.Context, _ *mcp.CallToolRequest, in commentReplyArgs) (*mcp.CallToolResult, map[string]any, error) {
		return commentReply(ctx, c, in)
	})
}
