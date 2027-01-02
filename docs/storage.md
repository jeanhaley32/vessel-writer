# How documents are stored

Every saved version is an immutable blob named by the SHA-256 of its content
(gzip at rest). That makes change detection, version history and deduplication
free. A blob is on disk before the index points at it. One that no longer holds
what its name says is an error, never an empty document, and is written again
when the same content is next saved. Folders, paths and names are metadata in a
SQLite index that maps a path to its current blob, so a rename touches no
content. Everything lives under `$WRITER_ROOT` (`blobs/`, `index.sqlite`, and a
`manifest.json` of path to hash), so the corpus can be read and backed up
without the app running.

Comments, chats, uploads and the other state are JSON and files under `$WRITER_STATE_DIR`. One change can touch the index and
then a state file (a move takes its comments along), so a backup must not read the two at different moments: take an exclusive
`flock` on `$WRITER_STATE_DIR/snapshot.lock`, make a file system snapshot, let go, and back the snapshot up
(`backend/snapshotlock.py`). Requests that change something wait for it, at most 15 seconds.
With `WRITER_COMMENTS_STORE=both` the index holds a second copy of the comments, which is compared with their file
([one-database.md](one-database.md)).

What is typed reaches the server at once and is held in a live session in memory. A page asks for it to be stored when the typing
pauses, and the server stores it by itself once it has waited `WRITER_AUTOSAVE_SECONDS` (5), for a page that was closed, went
offline, or has someone typing without a pause. It never stores an emptied text over one that had content. When the server stops
it stores what is left and writes the live sessions to `$WRITER_STATE_DIR/live-sessions.json`. The next start takes them up under
the same names and removes the file, so an open page goes on as after a lost connection (`backend/livekeep.py`). A crash loses at
most those few seconds, and only what no open page still holds.

A document can show in a second folder (`POST /api/shortcut {path, folder}`, in the list's menu as "Also show in…"). That is a
row in `shortcuts`, by the document's id: there is one document, with one path and one history, and the shortcut follows a move
of either the document or the folder. Deleting the folder takes only the shortcut away. Zips and the manifest have the document once.

A document keeps 1,440 versions, twelve hours of writing at one each half minute. Past that its history gets thinner, not
shorter: each new version takes out the older one that is missed least, the one whose going leaves the smallest gap for its age.
The first version and the last 120 always stay.

A state file that cannot be read is renamed to `<name>.unreadable-<time>` and the writer starts without it, so that what it held
can still be rescued.

No name in a path begins or ends with a space: each segment is stripped. A store
that holds such names from before is renamed when the server starts. A name that
is taken gets a number. Versions, comments, boards, workspaces, books, hidden
folders and the links in documents that are not deleted follow, and each rename
is logged and kept in the index.

Half of a character (a lone surrogate, which a string cut through an emoji ends
in) cannot be written as UTF-8. In a request, and in a state file that was
written with one, it is replaced by U+FFFD; at either end of a comment's quote it
is dropped, so that the quote is still found. `PUT /api/morning/<date>` and
`/api/show` refuse such text instead.

```
backend/
  app.py            FastAPI app: pages, document API, live co-editing sessions
  auth.py           owner-token authentication
  mergework.py      merges a whole-document write into a live session, in a worker process
  livekeep.py       carries live sessions over a restart
  textdiff.py       bounded minimal diffs, for merging whole-document writes
  textclean.py      takes lone surrogates out of what is sent and what is stored
  exporter.py       document downloads and zip exports (GET /api/export)
  vfs.py            the virtual filesystem over the blobs (SQLite + manifest)
  blobstore.py      content-addressed blob store
  commenttables.py  the comments' second copy, in the index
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
