"""Keeps the comments in the index database beside their file, and compares the two (docs/one-database.md).

The file is what counts. So nothing here may fail a comment or hold it up: a write that does not succeed is logged and counted,
and the next one brings the tables up to date. What is logged or reported never has a comment's text.

A row is tied to its document's id and follows its moves by itself. Only under a name that no document has does it carry the
path. The connection does not enforce foreign keys, so a purged document's rows are given its name back by the next write.
"""
from __future__ import annotations

import json
import logging
import sqlite3
from typing import NamedTuple

log = logging.getLogger("vessel-writer.commenttables")

WRITE_PATIENCE_S = 0.1      # a comment is waiting
READ_PATIENCE_S = 2
LOGGED = 20                 # differences named in the log; the rest are counted

MAKE = """
DROP TABLE IF EXISTS comment;
DROP TABLE IF EXISTS comment_meta;
CREATE TABLE comment (
    id     TEXT PRIMARY KEY,
    doc_id INTEGER REFERENCES documents(id),
    path   TEXT,                -- only where no document has that name
    place  INTEGER NOT NULL,    -- among those of the document
    body   TEXT NOT NULL,       -- the thread as JSON, without its path
    CHECK ((doc_id IS NULL) <> (path IS NULL))
);
CREATE TABLE comment_meta (
    doc_id INTEGER UNIQUE REFERENCES documents(id),
    path   TEXT UNIQUE,
    body   TEXT NOT NULL,
    CHECK ((doc_id IS NULL) <> (path IS NULL))
)"""


class Owner(NamedTuple):
    """What a row belongs to: a document, or a name that no document has."""
    doc_id: int | None
    path: str | None


class Thread(NamedTuple):
    owner: Owner
    place: int
    body: str


class Rows(NamedTuple):
    threads: dict[str, Thread]      # by the comment's id
    meta: dict[Owner, str]


class CommentTables:
    def __init__(self, vfs):
        self.vfs = vfs
        self.failed_writes = 0
        self._kept: Rows | None = None      # what the tables hold; None until this process has filled them

    def write(self, by_path: dict, meta: dict) -> None:
        """Make the tables say what the comments are now: every row the first time, then those that changed."""
        try:
            with self.vfs.connection(WRITE_PATIENCE_S) as db:
                wanted = _rows(db, by_path, meta)
                if wanted == self._kept:
                    return
                db.execute("BEGIN IMMEDIATE")      # outside the `with`, which would roll back a change that is not ours
                with db:
                    if self._kept is None:
                        for statement in MAKE.split(";"):
                            db.execute(statement)
                    _write_changes(db, self._kept or Rows({}, {}), wanted)
                self._kept = wanted
        except Exception as e:      # whatever it is, the comment is in the file
            self.failed_writes += 1
            log.error("the comments were not written to the index (%s: %s)", type(e).__name__, e)

    def waiting_for(self, path: str) -> bool:
        """Whether rows are kept under this name for want of a document."""
        owner = Owner(None, path)
        return self._kept is not None and (owner in self._kept.meta or any(t.owner == owner for t in self._kept.threads.values()))

    def read(self) -> tuple[dict, dict]:
        """The tables in the shape the comments have in memory."""
        by_path, meta = {}, {}
        with self.vfs.connection(READ_PATIENCE_S) as db:
            for path, body in db.execute(_NAMED.format(table="comment") + " ORDER BY c.place, c.rowid"):
                by_path.setdefault(path, []).append({**json.loads(body), "path": path})
            for path, body in db.execute(_NAMED.format(table="comment_meta")):
                meta[path] = json.loads(body)
        return by_path, meta

    def report(self, by_path: dict, meta: dict) -> dict:
        kept, kept_meta = self.read()
        return {"store": "both", "failed_writes": self.failed_writes,
                "threads": {"file": _count(by_path), "database": _count(kept)},
                "meta": {"file": len(meta), "database": len(kept_meta)},
                "differences": [*_thread_differences(by_path, kept), *_meta_differences(meta, kept_meta), *self._unclaimed()]}

    def log_differences(self, by_path: dict, meta: dict) -> None:
        try:
            found = self.report(by_path, meta)["differences"]
        except Exception as e:
            log.error("the comments in the index could not be compared (%s: %s)", type(e).__name__, e)
            return
        if found:
            log.error("the comments in the index differ from the file in %d places", len(found))
        for difference in found[:LOGGED]:
            log.error("comment difference: %(kind)s, %(path)r, %(id)s", difference)

    def _unclaimed(self) -> list[dict]:
        """Rows under a name although a document has it: read by name they are right, but they would not follow its moves."""
        with self.vfs.connection(READ_PATIENCE_S) as db:
            return [_difference("unclaimed", *row) for row in db.execute(
                "SELECT path, id FROM comment WHERE path IN (SELECT path FROM documents) "
                "UNION ALL SELECT path, NULL FROM comment_meta WHERE path IN (SELECT path FROM documents)")]


