package main

import (
	"context"
	"fmt"
	"strings"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

// doc_show (backend/extensions/show.py): the assistant points the owner at a document and at places in it. The writer
// finds the quotes and says which it found; what it checks is not checked again here.

type showPassage struct {
	Quote      string `json:"quote" jsonschema:"the exact text in the document to mark"`
	Note       string `json:"note,omitempty" jsonschema:"a few words shown beside its number, at most 80 characters"`
	Before     string `json:"before,omitempty" jsonschema:"words that come just before it, to say which one when the quote is there more than once"`
	Occurrence int    `json:"occurrence,omitempty" jsonschema:"which one when the quote is there more than once, counting from 1"`
}

type showArgs struct {
	Path       string        `json:"path,omitempty" jsonschema:"the document to show, as the structure listing prints it; not needed with morning or clear"`
	Heading    string        `json:"heading,omitempty" jsonschema:"a heading's words: without passages, its whole section stays bright"`
	Quote      string        `json:"quote,omitempty" jsonschema:"exact text to scroll to, without numbering it"`
	Before     string        `json:"before,omitempty" jsonschema:"with quote: words that come just before it"`
	Occurrence int           `json:"occurrence,omitempty" jsonschema:"with quote: which one, counting from 1"`
	Passages   []showPassage `json:"passages,omitempty" jsonschema:"up to 8 passages to mark, numbered in this order"`
	Morning    bool          `json:"morning,omitempty" jsonschema:"show the Morning page instead of a document, with date and row or neither"`
	Date       string        `json:"date,omitempty" jsonschema:"with morning: the day, e.g. 2026-12-29; omit for the latest"`
	Row        string        `json:"row,omitempty" jsonschema:"with morning: the id of the row to go to, as morning_get gives it"`
	Clear      bool          `json:"clear,omitempty" jsonschema:"take the marks off; give nothing else"`
}

const maxShown = 8

const showDescription = "Put a document, and a place in it, in front of the owner: their page opens it, scrolls there, " +
	"keeps the section or passages bright, dims the rest and marks each passage. Use it when you are talking about a " +
	"particular passage or section and they should be looking at it: sparingly, when pointing at something under " +
	"discussion or when they ask to be taken there, never for every mention. Say in the chat what you are pointing at; " +
	"with more than one passage they are numbered 1, 2, 3 on the page in the order you give them, so say \"look at 2\". " +
	"A few words of note are shown beside each number.\n" +
	"With morning true it is the Morning page that is put in front, at a row of it if you give one, which is marked for a " +
	"moment. The needs there are numbered as morning_get and morning_put give them under numbers, so say \"number 2\". A " +
	"row that is private is not shown while the owner hides what is private.\n" +
	"It only acts while the owner is in the chat beside their document. Anywhere else (they are writing, or in another " +
	"window or app), or with Follow switched off, nothing moves and nothing is kept for later.\n" +
	"The answer says what came of it, after a few seconds. shown true: a page has it lit and in sight, which is not " +
	"proof that they have read it. shown false: reason says why, so tell them or wait until they are back in the chat; " +
	"do not call again and again. shown null: no page answered, so you do not know either way, and must not say that it " +
	"failed or that it worked. pages is how many were open. lit and missed are by passage number; times says how often a " +
	"quote occurs, and where that is more than once the first is marked, so give before or occurrence to choose.\n" +
	"The marks follow the text while you or they rewrite it, and go with Escape, your next doc_show, or clear."

func showDoc(ctx context.Context, c *Client, in showArgs) (*mcp.CallToolResult, map[string]any, error) {
	if in.Clear {
		if in.Heading != "" || in.Quote != "" || len(in.Passages) > 0 || in.Morning {
			return nil, nil, fmt.Errorf("clear takes nothing else")
		}
		in = showArgs{Clear: true}
	} else if in.Morning {
		if in.Path != "" || in.Heading != "" || in.Quote != "" || len(in.Passages) > 0 {
			return nil, nil, fmt.Errorf("morning takes a date and a row, and nothing of a document")
		}
	} else if in.Date != "" || in.Row != "" {
		return nil, nil, fmt.Errorf("date and row are for the Morning page: give morning true with them")
	} else {
		path, err := cleanPath(in.Path)
		if err != nil {
			return nil, nil, err
		}
		in.Path = path
		if len(in.Passages) > maxShown {
			return nil, nil, fmt.Errorf("at most %d passages, got %d", maxShown, len(in.Passages))
		}
		for n, p := range in.Passages {
			if strings.TrimSpace(p.Quote) == "" {
				return nil, nil, fmt.Errorf("passage %d: quote is missing", n+1)
			}
		}
	}
	var out map[string]any
	err := c.do(ctx, "POST", "/api/show", in, &out)
	return nil, out, err
}

func registerShowTools(s *mcp.Server, c *Client, add func(*mcp.Tool) *mcp.Tool) {
	mcp.AddTool(s, add(&mcp.Tool{Name: "doc_show", Description: showDescription}),
		func(ctx context.Context, _ *mcp.CallToolRequest, in showArgs) (*mcp.CallToolResult, map[string]any, error) {
			return showDoc(ctx, c, in)
		})
}
