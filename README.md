# vessel-writer

A self-hosted, distraction-free markdown writer for one person, built so that an
AI collaborator can read along, comment on the draft, talk about it, and write
into it like a co-author, without ever being able to overwrite it.

It was built for a personal home lab, where the collaborator is a Claude Code
session reached through a small relay. The writer stands on its own: everything
under "Writing" works with no AI parts at all, and each assistant feature is
optional and off unless configured.

## Writing

- **Editor.** CodeMirror 6 with markdown highlighting, a preview that
  renders markdown and mermaid diagrams, themes, typefaces, and adjustable text
  size. No build step and no CDN: every browser dependency is vendored.
- **Several screens.** The document list, the tickets, the chat and the terminal
  each open in a window of their own, from the arrow button on them or the View
  menu. The writer's window gives its room to the page, a document picked in the
  list's window opens in it, and closing a window puts the part back. *Bring back
  my windows* opens the last arrangement again.
- **Code files.** A document named like a code file (`tool.py`, `main.go`, `x.c`,
  `run.sh` and some twenty more kinds) gets its language's colours, line numbers
  and a fixed-width face, and keeps its name. Everything else is markdown.
- **Live co-editing.** Every tab on a document joins one server-side Yjs session,
  so two windows (or a phone and a laptop) edit the same text with live cursors.
  A script that saves through the API is merged in as an edit instead of
  overwriting what the tabs hold.
- **Neovim.** Share a code file from Neovim as you type, with comments beside the
  lines and the chat in a split. See [clients/nvim](clients/nvim/README.md).
- **History.** Every document keeps a version every 30 seconds of work, up to 12
  hours of it. Any version can be viewed and restored, and restoring is itself an
  undoable edit.
- **Files.** Folders, drag-to-move, rename in place, and a delete that can be
  undone. `POST /api/reap` purges what has stayed deleted past a grace
  period (seven days by default); run it from a timer.
- **Export.** Any document downloads as its own markdown file, any folder as a
  zip, and the whole writer as one zip, from the document list: a row's menu
  has Download (Download folder (.zip) on a folder), and a line under the list
  has Download everything (.zip). Over the API:

  ```
  GET /api/export?path=notes/idea.md   # the text, as an attachment named idea.md
  GET /api/export?folder=notes         # notes.zip, one top folder "notes/"
  GET /api/export?all=1                # writer-export-YYYY-MM-DD.zip
  ```

  Give exactly one of the three, or it is a 400. A document's file name is its
  last path segment, with `.md` added when it has no extension, sent as both
  `filename=` (ASCII) and `filename*=UTF-8''` so other scripts keep their
  letters. A zip holds the live documents only, as they are now: nothing
  deleted and no earlier versions. Entries keep the path below the folder's
  parent, empty folders are directory entries, and each entry is stamped with
  the document's last change. Names are cleaned from the stored paths, so
  unpacking can never write outside the folder (no absolute path, `..`,
  backslash, NUL or drive letter; paths that clean to the same name get
  ` (2)`, ` (3)`). A zip is built in a temporary file and streamed, and an
  export of more than 5,000 documents or 500 MB of text is refused with a 413
  that says to export a smaller folder. It only reads: it is open wherever
  `GET /api/doc` is (the owner, the assistant's token, a guest in their own
  writer, a student in theirs), and is not counted against a guest's storage.
- **Typst figures.** A ```` ```typst ```` block, in a document or a chat reply, is
  drawn as a figure in the theme's colours: a flowchart, sequence diagram, timeline or callout
  from a few lines of house helpers, or hand-drawn with CeTZ or fletcher
  (`docs/typst-figures.md` is the page for whoever writes them). It is compiled on the
  server, in a sandbox (bubblewrap on Linux, sandbox-exec on macOS) with no network, a read-only root and a time and memory limit, by a
  pinned Typst whose only packages are three, and the SVG is cleaned before it is cached or shown
  (`POST /api/typst/render`, `backend/extensions/typst_figures.py`). Install the pinned compiler
  and packages once with `python3 tools/typst_seed.py`; without them a figure shows an error
  that says so, and nothing else changes.
- **Blueprints.** A ```` ```blueprint ```` block is a floor plan written as text (a tile map and a
  line per fact) and drawn as an architectural sheet: walls, doors and swings, zones, rooms with
  areas, dimensions, grid, scale bar, north arrow, key and title block, with a game layer of marks,
  patrols, sight cones and cover. It is parsed in plain Python and drawn by a fixed Typst program in
  the same sandbox as typst figures; the bar under it downloads the same plan as DXF, level JSON or
  the ASCII map (`docs/blueprint-figures.md`, `backend/extensions/blueprint.py`, and the decision in
  `docs/adr/0001-blueprint-figures.md`). A plan with `actor` and `event` lines also plays: guards walk
  their routes with sight cones that sweep and are cut by walls, doors open and close, and the scrubber
  marks the moments the player is seen (`static/blueprint-motion.js`, drawn over the still SVG from
  timeline data the server works out).