# a row's path is its document's; NULL where the document is gone and the row does not know it yet
_NAMED = "SELECT COALESCE(d.path, c.path), c.body FROM {table} c LEFT JOIN documents d ON d.id = c.doc_id"


def _rows(db: sqlite3.Connection, by_path: dict, meta: dict) -> Rows:
    def owner(path: str) -> Owner:
        document = db.execute("SELECT id FROM documents WHERE path=?", (path,)).fetchone()
        return Owner(document["id"], None) if document else Owner(None, path)

    threads = {}
    for path, comments in by_path.items():
        whose = owner(path)
        for place, comment in enumerate(comments):
            body = json.dumps({key: value for key, value in comment.items() if key != "path"})
            threads[comment["id"]] = Thread(whose, place, body)
    return Rows(threads, {owner(path): json.dumps(about) for path, about in meta.items()})


def _write_changes(db: sqlite3.Connection, kept: Rows, wanted: Rows) -> None:
    db.executemany("DELETE FROM comment WHERE id=?", [(ident,) for ident in kept.threads.keys() - wanted.threads.keys()])
    db.executemany("INSERT OR REPLACE INTO comment(id, doc_id, path, place, body) VALUES(?,?,?,?,?)",
                   [(ident, *row.owner, row.place, row.body) for ident, row in wanted.threads.items()
                    if row != kept.threads.get(ident)])
    db.executemany("DELETE FROM comment_meta WHERE doc_id IS ? AND path IS ?",
                   [owner for owner, body in kept.meta.items() if wanted.meta.get(owner) != body])
    db.executemany("INSERT OR REPLACE INTO comment_meta(doc_id, path, body) VALUES(?,?,?)",
                   [(*owner, body) for owner, body in wanted.meta.items() if kept.meta.get(owner) != body])


def _count(by_path: dict) -> int:
    return sum(map(len, by_path.values()))


def _difference(kind: str, path: str | None, ident: str | None = None) -> dict:
    return {"kind": kind, "path": path, "id": ident}


def _thread_differences(file: dict, database: dict) -> list[dict]:
    found = []
    for path in sorted(file.keys() | database.keys(), key=str):
        ours, theirs = file.get(path, []), database.get(path, [])
        if ours == theirs:
            continue
        ids, kept_ids = [c["id"] for c in ours], [c["id"] for c in theirs]
        kept = dict(zip(kept_ids, theirs))
        named = ([_difference("missing", path, i) for i in ids if i not in kept]
                 + [_difference("extra", path, i) for i in kept_ids if i not in ids]
                 + [_difference("changed", path, c["id"]) for c in ours if c["id"] in kept and c != kept[c["id"]]])
        found += named or [_difference("order", path)]
    return found


def _meta_differences(file: dict, database: dict) -> list[dict]:
    kinds = {(True, False): "meta missing", (False, True): "meta extra", (True, True): "meta changed"}
    return [_difference(kinds[path in file, path in database], path)
            for path in sorted(file.keys() | database.keys(), key=str) if file.get(path) != database.get(path)]
