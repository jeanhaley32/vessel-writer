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
tables anew from the file, whatever they held.

## The tables

In `index.sqlite`, made only when the setting asks for them:

- `comment(id TEXT PRIMARY KEY, doc_id INTEGER REFERENCES documents(id), path TEXT, place INTEGER NOT NULL, body TEXT NOT NULL)`: a thread,
  with its replies, as the JSON it is today, without its `path`. `doc_id` is its document's; `path` is set only where no document has
  that name (`doc_id` is then NULL), so that nothing is ever dropped. `place` is its position among those of the document.
- `comment_meta(doc_id, path, body)`: the document's summary and thinking, the same way.

## Rules

- While the file is the truth, a failure of the database side is logged and counted, and never fails or delays a comment.
- The tables are written in one transaction with only the rows that changed.
- What is compared is exactly what the API would answer from: for each path the same threads in the same order, each equal as JSON.
- A difference is reported and never repaired silently.
