# writer-mcp

The program that gives an assistant its tools.

`cmd/writer-mcp` is a stdio MCP server that turns tool calls into HTTP requests
to the writer. Build it with `go build -o bin/writer-mcp ./cmd/writer-mcp` and
register it with your MCP client. Pass `-base` for the writer's URL and
`-token-file` (or `WRITER_TOKEN`) when auth is on.

Its tools are: `doc_read`, `doc_list`, `doc_edit`, `doc_create`,
`doc_delete`, `doc_move`,
`doc_replace`, `doc_restore`, `deleted_list`, `doc_search`, `doc_history`, `doc_version`,
`folder_create`, `folder_move`, `folder_delete`, `doc_show`,
`comment_post`, `comment_list`, `comment_decide`, `comment_resolve`, `comment_orphans`,
`listening_get`, `listening_set`, the board tools `board_append`, `board_undo`,
`board_read`, `board_snapshot`, `board_list`, and the lesson tools
`lesson_start`, `lesson_narrate`, `lesson_say`, `lesson_panels`, `lesson_sheet`,
`lesson_end`, `lesson_resume`, `lesson_state`, `lesson_recall`, `lesson_look`,
`lesson_atlas`, `lesson_person` and `lesson_thing` (the last two write what
people say and what things read; see docs/lessons-people.md), and `morning_put`,
`morning_get`, `morning_reply`, `morning_three`, `morning_suggest` and `morning_link` for the [Morning page](morning.md): the first
sends a whole day's page (its description tells the assistant how to fill one),
the second reads it with every row's id, the owner's ticks and the conversations
on the rows, private things included, and under `unanswered` those the owner
spoke last in. The third writes on any row, by `part` and `id` (`part` left out
means `needs`), and with `handled` says the row is dealt with. The last three keep up one of today's three, suggest which they should be, and keep the links at the top.
`action_template`, `action_list`, `action_propose` and `action_runs` are for [action nodes](actions.md): the guide with blanks to start from, what there is, writing one for the
owner to approve, and what came of the runs. There is no tool that approves or runs one.
`code_tour`, `code_tour_go`, `code_tour_reply` and `code_tour_get` run a [guided tour of a code change](code-tour.md).
`doc_show` points the owner at a document, a section or up to eight passages in it (`path`, `heading`, `quote`,
`passages` of `quote`, `note`, `before`, `occurrence`; or `clear`). Their page acts on it only while they are in its chat, or in a conversation on a row of the Morning page, which then makes way.
With `morning` true, and optionally `date` and `row` (a row's id), it is the Morning page that is put in front.
The call waits a few seconds for the pages to say what they did and answers `shown` (true, false, or null when none
answered, which is not a failure), `reason` in words, `pages` and `answered` (how many were open and answered), and, by
passage number, `passages` (found, and how many times), `lit` and `missed`. The reasons for false are that the owner was
not in the chat (and where the focus was), was in another window, had something half written that
would be covered or an earlier version on show, that the document would not open or save, or that Follow is off.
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
`doc_create` refuses any path that already holds a document. A deleted document
is not one: `doc_read`, `doc_move` and `doc_delete` say that it is deleted and
name `doc_restore`, and `doc_create` may use its name, the deleted text staying
in the history (`GET /api/doc?live=1`, which they read through, answers 410 for
it; without `live` the writer still serves it, as the pages need). `doc_replace`
rewrites one whole, but only over the text whose hash the caller read, and the
old text stays in the history. `doc_delete` is a soft delete that `doc_restore`
undoes until the reaper purges it (30 days by default), and `folder_delete` takes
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
