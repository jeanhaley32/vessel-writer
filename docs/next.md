# The next page

`/next` is a second page on the same documents and server, written from scratch on the behaviours of
[ui-sdk](https://ui-sdk.dev) (`static/vendor/ui-sdk`, pinned; its beta may change under us, so it is updated on purpose
and never loaded from its own site). The page at `/` is unchanged. `/next` answers only on the owner's instance until it
does what the current page does.

`static/next/`: `session.js` is one open document and how its text reaches the server, `documents.js` is which one is open
and the way from one to the next, `files.js` the list, `download.js` its downloads, `link-moves.js` the question after a rename or a move whether to update the links to it (the server finds and writes them:
`backend/doclinks.py`, `linkrewrite.py` and `extensions/linkmoves.py`), `appearance.js` the theme and type,
`conversation.js` and `chat.js` the talk with the
assistant and its pane, `comment-store.js`, `comment-marks.js` and `comments.js` the comments (what they are, where they
are in the text, the pane), `comment-peek.js` the card under a resting pointer, `reading.js` the rendered view and earlier versions,
`tasks.js` which source line a task box in it is, `tables.js` its tables, `notes.js` notes (markdown's own
comments: where they are in a text, Ctrl / and the greying in the editor), `source-map.js` which lines each block of the rendered view came from and
`preview-notes.js` the notes shown, added and edited there, `state.js` what is said about the open document (slow or failed to open, not saved, when it
was saved), `rebase.js` carrying typing from one copy
of a text to another, `side.js` the pane beside the document, `spread.js` a book read two pages at a time, `splits.js`, `split-tree.js` and `tab-list.js` the panes beside each other, `workspace-store.js` and `workspaces.js` the workspaces and
their picker, `ask.js` the dialog that asks for a name, `book-store.js`, `books.js` and `book-epub.js` books (which folders
are one and the order of their pages, the page bar and row menu entries, the EPUB), `journal.js` the Today button,
`morning-store.js`, `morning-draw.js` and `morning.js` the Morning page ([morning.md](morning.md): what the server
holds, how a day is drawn, and the button, the address and the way in and out; the document underneath stays open and
is made inert. It is loaded only where the part is switched on),
`tickets-data.js` and `tickets.js` the beads tracker and its pane, `figure-store.js` which documents are figures (`.typ`) and how one is embedded,
`figure-draw.js` a figure's picture, `figure-view.js` one open as a document (its picture, and its source when asked for), `figure-embeds.js` those in a rendered view, `figure-actions.js`
making one and putting one in a document, `figure-gallery.js` the Figures pane, `flow-model.js` a flowchart's boxes and arrows as its source
has them and the small edits that change it, `flow-picture.js` which part of its picture is which of them, `flow-shape.js` and `flow-route.js` its boxes and arrows drawn by the same rules as
Typst's, `flow-scene.js` what the source says by now shown in the picture before Typst has drawn it, `flow-editor.js` with `flow-bar.js`,
`flow-keys.js` and `flow-layers.js` editing it by clicking and dragging on the picture (it takes any host: `tests/pages/flow_host.html` is the smallest), `show.js` the assistant pointing at a section or numbered passages (`POST /api/show`,
`backend/extensions/show.py`; writer-mcp's `doc_show`) with `show-marks.js` what is drawn for it and how it follows the
text (a page acts only while the focus is in its chat, each says what it did, and after a move there is a way back; the Morning page can be pointed at the same way), `view.js` the View menu, `ruler.js` the width ruler and `focus.js` the paragraph in hand,
`small.js` with `small.css` the phone's and the upright tablet's layout (the list as a drawer, the side pane as a sheet under a bar of tabs on a phone). In
the bottom bar, `assistant.js` and `assistant-status.js` are what the assistant runs on, `listening.js` and
`listening-switch.js` whether it sees your edits, `activity.js` and `activity-line.js` what it is doing. `next.js` is the wiring.
The editor bundle, the outbox and the editor extensions (links, journal marks, code, pictures, who wrote what) are shared
with the current page. `tests/next_page.test.mjs` covers the text's safety, and each part has its own `tests/next_<part>.test.mjs`.

## What the current page does, and where the next one is

Where the two differ on purpose: this page keeps taking typing while a document is opened again after a restart, carries a
rename even with its live connection down, waits for updates to arrive before it says "saved", and closes a document that
was deleted elsewhere.

Step 1, done: the list (open, new, rename, delete with undo, drag into a folder, download), live editing with others,
saving through restarts and lost connections, resizable list, search by name and commands (Ctrl K), themes, typefaces, text
size and width, code files, links between documents, journal marks, pictures, `?doc=` links.

Step 2, begun: chat is in (replies as markdown, diagrams, answers to pick, pictures, asking about a passage, the draft and
the transcript kept, one transcript with the current page), and so is the bottom bar: model, effort, usage and context (and
changing the first two), the "sees your edits" switch, the assistant's activity and its feed, the connection. The rendered
view (with the current page's table controls, `tables.js`), earlier versions (shown as they were, restored as an edit of the
live document) and download are in too. Workspaces are in: the picker, what is in one,
links, rename and delete, the row menu's add and remove, new things going into the chosen one, and a folder that is gone
saying so. The View menu has the list, only the page, Focus, the whole screen, Features, the keyboard shortcuts and a
download of everything, and "Details in the list" (each document's date and word count, which the current page's list
shows in part: dates, always); the width ruler is at the top of the page; Save now is in the bottom bar, and the title in the bar renames the document.
The list can fold into the left side and come out when the mouse reaches the edge (`slide.js`), and the assistant's
live terminal is a tab beside the document (`terminal.js`). The list, the chat, the Room, the tickets and the terminal can each
go to a window of their own (`parts.js`), which the writer's window then leaves out until it closes. The pane beside the document has a button for that at the end of its tabs, and one that lets it fill the page (`side-fill.js`) until a document is opened. Comments have no window: they stay with their document. Comments are in: marks that follow the text (here and in the rendered view), threads in the side pane with replies,
resolve and restore, the assistant's notes, and writing one on a selection with a kind. A comment can propose a change
(the text to put in place of its quote), which the other accepts or rejects; the current page shows only its words.
Without the current page's margin
beside the text, its count of open comments on each row of the list, and its comments on boards.

Step 3, begun: tickets are in (list or board with filters and sorting; one ticket with its notes, comments and
dependencies; new, rename, status, priority, labels, close and reopen; open by title or id from Ctrl K). They are a tab
of the side pane, so the list and the ticket take turns where the current page has both and a divider between them. The
list is rows sorted from a menu, not a table with headings to click. A list that starts on a workspace's label comes
with workspaces. Still to come: terminal, parts in their own windows, full screen and focus, the features window,
downloading everything, keyboard shortcut help, diagrams from the chat.

Notes, which the current page has no like of, are in: Ctrl / in the editor, and a Notes switch on Preview. A document whose blocks cannot be matched to
its lines shows none there. A book's EPUB leaves them out; a markdown download keeps them.

The Morning page is in, which the current page has no like of.

Step 4: books are in (a folder's row menu, the page bar with its contents, the EPUB), the journal's Today button, and phone and
iPad, but for a way to ask about a passage on iOS, which brings no long press menu.

Last: Lessons and the Board, which stay on the current page until then.

## Adding a part

- A module in `static/next/` with one job, plain ES modules, no build step. What talks to the server or keeps state is kept
  apart from what draws, as `conversation.js` is from `chat.js`. No globals; `next.js` creates the parts and hands them
  what they need.
- Popups, menus, dialogs, tabs, trees, switches, sliders and resizing come from ui-sdk's elements (`<ui-…>`, loaded by
  themselves when their tags appear; the reference is https://ui-sdk.dev/docs/web-components/llms.txt). Write no own version.
- A part beside the document is a tab of the side pane: its tab, panel and top bar button are in `next.html`, hidden until
  `side.add(name, …)` (`side.js`).
- Style in the part's own stylesheet, with the writer's tokens (`tokens.css`: `--ink`, `--rule`, `--s-1…6`, `--fs-1…6`) and no colours of
  its own, so every theme works. Text from the server or a person is put in as text, never as HTML, unless markdown.js cleaned it.
- A changed file gets a new `?v=` wherever it is loaded, then `python3 tests/test_static_versions.py --write`.
- A browser test, `tests/next_<part>.test.mjs`, with a scratch server of its own. The current page's keys in localStorage are
  read and written the same way where both pages should agree, and new ones start with `vwn_`.

## Panes beside each other

As in VS Code. **Open beside** in a document's menu, or a document dragged from the list to an edge of the page, puts it in
a second pane. Each pane has a row of tabs, shown once there is more than one. A tab is dragged along its row, into another
pane's row or its middle, which takes it, or to a side that lights up, where it gets a pane of its own; Escape leaves it. A
document that was only looked at has a leaning name, and the next one takes its tab, until something is typed in it or its
tab is double-clicked. A middle press or Delete closes a tab; Alt and an arrow on one moves the pane. The lines between panes are
dragged, and a double press makes two equal. What the list and Ctrl K open goes to the pane used last. The layout is kept
in the browser.

The page's own pane can also hold Code or the Morning page, each with a tab. Comments are those of the pane in use, and a
comment can be written in any. The word count is the page's own pane's. Six panes at
most, or two over plain HTTP, where a browser has six connections for a site and each pane keeps one. It takes a window at
least 900 px wide and a mouse.

## The width of the text

Each document has its own, once it was set; **Use this width for every document** in Appearance gives it to them all. The two marks over the page are where the text ends. Each is dragged by itself; with Shift both move alike and the text
stays in the middle; a double press goes back to the usual width. A margin of its own at a side is kept as a share of the
page, so a narrower pane has it in proportion, and the text is never under 320 px wide.

## Reading a book

**Read** in the bar under a book's documents, or **Read it** in its folder's menu, opens it as an open book: two pages
beside each other, with nothing to scroll. Every document begins on a new page and runs on over as many as it needs; an
empty one and a figure are left out. The arrow keys, Space, the wheel and the outer edges turn both pages. Under each page
is the document it is of, to go to another, and arrows for that page alone: the other stays, and the keys then turn the one
used last. **Back in order** puts the right page after the left one again. Escape closes the book on the left page's
document. Where a book was left is kept in the browser. With less than about 700 px there is one page.

## The way back

The arrow at the left of the page's bar goes back to what the page showed before, at the place it was left, and so does
Backspace where nothing is being typed or chosen. Shift Backspace goes on again. Each pane has its own way back.

## The assistant and the panes

Asked (`panes_get`, `GET /api/panes`), each window says what it has: its panes, their tabs, which is in use, and where in
each document the owner is, with what is selected. The assistant can open, move and close tabs (`panes_do`,
`POST /api/panes/do`), and what it points at (`doc_show`) is lit in the pane that has the document. It does so only while the
owner is in the chat with **Follow** on, and the cursor stays there. With Follow off it can see the layout, but not where the
owner is in a document. Nothing of this is kept.

## Code blocks

Pointing at a block of code, or touching it, shows **Copy** in its corner: in a document's rendered view, an open book, the
chat and the comments.
