package main

import (
	"context"
	"fmt"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

// Guided tours of code changes (backend/extensions/tour.py). These types give the model the shape; the writer checks
// what is in it and says everything that is wrong at once, so little is checked here.

type tourStop struct {
	Title string `json:"title" jsonschema:"a few words, at most 100 characters"`
	Note  string `json:"note" jsonschema:"what changed here and why, short and plain, at most 1500 characters; put code names in backticks"`
	File  string `json:"file" jsonschema:"the file's path inside the repository, e.g. src/app.py"`
	Lines []int  `json:"lines" jsonschema:"[from, to], counted from 1, in the file on the stop's side"`
	Side  string `json:"side,omitempty" jsonschema:"after (the default): the lines are in the changed file; before: in the file as it was, e.g. to show what was removed"`
}

type codeTourArgs struct {
	ID    string     `json:"id" jsonschema:"a short name for this tour, letters, digits and . _ : # / -; send the same one to correct the tour that is running"`
	Title string     `json:"title" jsonschema:"what the change is, at most 100 characters"`
	Repo  string     `json:"repo" jsonschema:"the repository's folder, an absolute path where VS Code runs"`
	Base  string     `json:"base" jsonschema:"the git revision from before the change, e.g. main or a commit"`
	Head  string     `json:"head,omitempty" jsonschema:"the git revision with the change; omit for the files as they are now"`
	Stops []tourStop `json:"stops" jsonschema:"1 to 60 stops, in the order to read them"`
}

type codeTourGoArgs struct {
	N  int    `json:"n,omitempty" jsonschema:"the number of the stop to go to, from 1"`
	To string `json:"to,omitempty" jsonschema:"next or back, instead of n"`
}

type codeTourReplyArgs struct {
	Tour string `json:"tour,omitempty" jsonschema:"the id of the tour you answer on, so that an answer never lands on another one"`
	N    int    `json:"n" jsonschema:"the number of the stop, from 1"`
	Text string `json:"text" jsonschema:"your message, short and plain, at most 2000 characters"`
}

func codeTour(ctx context.Context, c *Client, in codeTourArgs) (*mcp.CallToolResult, map[string]any, error) {
	var out map[string]any
	err := c.do(ctx, "POST", "/api/tour", in, &out)
	return nil, out, err
}

func codeTourGo(ctx context.Context, c *Client, in codeTourGoArgs) (*mcp.CallToolResult, map[string]any, error) {
	if (in.N == 0) == (in.To == "") {
		return nil, nil, fmt.Errorf("give n or to, one of them")
	}
	if in.To != "" && in.To != "next" && in.To != "back" {
		return nil, nil, fmt.Errorf("to must be next or back, got %q", in.To)
	}
	var out map[string]any
	err := c.do(ctx, "POST", "/api/tour/go", in, &out)
	return nil, out, err
}

func codeTourReply(ctx context.Context, c *Client, in codeTourReplyArgs) (*mcp.CallToolResult, map[string]any, error) {
	if in.N < 1 || in.Text == "" {
		return nil, nil, fmt.Errorf("n and text are required")
	}
	var out map[string]any
	err := c.do(ctx, "POST", "/api/tour/reply", in, &out)
	return nil, out, err
}

func codeTourGet(ctx context.Context, c *Client) (*mcp.CallToolResult, map[string]any, error) {
	var out map[string]any
	err := c.do(ctx, "GET", "/api/tour", nil, &out)
	return nil, out, err
}

type codeShowArgs struct {
	File  string `json:"file" jsonschema:"the file, an absolute path on the machine or in the container where VS Code runs"`
	Lines []int  `json:"lines" jsonschema:"[from, to], counted from 1"`
}

func codeShow(ctx context.Context, c *Client, in codeShowArgs) (*mcp.CallToolResult, map[string]any, error) {
	var out map[string]any
	err := c.do(ctx, "POST", "/api/code/show", in, &out)
	return nil, out, err
}

const codeShowDescription = "Put some lines of code in front of the owner: their page brings Code up, VS Code opens the file " +
	"and lights the lines. For a quick \"where does this happen?\" or when you are talking about particular lines; for a " +
	"whole change use code_tour. Read the file first so that the lines are right, and say in the chat what they are looking at.\n" +
	"It only acts while the owner is in the chat, with Follow on; the lights go with Escape in the file or your next one. " +
	"The answer comes after some seconds, up to 15 where VS Code has to start. shown true: the lines are lit. shown false: " +
	"reason says why, so tell them, and do not call again and again. shown null: nobody answered, so say neither that it " +
	"worked nor that it failed.\n" +
	"The owner can ask about lines too: such a message in the chat starts with a quote that names the file and the lines."

const codeTourDescription = "Start a guided tour of a change you made to code, or replace the one there is: the owner " +
	"walks through it in VS Code inside their writer (Code, beside Morning), one stop at a time, each with the " +
	"before and after and your note on the lines. There is one tour at a time, and it starts on stop 1.\n" +
	"Use it when the owner asks to be shown a change. Put the stops in the order that explains it best, not the order " +
	"of the files, and only the places worth reading. Write short plain notes: what changed and why, a few sentences, " +
	"no headings or lists. Read the files first so that lines are right.\n" +
	"Then tell them it is there, and wait: the owner moves with Next and Back. Do not go on to another stop until " +
	"they ask, and answer what they write on a stop with code_tour_reply before anything else.\n" +
	"Sending the same id again corrects the tour: it stays on its stop, and a stop with the same file and title keeps " +
	"its conversation. A refused tour changes nothing and the answer lists every problem. Put no secrets in a note."

func registerTourTools(s *mcp.Server, c *Client, add func(*mcp.Tool) *mcp.Tool) {
	mcp.AddTool(s, add(&mcp.Tool{Name: "code_show", Description: codeShowDescription}),
		func(ctx context.Context, _ *mcp.CallToolRequest, in codeShowArgs) (*mcp.CallToolResult, map[string]any, error) {
			return codeShow(ctx, c, in)
		})

	mcp.AddTool(s, add(&mcp.Tool{Name: "code_tour", Description: codeTourDescription}),
		func(ctx context.Context, _ *mcp.CallToolRequest, in codeTourArgs) (*mcp.CallToolResult, map[string]any, error) {
			return codeTour(ctx, c, in)
		})

	mcp.AddTool(s, add(&mcp.Tool{
		Name: "code_tour_go",
		Description: "Move the running tour to a stop, by number (n) or to the next or back one (to). Only when the owner " +
			"asks: otherwise wait for them, they move it themselves. The answer comes after a few seconds: shown true " +
			"means VS Code has it open; shown false gives why, and where VS Code did not answer it is not known whether " +
			"it is showing, so do not say it failed.",
	}), func(ctx context.Context, _ *mcp.CallToolRequest, in codeTourGoArgs) (*mcp.CallToolResult, map[string]any, error) {
		return codeTourGo(ctx, c, in)
	})

	mcp.AddTool(s, add(&mcp.Tool{
		Name: "code_tour_reply",
		Description: "Write in the conversation on one stop of the tour, where the owner reads it beside the code: an " +
			"answer to what they wrote there. Short and plain. Then wait for them before going on.",
	}), func(ctx context.Context, _ *mcp.CallToolRequest, in codeTourReplyArgs) (*mcp.CallToolResult, map[string]any, error) {
		return codeTourReply(ctx, c, in)
	})

	mcp.AddTool(s, add(&mcp.Tool{
		Name: "code_tour_get",
		Description: "Read the tour there is, or null: its stops, the stop it is on (at), whether it is open or ended, " +
			"and what was written on each stop. delivered false on the owner's message means it never reached you any " +
			"other way.",
	}), func(ctx context.Context, _ *mcp.CallToolRequest, _ noArgs) (*mcp.CallToolResult, map[string]any, error) {
		return codeTourGet(ctx, c)
	})
}