- **Images.** Paste or drop a screenshot into a document or the chat. Images are
  stored once, named by the hash of their bytes. Only PNG, JPEG, GIF and WebP are
  accepted; SVG is refused because it can carry script.

## The collaborator (optional)

- **Inline comments.** The assistant anchors comments to exact quoted spans. Each
  comment opens a thread you can reply in, and you can start threads of your own
  on selected text. Comments are additive and resolvable, and resolving one
  archives it rather than deleting it.
- **Anchored edits.** The assistant writes into a document the way a co-author
  would: insert after or before a quoted passage, replace a quoted span, or
  append (`POST /api/doc/edit`, up to 100 edits and 1000 changed spans per
  request; `replace_all` acts on every non-overlapping occurrence of an
  anchor). Each anchor is found in the live text at the moment the edit
  applies, so only that span changes, an open tab sees it arrive with the
  assistant's cursor, and nothing typed elsewhere is lost. Edits are
  independent: each applies to the text the ones before it left, and one that
  cannot is skipped, not fatal. The response lists a `results` entry per edit
  (`index` from 1, `status`, and `count` of spans changed) and `applied` counts
  the edits that landed, so a caller retries only the misses. The statuses are
  `applied`; `no_match`; `multiple_matches` (the anchor occurs more than once,
  overlapping occurrences included, and `replace_all` was not set; its `count`
  stops at 1001); `too_many_matches` (the spans would go past the 1000 a
  request may change, so nothing of that edit is applied); and `invalid` (with
  a `message`: an unknown op, a missing anchor, empty text on an insert or
  append, or a replace whose matches cover the whole document, which would
  empty or replace it). If none applied the answer is 400 with the same
  `results` and the document is untouched; over 100 edits is a 413. A replace
  of a span with itself is reported applied but writes nothing, so it is not
  credited to the assistant. An edit that removes text an open (unresolved)
  comment is anchored to is refused whole with a 409 naming the comments
  (`comments`: `id` and a short `quote`), and nothing is applied; send
  `"detach_comments": true` to go ahead, and the response lists them as
  `detached_comments`. Insertions and resolved comments never block.
- **Who wrote what.** Text the assistant wrote is tinted in the editor, and
  active listening never reports the assistant's own edits back to it.
  Attribution comes from Yjs: every edit that is not a tab's is made by the
  server session's own client. A whole-document save the assistant makes
  (`PUT /api/doc` with `"author": "assistant"`, to create a document, say) is
  also kept out of what listening reports. Tinting lasts as long as the live
  session; after a restart the document reloads untinted.
