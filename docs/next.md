# The next page

`/next` is a second page on the same documents and server, written from scratch on the behaviours of
[ui-sdk](https://ui-sdk.dev) (`static/vendor/ui-sdk`, pinned; its beta may change under us, so it is updated on purpose
and never loaded from its own site). The page at `/` is unchanged. `/next` answers only on the owner's instance until it
does what the current page does.

`static/next/`: `session.js` is one open document and how its text reaches the server, `documents.js` is which one is open
and the way from one to the next, `files.js` the list, `appearance.js` the theme and type, `conversation.js` and `chat.js` the talk with the
assistant and its pane, `next.js` the wiring.
The editor bundle, the outbox and the editor extensions (links, journal marks, code, pictures, who wrote what) are shared
with the current page. `tests/next_page.test.mjs` covers the text's safety,
`tests/next_chat.test.mjs` the chat.

## What the current page does, and where the next one is

Where the two differ on purpose: this page keeps taking typing while a document is opened again after a restart, carries a
rename even with its live connection down, waits for updates to arrive before it says "saved", and closes a document that
was deleted elsewhere.

Step 1, done: the list (open, new, rename, delete with undo, drag into a folder, download), live editing with others,
saving through restarts and lost connections, resizable list, search by name and commands (Ctrl K), themes, typefaces, text
size and width, code files, links between documents, journal marks, pictures, `?doc=` links.

Step 2, begun: chat is in (replies as markdown, diagrams, answers to pick, pictures, asking about a passage, the draft and
the transcript kept, one transcript with the current page). Still to come: comments, workspaces, preview, earlier versions, the assistant's activity and connection, the "sees your
edits" switch, model and context in the status bar.

Step 3: tickets, terminal, parts in their own windows, full screen and focus, the features window, downloading everything,
the width ruler, keyboard shortcut help, diagrams from the chat.

Step 4: phone and iPad, books, the journal's own bar.

Last: Lessons and the Board, which stay on the current page until then.
