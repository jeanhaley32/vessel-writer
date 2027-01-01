# One database for what belongs to a document

Comments (then workspaces and books) move from their JSON state files into the index database, each tied to its document's id,
so that a move of a document and of what hangs on it is one transaction. Expand and contract: both ways run side by side, and
every installation moves at its own pace.

`WRITER_COMMENTS_STORE` says where comments are kept:

| Value | Writes | Reads | |
|---|---|---|---|
| `files` (default) | `comments.json` | `comments.json` | as it was; the tables are not touched |
| `both` | `comments.json`, then the tables | `comments.json` | expand, and compare |
| `database` | the tables, then `comments.json` | the tables | switch (not built yet: refused at start, by name) |

Going back from `both` to `files` needs nothing: the file was the truth all along. Coming from `files` to `both` again fills the
tables anew from the file, whatever they held. Any other value is refused at start.

## The tables

In `index.sqlite`, made only when the setting asks for them:

- `comment(id TEXT PRIMARY KEY, doc_id INTEGER REFERENCES documents(id), path TEXT, place INTEGER NOT NULL, body TEXT NOT NULL)`: a thread,
  with its replies, as the JSON it is today, without its `path`. `doc_id` is its document's; `path` is set only where no document has
  that name (`doc_id` is then NULL), so that nothing is ever dropped. `place` is its position among those of the document.
- `comment_meta(doc_id, path, body)`: the document's summary and thinking, the same way.

A `CHECK` holds every row to exactly one of `doc_id` and `path`. A deleted document still has its name, so its rows keep its
`doc_id` until it is purged. The tables are dropped and made again at each start with `both`, so a change to their shape needs no
migration until `database` is built.

## Rules

- While the file is the truth, a failure of the database side is logged and counted, and never fails or delays a comment.
- The tables are written in one transaction with only the rows that changed.
- What is compared is exactly what the API would answer from: for each path the same threads in the same order, each equal as JSON.
- A difference is reported and never repaired silently.

## How `both` works (`backend/commenttables.py`)

- **Filling.** At start, after the renames of old names (`_carry_renames`), from the file, in one transaction. Then it is compared.
- **Writing.** After the file. The rows wanted now are compared with those last written, and what differs goes in one transaction on
  the index's own connection. A document that moves alone needs no write, as its rows have its id.
- **Names.** When a purge frees a name (`on_purged`) or a new document takes one that rows wait under (`on_save`), the file has
  nothing to change and the tables are written all the same. A folder's documents follow one at a time, as they do in the file: in
  between, the rows of those whose turn has not come are kept by their old name.
- **Failing.** A write waits at most 0.1 s for its turn on the index and as long for another process that is writing. If it fails it
  is logged and counted, and the next write brings everything up to date. It is not tried again by itself, so until then the
  comparison reports it. Where the index has a transaction open that is not ours, nothing is written, kept or undone.
- **One id twice.** A thread whose id another thread has too is in the tables once, and reported as missing under the other name.

`GET /api/comments/store`, for a nightly check, is the owner's only: 403 for an assistant, 404 for a guest or a student, and 404 for
everyone with `files`. Where there is a login that means the owner's cookie (`POST /api/login`), as the writer's token alone is the
assistant's. It writes nothing. 503 means that the tables could not be read, which is a failed check too.

```
{"store": "both", "failed_writes": 0, "threads": {"file": 12, "database": 12}, "meta": {"file": 3, "database": 3},
 "differences": [{"kind": "changed", "path": "notes/Plan.md", "id": "0123456789ab"}]}
```

Kinds: `missing` (from the tables), `extra`, `changed`, `order`, the first three with `meta ` before them for a summary, and
`unclaimed`, a row kept by a name that a document has. `path` is null for a row whose document is gone. The log gets the same at
start, at most 20 of them.