- **Chat pane.** A dockable, resizable chat with the assistant, alongside or under
  the document. It talks to a relay at `/relaychat/` (SSE + POST). The relay is a
  separate service and not part of this repository; without one, the pane stays
  offline. The assistant's replies render as markdown, cleaned by the same
  sanitizer as the reading view (`static/markdown.js`) in a stricter mode; your
  own messages stay plain text. A reply that ends with a question and a numbered
  list of 2 to 8 answers shows them as buttons, and a tap sends `<n>. <answer>`.
  `tests/chat_markdown.test.mjs` covers both, XSS corpus included. A ```` ```mermaid ````
  block in a reply is drawn as a diagram (`static/diagrams.js`): mermaid runs in a
  sandboxed frame that can fetch nothing and reach nothing of the writer's, what it
  draws is held to an allowlist and shown in a shadow root, and a tap opens it full
  screen with zoom and pan. Under each one, Copy source and Insert into document (at
  the editor's cursor). A source mermaid cannot draw stays a code block with one
  line saying why. `tests/chat_mermaid.test.mjs` covers every diagram type, an XSS
  corpus inside diagrams, the viewer, Copy and Insert.
- **Active listening.** A switch the owner controls. In *solitude*, the default,
  nothing you write leaves the process. In *listening*, the assistant is sent a
  diff of each settled paragraph through a relay webhook, and replies in chat
  only if it has something useful to say.
- **Activity rail.** A live, structured view of what the assistant is doing:
  the tools it calls and what it says, read from a Claude Code session
  transcript on the same machine. Tool *results* are never sent to the browser,
  and anything secret-shaped is redacted. Off unless `ACTIVITY_ENABLED=1`.
- **Live terminal.** Enlarging the activity rail opens a terminal on the
  assistant's tmux session, served by [ttyd](https://github.com/tsl0922/ttyd)
  at `term/` behind the writer's login (the reverse proxy asks
  `GET /api/auth/check`). The owner can talk to the session directly, run its
  slash commands and answer its permission prompts. Unlike the rail, it shows
  everything a command prints, so it exists only while open. Example ttyd
  invocation: `ttyd -i lo -p 8793 -W -O -b /writer/term tmux attach -t relay`.
- **Board mode.** A third layout mode: the document, a live blackboard beside
  it, and the chat under both. The assistant draws through `POST
  /api/board/append` (nodes placed by rank and order, links with optional
  step numbers, notes, emphasis, zones), every batch checked and refused
  whole if any op is wrong; `undo` takes off the latest batch; `clear` is the
  owner's (`{"confirm": true}`, bearer calls refused). `GET /board-render`
  shows just the board, for `tools/board_snapshot.py`, which renders it
  headless and reports overlaps, clipping and arrows through boxes.
  A document can hold up to 12 named boards, shown as tabs across the top of
  the pane. Every board call takes an optional `board` (1-24 letters, digits,
  spaces, `-` or `_`); one that names none means `main`. A board is made by
  its first append, `GET /api/board/list?path=` lists a document's boards
  with their op counts, and `POST /api/board/delete` removes one, guarded as
  `clear` is; `main` can be cleared but not deleted. "+" in the pane opens a
  new tab, Clear clears the tab showing, and each document's last tab is
  remembered in the browser. A state file from before named boards loads
  with each document's board as its `main` and is kept as `boards-v1.json`.
  `tools/board_tabs_check.mjs` checks the tabs headless against a scratch
  writer.
  A board can be embedded, read-only, in a document or a chat reply: a
  ```` ```board ```` fence whose body is a board name (empty means `main`),
  ```` ```board other.md#flow ```` for another document's board. The picture is
  the pane's own renderer (`static/board.js`, shown by `static/board-embed.js`),
  themed with the page's tokens, in a shadow root in the chat. It reads
  `GET /api/board/embed`, which answers only for a document that exists; a board
  not drawn yet, or a document that is not there, shows as one line. It follows
  the board live over the page's one board stream, a click opens the board (or
  the element clicked) in the pane, and in the chat Full screen reuses the diagram
  viewer. `tests/board_embed.test.mjs` covers it in a browser.
  Under the drawing the pane lists the board's **Components**: every node, link
  and zone, grouped by kind, each with a marker drawn like the element and the
  number of open threads on it. Selecting one, in the list or on the drawing,
  lights it and opens its thread in the list, set like the document's own
  comments: the replies, a box to comment or reply as the owner, Resolve, and
  Restore for what was resolved. It is the same comment API the assistant
  answers (`/api/comments` with `board` and `element`), so nothing new is
  stored and the assistant is told as before. An element with an open thread
  carries a dot on the drawing, hollow while it waits for the assistant and
  filled once it has answered, and an embedded board carries the same dots (a
  click on one opens the pane on that element). The pane and the embeds share
  one comment stream and one board stream. `tests/board_components.test.mjs`
  covers it in a browser, on both pages, as the owner and as a guest.
  The owner can also **edit the board by hand**, from a toolbar under the tabs:
  Add node (label, sub-label, kind), Add link (click the two nodes, then kind,
  label, step), Add zone (click its members, then label and kind), Add note,
  Edit the selected element, Move it (left and right swap places with the
  neighbour in the row, up and down change the row; Shift+arrow on a focused
  node does the same), Delete (the Delete key too, with an Undo beside the
  confirmation line) and Undo. Escape gives up a pending pick or form. Each
  action is one batch through the same `POST /api/board/append`, sent with
  `by: "owner"` and labelled (`you: add node Writer`), so the board's Undo takes
  it off like the assistant's own drawing. Two ops exist for it, `update`
  (`id` of a node, zone, `link:<seq>` or `note:<seq>`, then the fields to change;
  `null` takes one off) and `remove` (a node takes its links and its place in a
  zone with it); they are the owner's, and the assistant is refused them (it
  undoes its own drawing instead). They are replayed in order by the reader
  (`board.py` `_apply`, `board.js` `model()`), an element keeps the seq of the
  op that drew it so a comment on it stays on it, and a board from before has
  none and reads as it did. Ops the owner made carry `by: "owner"`, which
  `board_read` returns; those without it are the assistant's. The Components
  list marks what is his ("you", or "edited" on an element he changed). The
  assistant is told, through the same inject as a comment, once per burst of
  edits (`BOARD_TELL_QUIET_S`, 8, after the last one; at the latest
  `BOARD_TELL_MAX_S`, 40, after the first), with the labels of his steps quoted.
  On a guest instance the guest's own boards are edited the same way (`append`
  and `undo` are on its allowlist; what it makes is stamped as the owner's, and
  Clear and Delete stay closed). Embedded boards stay read-only.
  `tests/test_board_edit.py` and `tests/board_edit.test.mjs` cover it.
- **Tickets.** A second tab beside the writing, for the owner's
  [beads](https://github.com/gastownhall/beads) tracker. The `bd` command line
  is the only store: every read and edit is a `bd` call, so the page and the
  terminal always agree. A sortable list (title, priority, status, updated, id)
  filtered by status, priority, label and text, or a board grouped by status
  (drag a card to change its status); a detail pane with description, notes,
  comments and dependencies; create, rename, change status, priority and
  labels, close (with a reason, and a confirmation when open tickets still
  block it) and reopen, add a note or a comment. The tab is a view, not a
  page: switching to it hides the editor column without unloading it, so the
  open document, the activity rail and the chat stay as they were.
  Off unless `WRITER_TICKETS=1`, and never on a school instance. Off, there
  are no `/api/tickets` routes at all. On, every route answers only the
  owner's signed-in browser (an instance with no token is owner-only by being
  tailnet-only); the assistant's bearer token, the peer instance, a student
  and, on an owner instance, a guest get a 403, because beads can hold private
  work and money items and hiding the tab would not protect them. A guest
  instance can have tickets of its own, from a beads project of its own (next
  paragraph). `bd` is run
  from `WRITER_TICKETS_DIR` as an argument list with a small environment, one
  call at a time (a pile-up past 8 waiting gets a 503), with a time limit
  (`TICKETS_BD_TIMEOUT_S`, 20) and a 16 MB output limit; ids, labels, statuses
  and priorities are checked against strict patterns, and free text travels on
  stdin or as `--flag=value`, so it can never be read as an option. None of
  the variables that point `bd` at a project (`BEADS_DIR`, `BEADS_DB`,
  `BD_DB`) is passed on.

  **Giving a guest their own tickets.** The guest's tickets are a separate
  beads project that the owner's never shares a directory with. Create the
  directory under the guest instance's own data area (the parent of its
  `WRITER_STATE_DIR`), then `bd init` in it, and set three variables on the
  guest instance:

      mkdir ~/writer-guest/beads && cd ~/writer-guest/beads
      git init -q
      bd init --prefix guest --non-interactive --skip-agents --skip-hooks
      # in the guest instance's environment:
      WRITER_GUEST=1  WRITER_TICKETS=1  WRITER_GUEST_TICKETS_DIR=~/writer-guest/beads

  `--skip-agents` and `--skip-hooks` keep `bd init` from writing `AGENTS.md`,
  `CLAUDE.md`, `.claude/`, `.codex/` and git hooks into the directory (checked
  with bd 1.2.2); without them bd adds those. Never run a coding agent in
  that directory: the project is the guest's data, it is not a place to work
  in. `git init` first matters when the directory sits under another git
  repository, or `bd init` joins the project above it.

  On a guest instance `WRITER_TICKETS_DIR` is ignored, so copying the owner's
  settings cannot hand over the owner's beads. Tickets stay off, with one line
  in the log, when the directory is missing, is not absolute, is not under the
  parent of the state directory, overlaps the state directory, the documents,
  the upload directory or the client log, or equals, holds or sits inside the
  owner's `WRITER_TICKETS_DIR` or any root in `WRITER_GUEST_TICKETS_FORBID`
  (colon-separated, default `~/vessel-log`). Paths are compared after `~` and
  symlinks are resolved, and the directory has to still be that one on every
  request, so swapping it for a link is refused. A request gets a 503 until
  the directory holds a finished `bd init` (`.beads/metadata.json` and
  `.beads/embeddeddolt`): `bd` passes over anything less and opens the
  database of a project above it, even with `BEADS_DIR` set.

  `bd` on a guest instance does not inherit the owner's identity. It runs
  with `<directory>/.home` (made at start-up) as `HOME`, no `USER` or
  `LOGNAME`, `GIT_CONFIG_GLOBAL=/dev/null`, `GIT_CONFIG_NOSYSTEM=1`, and
  `BEADS_ACTOR` and `BD_ACTOR` set to `WRITER_OWNER_NAME`, so a ticket's
  creator and a comment's author are that name. Every `bd` write counts
  towards `GUEST_QUOTA_MB` (each adds about 20 KB to bd's database): a full
  guest cannot add tickets, notes or comments, and can still close, reopen,
  change status or priority or remove a label, but only up to 10% past the
  quota. Writes are capped at 30 a minute and reads at 120
  (`WRITER_GUEST_TICKETS_WRITES_PER_MIN`, `WRITER_GUEST_TICKETS_READS_PER_MIN`),
  and past that the answer is a 429. A `0` or negative cap refuses that kind
  of call outright; an empty or unreadable value uses the default and logs a
  line. A guest instance's owner login and the guest both see these tickets
  and share the one rate allowance and quota; the assistant's token still gets
  a 403. bd's anonymous usage metrics would otherwise be on in that home (bd
  turns them on when it finds no config, and sends an event to an outside
  address on every call, reads included), so the writer puts
  `metrics: disabled: true` in `<directory>/.home/.config/bd/config.yaml` at
  start-up and rewrites it before a call if it ever says anything else.
- **Lessons.** A MUD-style room at `lessons` for learning a system by playing
  through it. The assistant narrates a world in the story scroll and builds the
  player's sheet on the left out of panels (list, kv, text, tree, gauge, timer,
  log, or its own HTML in a sandboxed iframe that can only talk back through
  `lesson.act()`); the player acts on the line under the story; a floating side
  chat is the out-of-character channel. A `shell` panel is an in-world item that
  opens a real terminal (`podman exec` on a pty, over SSE and POST) into a
  sandbox container named `lesson-*` or listed in `LESSONS_SHELL_ALLOW`. The
  player's lines, shell commands and widget actions are refused to bearer
  callers, so the assistant cannot act as him. Every event is kept in its own
  Postgres database (`LESSONS_PG_DSN`) with an embedding for recall, along with
  a character sheet and skills that carry across lessons.
- **writer-mcp.** A stdio MCP server, so an agent can read documents and work
  with comments through tools instead of hand-written HTTP calls. See below.

## Recall (optional)

With a Postgres DSN configured, every new version is chunked, embedded with a
local Ollama model, and stored in Qdrant, so past writing is searchable by
meaning. Re-embedding is incremental: only paragraphs that changed are embedded
again. Deletes, moves and purges follow through to both stores.

## How it stores things

Every saved version is an immutable blob named by the SHA-256 of its content
(gzip at rest). That makes change detection, version history and deduplication
free. Folders, paths and names are metadata in a SQLite index that maps a path to
its current blob, so a rename touches no content. Everything lives under
`$WRITER_ROOT` (`blobs/`, `index.sqlite`, and a `manifest.json` of path to hash),
so the corpus can be read and backed up without the app running.

```
backend/
  app.py            FastAPI app: pages, document API, live co-editing sessions
  auth.py           owner-token authentication
  mergework.py      merges a whole-document write into a live session, in a worker process
  textdiff.py       bounded minimal diffs, for merging whole-document writes
  exporter.py       document downloads and zip exports (GET /api/export)
  vfs.py            the virtual filesystem over the blobs (SQLite + manifest)
  blobstore.py      content-addressed blob store
  extensions/       features that hook in rather than edit the core:
    ingestion.py      Postgres + Qdrant recall
    comments.py       inline comments and threads
    listening.py      active listening
    activity.py       activity rail (with transcript.py)
    uploads.py        pasted images
    resources.py      the launcher page's list
