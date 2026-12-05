package main

import (
	"context"
	"fmt"
	"strconv"
	"strings"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

// Lessons are the writer's MUD room: the assistant narrates a world, builds
// the player's sheet out of panels, and talks to him out of character, while
// the player acts on the page. The player's own moves (his lines, his shell,
// widget actions) are refused to bearer callers by the writer itself, so
// there is no tool here that can speak or type as him.

type lessonShell struct {
	Container string   `json:"container" jsonschema:"sandbox container: a lesson-* name or kali-ctf. Create it first with podman"`
	User      string   `json:"user,omitempty" jsonschema:"user inside the container"`
	Cwd       string   `json:"cwd,omitempty" jsonschema:"working directory inside the container"`
	Command   []string `json:"command,omitempty" jsonschema:"what runs, default /bin/bash -l; e.g. [psql]"`
	Label     string   `json:"label,omitempty" jsonschema:"the button's in-world wording, e.g. Jack into the ledger"`
}

type lessonPanelOp struct {
	Op     string       `json:"op,omitempty" jsonschema:"set (create or replace, the default), patch (change only the fields given), append (add items to a list or log), remove"`
	ID     string       `json:"id" jsonschema:"panel id: letters, digits, - or _"`
	Title  string       `json:"title,omitempty" jsonschema:"heading on the panel"`
	Tab    string       `json:"tab,omitempty" jsonschema:"which sheet tab it sits in, e.g. Gear, People, Map; default Info"`
	Widget string       `json:"widget,omitempty" jsonschema:"list, kv, text, tree, gauge, timer, log, html, shell, notes (a notebook the player writes in; lesson_state shows its text), or map"`
	Badge  string       `json:"badge,omitempty" jsonschema:"short tag in the heading, e.g. 3/5"`
	Order  *int         `json:"order,omitempty" jsonschema:"sort position within the tab"`
	Data   any          `json:"data,omitempty" jsonschema:"list: [string | {label, sub?, icon?, state? (new, active, locked, spent)}]; kv: {key: value}; text: markdown string; tree: [{name, note?, children?}]; gauge: {value, max, label?}; timer: {ends_at (ISO time), label?}; log: [lines]; map: {rooms: [{id, name, x, y (grid cells), visited?, seen?}], links?: [[room, room, sea?]], here?: room, goal?: room he is heading for, markers?: [{room, label, note?, glyph?, kind? (person, danger, clue), ref?: {panel, item?}}]}, only what the player has reached or seen; html: any JSON, given to the widget as lesson.data"`
	HTML   string       `json:"html,omitempty" jsonschema:"html widget only: a fragment run in a sandboxed iframe with no network. Script sees lesson.data, sets lesson.onData = fn for updates, and calls lesson.act(value) to send the player's action to you. Theme colours are CSS vars --paper --ink --ink-soft --accent --side --hair --ok --bad"`
	Shell  *lessonShell `json:"shell,omitempty" jsonschema:"shell widget only: the sandbox this item opens"`
	Items  []any        `json:"items,omitempty" jsonschema:"append only: items to add"`
}

type lessonExit struct {
	To     string `json:"to" jsonschema:"the place it leads to; it may not be in the atlas yet (a path into fog)"`
	Label  string `json:"label,omitempty" jsonschema:"how the exit reads, e.g. up the hill; default the place's name"`
	By     string `json:"by,omitempty" jsonschema:"land (default) or sea, drawn dashed"`
	Hidden bool   `json:"hidden,omitempty" jsonschema:"not offered to the player yet"`
}

type lessonThing struct {
	ID    string         `json:"id,omitempty" jsonschema:"stable id, if a panel item refers to it"`
	Label string         `json:"label" jsonschema:"what it is, e.g. The fisherman"`
	Note  string         `json:"note,omitempty" jsonschema:"one line he sees when he picks it"`
	Kind  string         `json:"kind,omitempty" jsonschema:"person, danger, clue, or empty for an item"`
	Ref   map[string]any `json:"ref,omitempty" jsonschema:"{panel, item?}: the entry on the sheet it opens"`
}

type lessonPlace struct {
	ID      string        `json:"id" jsonschema:"place id: letters, digits, - or _"`
	Name    string        `json:"name,omitempty" jsonschema:"its name in the world"`
	X       *int          `json:"x,omitempty" jsonschema:"grid column, neighbours one apart"`
	Y       *int          `json:"y,omitempty" jsonschema:"grid row; up is negative"`
	Desc    string        `json:"desc,omitempty" jsonschema:"what he sees there, in the lesson markup; shown on the Here tab"`
	Seen    *bool         `json:"seen,omitempty" jsonschema:"seen from afar but not yet visited, drawn dashed"`
	Exits   []lessonExit  `json:"exits,omitempty" jsonschema:"ways out, offered as buttons above his line"`
	Things  []lessonThing `json:"things,omitempty" jsonschema:"people, items and clues here, drawn as markers on the map"`
	Actions []string      `json:"actions,omitempty" jsonschema:"what he can do here, offered as buttons, e.g. Read the book"`
}

type lessonAtlasArgs struct {
	Places []lessonPlace `json:"places,omitempty" jsonschema:"places to add, or fields to change on known ones; only what he has reached or seen"`
	Remove []string      `json:"remove,omitempty" jsonschema:"place ids to drop"`
	Here   string        `json:"here,omitempty" jsonschema:"move him here; marks it visited"`
	Goal   *string       `json:"goal,omitempty" jsonschema:"where he is heading now; empty string clears it"`
}

type lessonStartArgs struct {
	Title     string           `json:"title" jsonschema:"the lesson's name in-world"`
	World     string           `json:"world,omitempty" jsonschema:"the setting, one line"`
	Topic     string           `json:"topic,omitempty" jsonschema:"what is really being taught, e.g. Postgres RBAC"`
	Objective string           `json:"objective,omitempty" jsonschema:"what the player is trying to do, shown in the header"`
	Intro     string           `json:"intro,omitempty" jsonschema:"opening scene, in the lesson markup"`
	Look      string           `json:"look,omitempty" jsonschema:"plain (default), book or terminal; see lesson_look"`
	Atlas     *lessonAtlasArgs `json:"atlas,omitempty" jsonschema:"the first places, where he starts (here) and where he is heading (goal)"`
	Panels    []lessonPanelOp  `json:"panels,omitempty" jsonschema:"the starting sheet"`
}

type lessonNarrateArgs struct {
	Text    string           `json:"text,omitempty" jsonschema:"what happens, in the lesson markup: **bold**, *italic*, ~~struck~~, backticks for code, {effect:text} with effect jitter, wave, glow, flicker, fade, whisper, shout, ink, caps or redact; paragraphs '## ' chapter, '> ' read-aloud, '---' scene break. Style guide: docs/lessons-style.md. May be empty when only panels change"`
	Style   string           `json:"style,omitempty" jsonschema:"narration (default), scene, dialogue, system, success or failure"`
	Speaker string           `json:"speaker,omitempty" jsonschema:"dialogue: who is talking"`
	To      string           `json:"to,omitempty" jsonschema:"a person's id in the world: the line goes into that person's conversation window instead of the story. Set it when answering a '[lesson <id> · to <person>]' message, with speaker set to their name"`
	Panels  []lessonPanelOp  `json:"panels,omitempty" jsonschema:"panel changes applied with this narration, all or none"`
	Atlas   *lessonAtlasArgs `json:"atlas,omitempty" jsonschema:"move him (here), reveal places, change his goal, with this narration, all or none"`
}

type lessonLookArgs struct {
	Look string `json:"look" jsonschema:"plain, book (serif pages, drop caps, chapter ornaments) or terminal (monospace)"`
}

type lessonSayArgs struct {
	Text string `json:"text" jsonschema:"out of character, to the side chat: hints, teaching, check-ins"`
}

type lessonPanelsArgs struct {
	Ops []lessonPanelOp `json:"ops" jsonschema:"panel changes, checked as one batch and applied all or none"`
}

type lessonSkill struct {
	Name  string `json:"name" jsonschema:"the skill, e.g. GRANT and REVOKE"`
	Level int    `json:"level,omitempty" jsonschema:"1-10; a level never goes down"`
	Note  string `json:"note,omitempty" jsonschema:"what he showed to earn it"`
}

type lessonSheetArgs struct {
	Set    map[string]any `json:"set,omitempty" jsonschema:"character sheet fields to set; the sheet outlives lessons"`
	Unset  []string       `json:"unset,omitempty" jsonschema:"fields to remove"`
	Skills []lessonSkill  `json:"skills,omitempty" jsonschema:"skills earned"`
}

type lessonEndArgs struct {
	Summary string        `json:"summary" jsonschema:"what he did, what he learned, what to work on next; markdown"`
	Skills  []lessonSkill `json:"skills,omitempty" jsonschema:"skills earned in this lesson"`
}

type lessonResumeArgs struct {
	Session string `json:"session" jsonschema:"the paused lesson's id, from lesson_state or the start reply"`
}

type lessonStateArgs struct {
	After int `json:"after,omitempty" jsonschema:"only events after this seq; 0 for the latest"`
	Limit int `json:"limit,omitempty" jsonschema:"at most this many events, default 30"`
}

type lessonRecallArgs struct {
	Query   string `json:"query" jsonschema:"what to look for, by meaning, across every past lesson"`
	Limit   int    `json:"limit,omitempty" jsonschema:"default 8"`
	Session string `json:"session,omitempty" jsonschema:"only this lesson"`
}

type lessonLine struct {
	Match  string   `json:"match" jsonschema:"a pattern (regular expression, any case) of the words that bring this answer, e.g. library|books"`
	Say    any      `json:"say" jsonschema:"what they answer: one line, or a list of lines"`
	Repeat bool     `json:"repeat,omitempty" jsonschema:"answer every time, not just the first"`
	When   []string `json:"when,omitempty" jsonschema:"flags that must be set first"`
	Unless []string `json:"unless,omitempty" jsonschema:"flags that turn it off"`
	Set    []string `json:"set,omitempty" jsonschema:"flags it sets"`
}

type lessonPersonRemove struct {
	Lines  []string `json:"lines,omitempty" jsonschema:"patterns of lines to drop"`
	Topics []string `json:"topics,omitempty" jsonschema:"ids of topics to drop"`
}

type lessonPersonArgs struct {
	ID       string              `json:"id" jsonschema:"the person's id in the world (an npc thing)"`
	Greeting any                 `json:"greeting,omitempty" jsonschema:"what they say when the player opens their window or bumps them and nothing new is due: a line or a list of lines; empty to drop it"`
	Lines    []lessonLine        `json:"lines,omitempty" jsonschema:"answers to what the player types in their window; one with the same match is replaced"`
	Topics   []map[string]any    `json:"topics,omitempty" jsonschema:"their dialogue tree, offered as buttons: [{id, label (what the player asks), say (a line or lines), topics? (offered after this one), set?, needs?, unless?}]; one with the same id is replaced"`
	Persona  map[string]any      `json:"persona,omitempty" jsonschema:"how they talk, for the lines you improvise: {voice, vocabulary, interests, habits, never, lines (samples)}"`
	Remove   *lessonPersonRemove `json:"remove,omitempty" jsonschema:"lines and topics to take out"`
	Version  string              `json:"version,omitempty" jsonschema:"the version from an earlier reply: refuse if the script changed since (writes are merged either way)"`
}

type lessonThingArgs struct {
	ID       string   `json:"id" jsonschema:"the thing's id in the world"`
	Text     string   `json:"text,omitempty" jsonschema:"what it says when read, shown on a card"`
	Actions  []string `json:"actions,omitempty" jsonschema:"its menu on right-click or long press: talk, read, look, use"`
	Note     string   `json:"note,omitempty" jsonschema:"one line on what it is, shown by Look"`
	Portrait string   `json:"portrait,omitempty" jsonschema:"a person's picture for their window: a data:image/png (or jpeg, webp, gif) base64 URI of at most 60 KB once decoded; kept as a file beside the world, not in the map"`
	Clear    []string `json:"clear,omitempty" jsonschema:"fields to remove: text, actions, note or portrait"`
	Version  string   `json:"version,omitempty" jsonschema:"the version from an earlier reply: refuse if the world changed since (writes are merged either way)"`
}

var lessonWidgets = map[string]bool{"list": true, "kv": true, "text": true, "tree": true, "gauge": true,
	"timer": true, "log": true, "html": true, "shell": true, "notes": true, "map": true}

// checkPanelOps refuses what is certainly wrong before the call goes out;
// sizes, sandbox names and what exists are the writer's to judge.
func checkPanelOps(ops []lessonPanelOp) error {
	for i, op := range ops {
		where := fmt.Sprintf("panel op %d", i+1)
		if strings.TrimSpace(op.ID) == "" {
			return fmt.Errorf("%s: id is required", where)
		}
		kind := op.Op
		if kind == "" {
			kind = "set"
		}
		switch kind {
		case "set":
			if !lessonWidgets[op.Widget] {
				return fmt.Errorf("%s (%s): set needs widget: list, kv, text, tree, gauge, timer, log, html, shell or notes", where, op.ID)
			}
			if op.Widget == "html" && op.HTML == "" {
				return fmt.Errorf("%s (%s): an html widget needs html", where, op.ID)
			}
			if op.Widget == "shell" && (op.Shell == nil || op.Shell.Container == "") {
				return fmt.Errorf("%s (%s): a shell widget needs shell.container", where, op.ID)
			}
		case "patch", "remove":
		case "append":
			if len(op.Items) == 0 {
				return fmt.Errorf("%s (%s): append needs items", where, op.ID)
			}
		default:
			return fmt.Errorf("%s: op must be set, patch, append or remove, got %q", where, op.Op)
		}
	}
	return nil
}

func registerLessonTools(s *mcp.Server, c *Client, add func(*mcp.Tool) *mcp.Tool) {
	post := func(ctx context.Context, path string, body any) (map[string]any, error) {
		var out map[string]any
		err := c.do(ctx, "POST", path, body, &out)
		return out, err
	}

	mcp.AddTool(s, add(&mcp.Tool{
		Name: "lesson_start",
		Description: "Start a lesson in the writer's MUD room (/writer/lessons): a world, what it really teaches, " +
			"the player's objective, an opening scene and the starting sheet of panels. Pauses any lesson " +
			"running. The player's lines then arrive as injected '[lesson <id> · world]' messages; answer " +
			"them with lesson_narrate, never the relay reply. Every event is recorded for good.",
	}), func(ctx context.Context, _ *mcp.CallToolRequest, in lessonStartArgs) (*mcp.CallToolResult, map[string]any, error) {
		if strings.TrimSpace(in.Title) == "" {
			return nil, nil, fmt.Errorf("title is required")
		}
		if err := checkPanelOps(in.Panels); err != nil {
			return nil, nil, err
		}
		out, err := post(ctx, "/api/lessons/start", in)
		return nil, out, err
	})

	mcp.AddTool(s, add(&mcp.Tool{
		Name: "lesson_narrate",
		Description: "Tell the story: what the player sees and how the world answers his move. Can change " +
			"panels in the same call (an item gained, a door now open), applied all or none. With to, it is a " +
			"person's answer in their own conversation window: their thread, not the story.",
	}), func(ctx context.Context, _ *mcp.CallToolRequest, in lessonNarrateArgs) (*mcp.CallToolResult, map[string]any, error) {
		if strings.TrimSpace(in.Text) == "" && len(in.Panels) == 0 && in.Atlas == nil {
			return nil, nil, fmt.Errorf("narrate needs text, panels, an atlas change, or some of each")
		}
		if err := checkPanelOps(in.Panels); err != nil {
			return nil, nil, err
		}
		out, err := post(ctx, "/api/lessons/narrate", in)
		return nil, out, err
	})

	mcp.AddTool(s, add(&mcp.Tool{
		Name:        "lesson_say",
		Description: "Speak to the player out of character, in the floating side chat: hints, the real concept behind a scene, a check-in.",
	}), func(ctx context.Context, _ *mcp.CallToolRequest, in lessonSayArgs) (*mcp.CallToolResult, map[string]any, error) {
		if strings.TrimSpace(in.Text) == "" {
			return nil, nil, fmt.Errorf("text is required")
		}
		out, err := post(ctx, "/api/lessons/say", in)
		return nil, out, err
	})

	mcp.AddTool(s, add(&mcp.Tool{
		Name: "lesson_atlas",
		Description: "The lesson's places: where the player is, where he is heading, and what he has found. The page " +
			"draws the map, the Here tab and the exit and action buttons above his line from it. Move him with " +
			"here whenever he goes somewhere (or use atlas on lesson_narrate to move him with the scene).",
	}), func(ctx context.Context, _ *mcp.CallToolRequest, in lessonAtlasArgs) (*mcp.CallToolResult, map[string]any, error) {
		if len(in.Places) == 0 && len(in.Remove) == 0 && in.Here == "" && in.Goal == nil {
			return nil, nil, fmt.Errorf("nothing to change: give places, remove, here or goal")
		}
		out, err := post(ctx, "/api/lessons/atlas", in)
		return nil, out, err
	})

	mcp.AddTool(s, add(&mcp.Tool{
		Name:        "lesson_look",
		Description: "Change how the lessons page dresses the running lesson: plain, book or terminal. Pick the one that suits the world; the player chooses his own typeface on top.",
	}), func(ctx context.Context, _ *mcp.CallToolRequest, in lessonLookArgs) (*mcp.CallToolResult, map[string]any, error) {
		switch in.Look {
		case "plain", "book", "terminal":
		default:
			return nil, nil, fmt.Errorf("look must be plain, book or terminal")
		}
		out, err := post(ctx, "/api/lessons/look", in)
		return nil, out, err
	})

	mcp.AddTool(s, add(&mcp.Tool{
		Name: "lesson_panels",
		Description: "Reshape the player's sheet without narrating: add, patch, append to or remove panels. " +
			"Widgets: list, kv, text, tree, gauge, timer, log, map (rooms that fill in as he explores, with " +
			"markers that open an entry on the sheet), shell (an item that opens a real terminal into " +
			"a sandbox container), or html for anything else, written on the spot.",
	}), func(ctx context.Context, _ *mcp.CallToolRequest, in lessonPanelsArgs) (*mcp.CallToolResult, map[string]any, error) {
		if len(in.Ops) == 0 {
			return nil, nil, fmt.Errorf("at least one op is required")
		}
		if err := checkPanelOps(in.Ops); err != nil {
			return nil, nil, err
		}
		out, err := post(ctx, "/api/lessons/panels", map[string]any{"ops": in.Ops})
		return nil, out, err
	})

	mcp.AddTool(s, add(&mcp.Tool{
		Name:        "lesson_sheet",
		Description: "Update the player's character sheet and skills, which persist across lessons (the campaign).",
	}), func(ctx context.Context, _ *mcp.CallToolRequest, in lessonSheetArgs) (*mcp.CallToolResult, map[string]any, error) {
		if len(in.Set) == 0 && len(in.Unset) == 0 && len(in.Skills) == 0 {
			return nil, nil, fmt.Errorf("nothing to change: give set, unset or skills")
		}
		out, err := post(ctx, "/api/lessons/sheet", in)
		return nil, out, err
	})

	mcp.AddTool(s, add(&mcp.Tool{
		Name:        "lesson_resume",
		Description: "Bring back a paused lesson (starting a new one pauses the running one), with its sheet, shells and story.",
	}), func(ctx context.Context, _ *mcp.CallToolRequest, in lessonResumeArgs) (*mcp.CallToolResult, map[string]any, error) {
		if strings.TrimSpace(in.Session) == "" {
			return nil, nil, fmt.Errorf("session is required")
		}
		out, err := post(ctx, "/api/lessons/resume", in)
		return nil, out, err
	})

	mcp.AddTool(s, add(&mcp.Tool{
		Name:        "lesson_end",
		Description: "End the lesson with a summary (what he did, what he learned, what is next) and the skills he earned. Closes its shells.",
	}), func(ctx context.Context, _ *mcp.CallToolRequest, in lessonEndArgs) (*mcp.CallToolResult, map[string]any, error) {
		if strings.TrimSpace(in.Summary) == "" {
			return nil, nil, fmt.Errorf("summary is required")
		}
		out, err := post(ctx, "/api/lessons/end", in)
		return nil, out, err
	})

	mcp.AddTool(s, add(&mcp.Tool{
		Name: "lesson_state",
		Description: "Catch up on the lesson: its header, the panels (ids, tabs, widgets) and recent events, " +
			"including what the player did in his shells. Pass after to see only what is new.",
	}), func(ctx context.Context, _ *mcp.CallToolRequest, in lessonStateArgs) (*mcp.CallToolResult, map[string]any, error) {
		kv := map[string]string{"after": strconv.Itoa(in.After)}
		if in.Limit > 0 {
			kv["limit"] = strconv.Itoa(in.Limit)
		}
		var out map[string]any
		err := c.do(ctx, "GET", query("/api/lessons/recent", kv), nil, &out)
		return nil, out, err
	})

	mcp.AddTool(s, add(&mcp.Tool{
		Name: "lesson_person",
		Description: "Write what a person in the world says, so it plays back without you: a greeting, answers to typed " +
			"lines, a dialogue tree of topics, a persona. Fields given replace or add; the rest are kept. With only id it " +
			"changes nothing and returns what they have. To speak in their window now, use lesson_narrate with to.",
	}), func(ctx context.Context, _ *mcp.CallToolRequest, in lessonPersonArgs) (*mcp.CallToolResult, map[string]any, error) {
		if strings.TrimSpace(in.ID) == "" {
			return nil, nil, fmt.Errorf("id is required")
		}
		out, err := post(ctx, "/api/lessons/person", in)
		return nil, out, err
	})

	mcp.AddTool(s, add(&mcp.Tool{
		Name: "lesson_thing",
		Description: "Say what a thing on the map is: the text it reads, its right-click actions, its one-line note, a " +
			"person's portrait. The map shows it at once. With only id it changes nothing and returns the thing.",
	}), func(ctx context.Context, _ *mcp.CallToolRequest, in lessonThingArgs) (*mcp.CallToolResult, map[string]any, error) {
		body, err := thingBody(in)
		if err != nil {
			return nil, nil, err
		}
		out, err := post(ctx, "/api/lessons/thing", body)
		return nil, out, err
	})

	mcp.AddTool(s, add(&mcp.Tool{
		Name: "lesson_recall",
		Description: "Search every past lesson by meaning: what he tried, got wrong, asked, or learned. " +
			"Use it before teaching something he may have met before.",
	}), func(ctx context.Context, _ *mcp.CallToolRequest, in lessonRecallArgs) (*mcp.CallToolResult, map[string]any, error) {
		if strings.TrimSpace(in.Query) == "" {
			return nil, nil, fmt.Errorf("query is required")
		}
		kv := map[string]string{"q": in.Query}
		if in.Limit > 0 {
			kv["limit"] = strconv.Itoa(in.Limit)
		}
		if in.Session != "" {
			kv["session"] = in.Session
		}
		var out map[string]any
		err := c.do(ctx, "GET", query("/api/lessons/recall", kv), nil, &out)
		return nil, out, err
	})
}

// thingBody is the thing as the writer takes it: the fields given, and null for each one cleared.
func thingBody(in lessonThingArgs) (map[string]any, error) {
	if strings.TrimSpace(in.ID) == "" {
		return nil, fmt.Errorf("id is required")
	}
	body := map[string]any{"id": in.ID}
	if in.Text != "" {
		body["text"] = in.Text
	}
	if len(in.Actions) > 0 {
		body["actions"] = in.Actions
	}
	if in.Note != "" {
		body["note"] = in.Note
	}
	if in.Portrait != "" {
		body["portrait"] = in.Portrait
	}
	if in.Version != "" {
		body["version"] = in.Version
	}
	for _, f := range in.Clear {
		switch f {
		case "text", "actions", "note", "portrait":
			if _, set := body[f]; set {
				return nil, fmt.Errorf("%s is both set and cleared", f)
			}
			body[f] = nil
		default:
			return nil, fmt.Errorf("clear takes text, actions, note or portrait, not %q", f)
		}
	}
	return body, nil
}