static/             the browser app, no build step
static/next/        its rewrite on ui-sdk, at /next beside it (docs/next.md)
cmd/writer-mcp/     the MCP adapter (Go)
tests/              storage, auth and export tests (and browser tests, *.test.mjs)
```

Extensions register hook callbacks (`on_save`, `on_change`, `on_delete`,
`on_move`, ...) and their own routers. A failing hook is logged and never fails
a save, and an extension route that collides with a core route can never be
served.

## Running it

Needs Python 3.10+, plus Go 1.25+ for the MCP adapter.

```
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
./run.sh            # http://127.0.0.1:8791
```

Everything lives under `./data` unless you say otherwise. To reach it from
other devices, put it behind a reverse proxy you control and **set a token
first** (see below). It was built to sit behind a Tailscale-only nginx; any
private network works the same way. `deploy/` has an example systemd unit and
nginx block.

## Authentication

There is one owner and one token. Auth is off until a token exists, so a
loopback-only install behaves as before.

- Set `WRITER_TOKEN`, or write the token to `WRITER_TOKEN_FILE` (default
  `~/vessel-writer/state/token`, mode 600). The file is read on every request,
  so writing it takes effect without a restart.
- A browser logs in once on a password form, which phone password managers can
  fill. It gets an HttpOnly, SameSite=Strict cookie for 90 days. The cookie holds
  an HMAC of the token, never the token, so changing the token signs every
  device out.
- Scripts and `writer-mcp` send `Authorization: Bearer <token>`.
- `POST /api/login-link` (authorised) returns a one-time `login?code=...` path,
  valid for five minutes, for signing in a phone without typing the token.
- Loopback is not trusted. Behind a reverse proxy, every request comes from
  127.0.0.1.
- With no token, the app refuses to start on any host but loopback
  (`WRITER_HOST`, which `run.sh` passes to uvicorn).

## Configuration

| Variable | Default | What it does |
|---|---|---|
| `WRITER_ROOT` | `./data/writing` | documents, blobs, index |
| `WRITER_STATE_DIR` | `./data/state` | comments, listening mode, uploads, the token file, the launcher list |
| `WRITER_HOST` / `WRITER_PORT` | `127.0.0.1` / `8791` | bind address (`run.sh`) |
| `WRITER_TOKEN` / `WRITER_TOKEN_FILE` | unset / `<state>/token` | owner token; auth is off without one |
| `WRITER_OWNER_NAME` / `WRITER_ASSISTANT_NAME` | `You` / `Assistant` | what the page and the assistant's messages call each of you |
| `WRITER_PAGE` | unset | `next` makes the rewritten page (`static/next`) what opens at `/`; the page before it stays at `/classic`. Guest and school instances keep the earlier page |
| `WRITER_SECURE_ORIGIN` | unset | where this writer is served over HTTPS (`https://host`, no path); the page at `/next` moves itself there from plain HTTP, whose six connections per site two of its tabs would use up |
| `WRITER_RELAY_CHAT` | unset | base URL of a chat relay (`<base>/stream` SSE, `<base>/send` POST); unset hides the chat pane and active listening |
| `WRITER_CLIENTLOG` | `./data/client.log` | browser errors, capped at 2 MB |
| `INGEST_PG_DSN` | unset | enables recall ingestion |
| `INGEST_QDRANT_URL`, `INGEST_OLLAMA_URL`, `INGEST_COLLECTION`, `INGEST_EMBED_MODEL` | loopback defaults, `vessel_writing`, `nomic-embed-text` | recall backends |
| `LISTEN_INJECT_URL`, `LISTEN_CONV_ID` | relay loopback webhook | where listening diffs and comment replies are sent |
| `LISTEN_SETTLE_S`, `LISTEN_MIN_INTERVAL_S`, `LISTEN_MAX_HOLD_S`, `LISTEN_DIFF_CAP` | `3`, `10`, `60`, `6000` | listening: the pause that ends a change, the least time between updates, how long steady typing can hold one back, and the longest diff. `PUT /api/listening {"every": 30}` sets the time between updates while running (`"ask"`: only on `POST /api/listening/send`) |
| `WRITER_GUEST` | unset | `1` makes this a guest instance: the guest's Access login reaches only the routes in `backend/guest.py`, comments are always the owner's, and uploads report no file path |
| `GUEST_QUOTA_MB` | `500` | guest instance: most the documents, state and uploads may hold before writes get a 507 |
| `LISTEN_MESSAGE_CAP`, `COMMENTS_TELL_INTERVAL_S` | `8000`, `10` | guest instance: characters in one listening message; seconds between comment notices to the assistant |
| `WRITER_FEATURES_ON`, `WRITER_FEATURES_OFF` | empty | comma-separated parts that start on or off until the owner chooses in View, Features (`extensions/features.py` lists them; the board is opt-in) |
| `WRITER_FEATURES_NEW` | on | `0` keeps parts a later version adds switched off until they are asked for |
| `WRITER_USAGE_FILE` | empty | a JSON file with what is left of the plan and of the session's context, shown in the bottom bar (`extensions/assistantstatus.py` says the shape); needs `ACTIVITY_ENABLED=1`. `tools/statusline_usage.py`, set as Claude Code's status line, keeps one |
| `WRITER_ASSISTANT_TMUX` | empty | the tmux session the assistant's Claude Code runs in; lets the owner change its model and effort from the bottom bar; needs `ACTIVITY_ENABLED=1`. `session:window.pane` when it has more than one |
| `WRITER_ASSISTANT_TMUX_SOCKET` | empty | the name of the tmux server that session is on, when it is not the default one (`tmux -L name`) |
| `WRITER_MODELS_FILE` | empty | a JSON file with the models to choose from, which something of your own keeps up to date (`extensions/assistantstatus.py` says the shape); without it, a short built-in list |
| `WRITER_TICKETS` | off | `1` adds the Tickets tab and `/api/tickets` (owner only; on a guest instance also needs `WRITER_GUEST_TICKETS_DIR`; never on a school instance) |
| `WRITER_TICKETS_DIR` | unset | the beads project `bd` runs in; unset answers tickets with a 503; ignored on a guest instance |
| `WRITER_GUEST_TICKETS_WRITES_PER_MIN`, `WRITER_GUEST_TICKETS_READS_PER_MIN` | `30`, `120` | guest instance: ticket calls a minute before a 429 |
| `WRITER_GUEST_TICKETS_DIR`, `WRITER_GUEST_TICKETS_FORBID` | unset, `~/vessel-log` | guest instance: the guest's own beads project, under the parent of `WRITER_STATE_DIR`; colon-separated roots it may not equal, hold or sit inside |
| `WRITER_BD`, `TICKETS_BD_TIMEOUT_S` | `bd`, `20` | the bd binary if it is not on `PATH`; seconds one bd call may take |
| `ACTIVITY_ENABLED` | off | `1` turns on the activity rail |
| `ACTIVITY_PROJECT_DIR` | derived from `~/agent-relay` | the Claude Code project whose transcript the rail reads |
| `ACTIVITY_REDACT_EXTRA` | unset | one extra regex the rail redacts (a key file's name, say) |
| `LESSONS_PG_DSN` | unset | the lessons database; unset keeps lessons in memory only |
| `LESSONS_SHELL_ALLOW`, `LESSONS_SHELL_IDLE_S` | `kali-ctf`, `600` | containers besides `lesson-*` a shell item may open; how long a shell with no viewer lives |
| `RESOURCES_FILE` | `<state>/resources.json`, else the starter list | the launcher page's list |

The comment API's `author` field takes `jean` or `rodin`: stable role ids for
the owner and the assistant, whatever they are called.

Keep secrets such as the Postgres DSN in an environment file outside the
repository. The systemd unit used here loads `ingestion.env`, which is
gitignored.

## writer-mcp

`cmd/writer-mcp` is a stdio MCP server that turns tool calls into HTTP requests
to the writer. Build it with `go build -o bin/writer-mcp ./cmd/writer-mcp` and
register it with your MCP client. Pass `-base` for the writer's URL and
`-token-file` (or `WRITER_TOKEN`) when auth is on.

It has forty tools: `doc_read`, `doc_list`, `doc_edit`, `doc_create`,
`doc_delete`, `doc_move`,
`doc_replace`, `doc_restore`, `deleted_list`, `doc_search`, `doc_history`, `doc_version`,
`folder_create`, `folder_move`, `folder_delete`,
`comment_post`, `comment_list`, `comment_decide`, `comment_resolve`, `comment_orphans`,
`listening_get`, `listening_set`, the board tools `board_append`, `board_undo`,
`board_read`, `board_snapshot`, `board_list`, and the lesson tools
`lesson_start`, `lesson_narrate`, `lesson_say`, `lesson_panels`, `lesson_sheet`,
`lesson_end`, `lesson_resume`, `lesson_state`, `lesson_recall`, `lesson_look`,
`lesson_atlas`, `lesson_person` and `lesson_thing` (the last two write what
people say and what things read; see docs/lessons-people.md).
The first four board tools take an optional `board`, `main`
when omitted. `board_snapshot` runs `tools/board_snapshot.py` (`-python`,
`-snapshot` flags; `--board` on the script), which needs node,
`playwright-core` (`BOARD_PLAYWRIGHT_DIR`) and a Chromium (`BOARD_CHROMIUM`,
else the Playwright cache). There is no tool to clear or delete a board:
that is the owner's, from the board pane.

**No tool writes over a document unseen.** Documents are the owner's prose. The
assistant writes into a draft through comments and through `doc_edit`, whose
edits are anchored to quoted text and change only that span (each reports
applied or missed on its own, so the model retries just the misses).
`doc_create` refuses any path that already holds a document. `doc_replace`
rewrites one whole, but only over the text whose hash the caller read, and the
old text stays in the history. `doc_delete` is a soft delete that `doc_restore`
undoes until the reaper purges it (7 days by default), and `folder_delete` takes
only an empty folder. `doc_move` and `folder_move` change where documents are
and nothing in them: history, comments and boards go along, and an open page
follows. A test lists by name the tools that may replace or delete, so another
one cannot appear by accident.

A comment follows its text. When an edit rewords the text a comment is on, the
comment moves to the new wording (`moved_comments` in the answer). When an edit
would leave nothing of it, `doc_edit` and `doc_replace` refuse and name the
comments, unless `detach_comments` is set. The owner's own saves move a comment
as long as half of its text is left. `comment_orphans` lists the comments whose
text is gone, including those the page has put away.

A non-2xx response, an
unreachable writer and a wrong-shaped body each come back as an error, never as
an empty result.

## Slow connections

Opening a document answers the tap first: the row lights, the header names the file and the pane shows a skeleton,
all before any request. The load then runs in the background, the latest tap wins and an earlier load is aborted
(`static/latest.js`), and the document being left saves without holding the switch up. After 10 s the skeleton offers
Retry. `/api/structure` carries an ETag and answers `If-None-Match` with a 304, so the polls that keep the list fresh
cost only headers. Static files requested with a `?v=` version are cached for a year (`VersionedStatic` in
`backend/app.py`), so a changed file needs a new `?v=` in the page that loads it. The diagram library (2.5 MB) loads
only when a diagram is about to be drawn (`loadMermaid()` in `static/diagrams.js`). The side dock asks
`/api/tickets?fields=summary`, and only `?fields=count` while it is not shown. `tests/test_slow_network.py` and
`tests/latest.test.mjs` cover them.

## Tests

```
.venv/bin/python -m unittest discover -s tests   # storage + auth (auth starts a real server)
tools/browser_tests.sh                          # the browser tests (needs playwright-core and a Chromium)
go test ./cmd/writer-mcp/
python3 tools/smoke_writer_mcp.py <doc-path>     # MCP end to end against a running writer
```

The browser suites, which drive real Chromium through every feature, live
outside this repository with the author's test harness.

## License

MIT, see [LICENSE](LICENSE). Vendored browser libraries keep their own MIT
licenses, listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## School mode

One student gets the lessons room and nothing else; the assistant drives the lessons as before. Set on a second instance (own port, own state directory, own `LESSONS_PG_DSN`), never the owner's.

| Variable | Meaning |
|---|---|
| `SCHOOL_MODE=1` | Turn it on. Requires `WRITER_TOKEN`, which is how the assistant reaches the lesson API |
| `ACCESS_TEAM`, `ACCESS_AUD`, `ACCESS_EMAILS` | Cloudflare Access team name, application audience tag, allowed emails (comma list). All three turn identity on |
| `LESSONS_SOURCE`, `LESSONS_ACTOR` | Source label and event actor for the student's lines |
| `LESSONS_PLAYER_NOTE` | A line put first in every message to the assistant, saying who is speaking and what they may not do |
| `LESSONS_ANSWER_URL` | Base URL the assistant answers on, named in each message |
| `LESSONS_CHARACTER` | The player's character name |
| `LESSON_SCRIPT`, `LESSON_SCRIPT_STATE` | The world's script and the progress file |
| `SCHOOL_WORKSPACE`, `SCHOOL_IMAGE`, `SCHOOL_CHECKS_DIR`, `SCHOOL_REQUESTS_FILE` | The student's workspace on this machine, the image checks run in, where the checks live, where lesson requests are written |
| `PEER_URL`, `PEER_TOKEN_FILE`, `PEER_SECRET_FILE` | The other instance, the secret to send it, and the secret it must send here. Gives the common room and the other player's marker |

Threat model:

- The student reaches the writer only through Cloudflare Access. Every request must carry the Access JWT, verified against the team's keys, our audience, the issuer, the expiry and the email list. Anything else is 401.
- The student role may fetch the lessons page and its static assets, read lesson state, and post input, widget actions and notes. Every other route, websocket included, is 404.
- The login POST is closed to anything that came through Cloudflare, so the writer token cannot be guessed there. School mode refuses to start unless every setting that would otherwise fall back to the owner is set.
- Student posts must be JSON from the page's own origin, and are rationed (a line every 1.5 s, 200 an hour).
- The proctor pipes a check script that lives outside the student's workspace into a throwaway container with no network, his workspace mounted read-only, a memory and process cap, and a timeout inside. Nothing the student wrote runs on the host.
- The student's lines reach the assistant flattened to one line under a note that he is a student, so nothing he types can pass as another header.

`script.json` gains `exercises` (a folder, a check, pass and fail beats), `request` (the acknowledgement beats) and the student types `submit` to hand in work or `request: a topic` to ask for a lesson. See `docs/school.md`.
