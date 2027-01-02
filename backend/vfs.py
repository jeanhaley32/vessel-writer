"""Virtual filesystem over the blob store.

The folders / paths / filenames the user sees are metadata, not real nested
files. This SQLite index maps a virtual path to the CURRENT blob hash, plus a
full version history. Renaming or moving a document is a cheap metadata edit —
no blob is touched. The substance is always the blobs; this is just the view.

The DB lives on disk at <root>/index.sqlite (backed up with everything else).
On every mutation we also re-emit <root>/manifest.json (path -> current hash)
so the whole structure is serialized on disk for the ingestion path (Slice 2)
to read without touching this app.
"""
from __future__ import annotations

import contextlib
import functools
import json
import os
import re
import sqlite3
import threading
import time
from pathlib import Path

from blobstore import BlobStore

SCHEMA = """
CREATE TABLE IF NOT EXISTS documents (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    path        TEXT NOT NULL UNIQUE,
    title       TEXT NOT NULL DEFAULT '',
    current_hash TEXT NOT NULL,
    created_at  REAL NOT NULL,
    updated_at  REAL NOT NULL,
    deleted_at  REAL             -- tombstone: set on delete, NULL while live
);
CREATE TABLE IF NOT EXISTS versions (
    id      INTEGER PRIMARY KEY AUTOINCREMENT,
    doc_id  INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    hash    TEXT NOT NULL,
    at      REAL NOT NULL,
    who     TEXT              -- the named assistant that wrote in it (personas.py), NULL for anyone else
);
CREATE INDEX IF NOT EXISTS idx_versions_doc ON versions(doc_id);
CREATE TABLE IF NOT EXISTS folders (
    path       TEXT PRIMARY KEY,
    created_at REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS shortcuts (  -- a second folder a document shows in; it goes by the document's id, so a rename cannot lose it
    doc_id     INTEGER NOT NULL,
    folder     TEXT NOT NULL,            -- "" is the top level
    created_at REAL NOT NULL,
    PRIMARY KEY (doc_id, folder)
);
CREATE TABLE IF NOT EXISTS renames (  -- what clean_paths renamed
    old     TEXT NOT NULL,
    new     TEXT NOT NULL,
    folder  INTEGER NOT NULL,
    carried INTEGER NOT NULL DEFAULT 0,   -- 1 once what is keyed by path outside this index has followed
    PRIMARY KEY (old, folder)
);
"""

# Version retention (per Jean 2026-09-08): the frontend autosaves every ~1.2s
# for crash-safety, but saves landing within VERSION_CADENCE_S of the current
# version REPLACE it in place (intermediate blob GC'd) rather than appending —
# so version history is ~30s-granular instead of exploding. We keep at most
# 12 hours of work-time of those 30s slots; past that a history is thinned, never cut off (thinned).
VERSION_CADENCE_S = 30
RETENTION_VERSIONS = 12 * 3600 // VERSION_CADENCE_S   # 12h work / 30s = 1440
KEEP_NEWEST = 120                                      # the last hour of work, whole


# A markdown heading line and its words, and the fence around code, whose "#" lines are not headings.
HEADING = re.compile(r" {0,3}#{1,6}[ \t]+(.*)")
FENCE = re.compile(r" {0,3}(```|~~~)")

BUSY_TIMEOUT_MS = 5000      # how long a statement waits for another process that is writing to the index

MAX_PATH_CHARS = 512
MAX_PATH_SEGMENTS = 24
MAX_SEGMENT_CHARS = 128


class BadPath(ValueError):
    """A virtual path longer or deeper than any real document needs."""


def _clean_name(name: str) -> str:
    """One segment as norm() leaves it, "" for one it drops."""
    name = name.strip()
    return "" if name in (".", "..") else name


def thinned(times: list[float], keep: int, now: float) -> list[int]:
    """Which of these versions (their times, oldest first) to drop so that `keep` are left. Each time it is the one whose
    going leaves the smallest gap for its age, so a history gets thinner the further back it goes: what is an hour old
    may keep every half minute, what is a year old one in some days. The first, and the newest KEEP_NEWEST, always stay."""
    left, gone = list(range(len(times))), []
    while len(left) > max(keep, KEEP_NEWEST + 2):
        k = min(range(1, len(left) - KEEP_NEWEST),
                key=lambda i: (times[left[i + 1]] - times[left[i - 1]]) / max(1.0, now - times[left[i]]))
        gone.append(left.pop(k))
    return gone


def norm(path: str) -> str:
    """Normalize a virtual path: strip each segment, so that no name begins or
    ends with a space, and drop empty, '.' and '..' ones. A path can never name
    anything outside the virtual tree, is bounded, since every folder along it
    is a row, and normalizing it again changes nothing."""
    parts = [p for p in map(_clean_name, path.split("/")) if p]
    joined = "/".join(parts)
    if len(joined) > MAX_PATH_CHARS or len(parts) > MAX_PATH_SEGMENTS or any(len(p) > MAX_SEGMENT_CHARS for p in parts):
        raise BadPath("that path is too long or too deep")
    return joined


def _free_name(name: str, raw: str, taken: set[str], document: bool) -> str:
    """`name`, or when it is taken the first of "name (2)", "name (3)" ... that is not."""
    stem, ext = os.path.splitext(name) if document else (name, "")
    room, n = max(len(raw), 32), 1      # hardly longer than what it replaces, so that the path stays within its bounds
    while name in taken:
        n += 1
        mark = f" ({n}){ext}"
        name = stem[:max(room - len(mark), 1)].rstrip() + mark
    return name


def _renames(documents: list[str], folders: list[str]) -> tuple[dict[str, str], dict[str, str]]:
    """What to rename so that norm() leaves every stored path as it is: old -> new for the documents, and for the
    folders, those that are only the path of their documents included. A name that is taken gets a number, so that
    nothing is merged or replaced, and one that norm() would drop becomes "untitled"."""
    nodes = {(path, True) for path in documents}
    for path, document in [*((p, True) for p in documents), *((p, False) for p in folders)]:
        parts = path.split("/")
        nodes.update(("/".join(parts[:i]), False) for i in range(1, len(parts) + (not document)))
    children: dict[str, list[tuple[str, bool]]] = {}
    for path, document in nodes:
        parent, _, name = path.rpartition("/")
        children.setdefault(parent, []).append((name, document))
    moved = {"": ""}                    # a folder's old path -> its new one
    renamed_documents, renamed_folders = {}, {}
    for parent in sorted(children, key=lambda p: p.count("/") + 1 if p else 0):      # a folder before what is in it
        taken = {name for name, _ in children[parent] if name == _clean_name(name)}
        for name, document in sorted(children[parent]):
            new = name
            if not name or name != _clean_name(name):
                new = _free_name(_clean_name(name) or "untitled", name, taken, document)
                taken.add(new)
            old = f"{parent}/{name}" if parent else name
            path = f"{moved[parent]}/{new}" if moved[parent] else new
            if not document:
                moved[old] = path
            if path != old:
                (renamed_documents if document else renamed_folders)[old] = path
    return renamed_documents, renamed_folders


def followed(path: str, folders: dict[str, str]) -> str:
    """`path` once the folders in `folders` (old -> new) are renamed: the deepest that holds it, or is it, says how."""
    parts = path.split("/")
    for i in range(len(parts), 0, -1):
        new = folders.get("/".join(parts[:i]))
        if new is not None:
            return "/".join([new, *parts[i:]])
    return path


def _under(folder: str) -> tuple[str, str]:
    """SQL bounds (low, high) for 'every path below this folder'. A range test,
    not LIKE: '_' and '%' are legal in a folder name and LIKE would read them as
    wildcards, so removing 'a_b' would also take everything under 'axb'."""
    return folder + "/", folder + "0"      # '0' is the character after '/'


def _snippet(line: str, at: int, width: int, around: int = 80) -> str:
    """The line, or when it is long the part of it around the match."""
    start, end = max(0, at - around), min(len(line), at + width + around)
    return ("…" if start else "") + line[start:end].strip() + ("…" if end < len(line) else "")


def _locked(method):
    """One sqlite connection is shared by every request thread, and a method
    is several statements ending in one commit. Without the lock two requests
    can interleave inside each other's transaction."""
    @functools.wraps(method)
    def wrapper(self, *args, **kwargs):
        with self._lock:
            return method(self, *args, **kwargs)
    return wrapper


class VFS:
    def __init__(self, root: Path):
        self.root = Path(root)
        self.root.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()
        self.blobs = BlobStore(self.root)
        self._words = functools.lru_cache(maxsize=4096)(self._count_words)   # blobs never change, so a count never goes stale
        self._heading = functools.lru_cache(maxsize=4096)(self._first_heading)
        self.db = sqlite3.connect(self.root / "index.sqlite", check_same_thread=False)
        self.db.row_factory = sqlite3.Row
        self.db.execute("PRAGMA journal_mode=WAL")
        self.db.execute(f"PRAGMA busy_timeout={BUSY_TIMEOUT_MS}")
        self.db.executescript(SCHEMA)
        # migrate older DBs that predate the deleted_at tombstone column
        cols = [r[1] for r in self.db.execute("PRAGMA table_info(documents)").fetchall()]
        if "deleted_at" not in cols:
            self.db.execute("ALTER TABLE documents ADD COLUMN deleted_at REAL")
        if "who" not in [r[1] for r in self.db.execute("PRAGMA table_info(versions)").fetchall()]:
            self.db.execute("ALTER TABLE versions ADD COLUMN who TEXT")
        self.db.commit()

    def close(self) -> None:
        with self._lock:
            self.db.close()

    @contextlib.contextmanager
    def connection(self, patience: float):
        """The index's connection, for a module that keeps tables of its own in it. Waits at most `patience` seconds for
        its turn (or TimeoutError), and as long again for another process that is writing."""
        if not self._lock.acquire(timeout=patience):
            raise TimeoutError("the index is in use")
        try:
            self.db.execute(f"PRAGMA busy_timeout={int(patience * 1000)}")
            try:
                yield self.db
            finally:
                self.db.execute(f"PRAGMA busy_timeout={BUSY_TIMEOUT_MS}")
        finally:
            self._lock.release()

    # --- reads ---
    @_locked
    def tree(self) -> list[dict]:
        rows = self.db.execute(
            "SELECT path, title, current_hash, created_at, updated_at FROM documents "
            "WHERE deleted_at IS NULL ORDER BY path"
        ).fetchall()
        return [dict(r) for r in rows]

    @_locked
    def folders(self) -> list[str]:
        return [r["path"] for r in
                self.db.execute("SELECT path FROM folders ORDER BY path").fetchall()]

    @_locked
    def structure(self) -> dict:
        """Everything the UI needs to render a directory tree: explicit folders
        (including empty ones) + live documents."""
        return {"folders": self.folders(), "documents": self.tree(), "shortcuts": self.shortcuts()}

    @_locked
    def shortcuts(self) -> list[dict]:
        """{path, folder}: the document at `path` shows in `folder` as well. Those of deleted documents are left out; they
        are there again when the document is."""
        return [dict(r) for r in self.db.execute(
            "SELECT d.path, s.folder FROM shortcuts s JOIN documents d ON d.id=s.doc_id WHERE d.deleted_at IS NULL ORDER BY s.folder, d.path")]

    @_locked
    def add_shortcut(self, path: str, folder: str) -> dict:
        path, folder = norm(path), norm(folder)
        row = self.db.execute("SELECT id FROM documents WHERE path=? AND deleted_at IS NULL", (path,)).fetchone()
        if row is None:
            raise ValueError(f"no document at {path!r}")
        if folder == path.rpartition("/")[0]:
            raise ValueError("the document is in that folder already")
        if folder and self._exists("documents", folder) and not self._is_folder(folder):
            raise ValueError(f"{folder!r} is a document, not a folder")
        if folder:
            self.mkdir(folder)      # one that is only the path of its documents would go away with them
        self.db.execute("INSERT OR IGNORE INTO shortcuts(doc_id, folder, created_at) VALUES(?,?,?)", (row["id"], folder, time.time()))
        self.db.commit()
        return {"path": path, "folder": folder}

    @_locked
    def remove_shortcut(self, path: str, folder: str) -> bool:
        gone = self.db.execute("DELETE FROM shortcuts WHERE folder=? AND doc_id=(SELECT id FROM documents WHERE path=?)",
                               (norm(folder), norm(path))).rowcount
        self.db.commit()
        return gone > 0

    def structure_with(self, words: bool = False, headings: bool = False) -> dict:
        """structure() with what has to be read from each document: its word count, for the list's details, and a markdown
        document's first heading, for going to it by title. Read outside the lock, as the history's counts are."""
        listed = self.structure()
        for document in listed["documents"]:
            if words:
                document["words"] = self._if_readable(self._words, document["current_hash"])
            if headings and document["path"].endswith(".md"):
                document["heading"] = self._if_readable(self._heading, document["current_hash"])
        return listed

    @_locked
    def read(self, path: str, live_only: bool = False) -> dict | None:
        path = norm(path)
        r = self.db.execute("SELECT * FROM documents WHERE path=?", (path,)).fetchone()
        if not r or (live_only and r["deleted_at"] is not None):
            return None
        content = self.blobs.get(r["current_hash"]).decode("utf-8", "replace")
        return {"path": r["path"], "title": r["title"], "hash": r["current_hash"],
                "content": content, "created_at": r["created_at"], "updated_at": r["updated_at"]}

    @_locked
    def find(self, path: str, live_only: bool = False) -> str | None:
        """The path of the document at `path` as it is stored, or None. Its text is not read."""
        path = norm(path)
        r = self.db.execute("SELECT deleted_at FROM documents WHERE path=?", (path,)).fetchone()
        return path if r and not (live_only and r["deleted_at"] is not None) else None

    @_locked
    def live_documents(self, folder: str = "") -> list[dict]:
        """Path and updated_at of every live document, in path order: all of them, or those below `folder`."""
        folder = norm(folder)
        low, high = _under(folder) if folder else ("", "\U0010ffff")
        rows = self.db.execute(
            "SELECT path, updated_at FROM documents WHERE deleted_at IS NULL AND path >= ? AND path < ? ORDER BY path",
            (low, high)).fetchall()
        return [dict(r) for r in rows]

    @_locked
    def folders_in(self, folder: str = "") -> list[str]:
        """The folder rows: all of them, or `folder` itself and the ones below it."""
        if not folder:
            return self.folders()
        folder = norm(folder)
        low, high = _under(folder)
        return [r["path"] for r in self.db.execute(
            "SELECT path FROM folders WHERE path=? OR (path >= ? AND path < ?) ORDER BY path",
            (folder, low, high)).fetchall()]

    @_locked
    def history(self, path: str) -> list[dict]:
        path = norm(path)
        r = self.db.execute("SELECT id FROM documents WHERE path=?", (path,)).fetchone()
        if not r:
            return []
        rows = self.db.execute(
            "SELECT hash, at, who FROM versions WHERE doc_id=? ORDER BY at DESC", (r["id"],)
        ).fetchall()
        return [{k: x[k] for k in x.keys() if k != "who" or x[k]} for x in rows]

    @staticmethod
    def _if_readable(read, digest: str):
        """read(digest), or None for a blob that cannot be read. Outside the caches, so that one put right is read."""
        try:
            return read(digest)
        except (OSError, ValueError):
            return None

    def _count_words(self, digest: str) -> int:
        return len(self.blobs.get(digest).decode("utf-8", "replace").split())

    def _first_heading(self, digest: str) -> str | None:
        text = self.blobs.get(digest).decode("utf-8", "replace")
        fenced = False
        for line in text.split("\n"):
            if FENCE.match(line):
                fenced = not fenced
            elif not fenced and (found := HEADING.match(line)):
                words = found[1].strip()
                open_end = words.rstrip("#")      # a closing run of "#" is dropped; done here, as a pattern for it backtracks badly
                if not open_end or open_end[-1] in " \t":
                    words = open_end.rstrip()
                if words:
                    return words[:200]
        return None

    def history_with_words(self, path: str) -> list[dict]:
        """The versions of history() with each one's word count, for the page's list of earlier versions. The
        counts are read outside the lock and remembered, so opening the list twice costs one pass over the blobs."""
        return [dict(v, words=self._if_readable(self._words, v["hash"])) for v in self.history(path)]

    @_locked
    def version_content(self, path: str, digest: str) -> str | None:
        """Read the exact text of one historical version. The hash must belong
        to this document's own version chain (or be its current hash) — we never
        serve an arbitrary blob by hash through this door."""
        path = norm(path)
        r = self.db.execute("SELECT id, current_hash FROM documents WHERE path=?", (path,)).fetchone()
        if not r:
            return None
        allowed = digest == r["current_hash"] or self.db.execute(
            "SELECT 1 FROM versions WHERE doc_id=? AND hash=? LIMIT 1", (r["id"], digest)).fetchone()
        if not allowed:
            return None
        return self.blobs.get(digest).decode("utf-8", "replace")

    @_locked
    def restore(self, path: str, digest: str) -> dict | None:
        """Restore an earlier version as the document's current text. Implemented
        as a forward write of that old content into a fresh version slot, so the
        current text is never lost — restoring is itself an undoable edit."""
        path = norm(path)
        content = self.version_content(path, digest)
        if content is None:
            return None
        row = self.db.execute("SELECT id, current_hash FROM documents WHERE path=?", (path,)).fetchone()
        if row["current_hash"] == digest:
            # already at this version — nothing to write, just report it
            return {"path": path, "hash": digest, "content": content, "new_version": False}
        now = time.time()
        self.db.execute("INSERT INTO versions(doc_id,hash,at) VALUES(?,?,?)", (row["id"], digest, now))
        self.db.execute("UPDATE documents SET current_hash=?, updated_at=? WHERE id=?", (digest, now, row["id"]))
        self.db.commit()
        self._emit_manifest()
        return {"path": path, "hash": digest, "content": content, "new_version": True}

    def search(self, needle: str, folder: str = "", limit: int = 100) -> dict:
        """The lines of live documents that contain `needle`, whatever its case, in path order: at most
        `limit` of them, and `more` when there are others. The documents are read outside the lock.
        `unreadable` names those that were passed over because their text could not be read."""
        needle, matches, unreadable = needle.casefold(), [], []

        def found(more: bool) -> dict:
            return {"matches": matches, "more": more, **({"unreadable": unreadable} if unreadable else {})}

        for entry in self.live_documents(folder):
            try:
                doc = self.read(entry["path"], live_only=True)
            except OSError:
                unreadable.append(entry["path"])
                continue
            if doc is None or needle not in doc["content"].casefold():
                continue
            for number, line in enumerate(doc["content"].split("\n"), 1):
                at = line.casefold().find(needle)
                if at < 0:
                    continue
                if len(matches) == limit:
                    return found(True)
                matches.append({"path": doc["path"], "line": number, "snippet": _snippet(line, at, len(needle))})
        return found(False)

    # --- writes ---
    @_locked
    def save(self, path: str, content: str, title: str | None = None, keep_previous: bool = False, who: str | None = None) -> dict:
        path = norm(path)
        if not path:
            raise ValueError("empty path")
        digest = self.blobs.put(content.encode("utf-8"))
        now = time.time()
        row = self.db.execute("SELECT * FROM documents WHERE path=?", (path,)).fetchone()

        # New document -> first version.
        if row is None:
            cur = self.db.execute(
                "INSERT INTO documents(path,title,current_hash,created_at,updated_at) VALUES(?,?,?,?,?)",
                (path, title or path.rsplit("/", 1)[-1], digest, now, now))
            self.db.execute("INSERT INTO versions(doc_id,hash,at,who) VALUES(?,?,?,?)", (cur.lastrowid, digest, now, who))
            self.db.commit()
            self._emit_manifest()
            # first version of a new doc = a new version slot -> worth ingesting
            return {"path": path, "hash": digest, "changed": True, "new_version": True}

        doc_id = row["id"]
        # Writing to a deleted path brings the document back. Left tombstoned it
        # would stay hidden from the tree and the reaper would purge the new text.
        revived = row["deleted_at"] is not None
        if revived:
            self.db.execute("UPDATE documents SET deleted_at=NULL WHERE id=?", (doc_id,))
        # Identical content -> idempotent no-op (content-addressing pays off here).
        if row["current_hash"] == digest:
            if revived:
                self.db.commit()
                self._emit_manifest()
            return {"path": path, "hash": digest, "changed": False, "new_version": False, "revived": revived}

        # Content changed. Coalesce into the current ~30s version slot: a save
        # arriving within VERSION_CADENCE_S of the latest version REPLACES it
        # (the intermediate blob is GC'd); otherwise it opens a new slot. A write
        # with `keep_previous` always opens one, so what it replaces stays readable.
        latest = self.db.execute(
            "SELECT id, hash, at, who FROM versions WHERE doc_id=? ORDER BY at DESC LIMIT 1", (doc_id,)).fetchone()
        replaced = None
        # a named assistant's writing never goes into a slot that is not its own
        if latest and not keep_previous and who == latest["who"] and (now - latest["at"]) < VERSION_CADENCE_S:
            replaced = latest["hash"]
            self.db.execute("UPDATE versions SET hash=? WHERE id=?", (digest, latest["id"]))
            new_version = False   # coalesced into the open slot — not a new version
        else:
            self.db.execute("INSERT INTO versions(doc_id,hash,at,who) VALUES(?,?,?,?)", (doc_id, digest, now, who))
            new_version = True    # opened a new 30s slot — worth (re)ingesting
        new_title = title if title is not None else row["title"]
        self.db.execute("UPDATE documents SET current_hash=?, updated_at=?, title=? WHERE id=?",
                        (digest, now, new_title, doc_id))

        dropped = self._thin(doc_id, now) if new_version else []
        self.db.commit()

        # GC any blob no longer referenced by a version or a document's current_hash.
        for h in [replaced, *dropped]:
            self._gc_blob(h)
        self._emit_manifest()
        return {"path": path, "hash": digest, "changed": True, "new_version": new_version, "revived": revived}

    def _thin(self, doc_id: int, now: float) -> list[str]:
        """Past RETENTION_VERSIONS, take versions out of the history where they are missed least (thinned). Returns the
        hashes they held, for the caller to let go of once this is committed."""
        rows = self.db.execute("SELECT id, hash, at FROM versions WHERE doc_id=? ORDER BY at, id", (doc_id,)).fetchall()
        if len(rows) <= RETENTION_VERSIONS:
            return []
        gone = thinned([r["at"] for r in rows], RETENTION_VERSIONS, now)
        self.db.executemany("DELETE FROM versions WHERE id=?", [(rows[i]["id"],) for i in gone])
        return [rows[i]["hash"] for i in gone]

    def _gc_blob(self, digest: str | None) -> None:
        if not digest:
            return
        if self.db.execute("SELECT 1 FROM versions WHERE hash=? LIMIT 1", (digest,)).fetchone():
            return
        if self.db.execute("SELECT 1 FROM documents WHERE current_hash=? LIMIT 1", (digest,)).fetchone():
            return
        try:
            self.blobs._path(digest).unlink()
        except FileNotFoundError:
            pass

    @_locked
    def mkdir(self, path: str) -> dict:
        """Create a folder (and any missing ancestors). Empty folders persist."""
        path = norm(path)
        if not path:
            raise ValueError("empty folder path")
        now = time.time()
        parts = path.split("/")
        for i in range(1, len(parts) + 1):
            anc = "/".join(parts[:i])
            self.db.execute("INSERT OR IGNORE INTO folders(path, created_at) VALUES(?,?)", (anc, now))
        self.db.commit()
        return {"folder": path}

    @_locked
    def rmdir(self, path: str, recursive: bool = False) -> dict:
        """Remove a folder. Without recursive, refuse if it still holds folders
        or live documents. With recursive, soft-delete every doc underneath and
        drop the subfolders. A folder that is not there is refused either way. The caller fires on_delete for each deleted doc."""
        path = norm(path)
        low, high = _under(path)
        docs = [r["path"] for r in self.db.execute(
            "SELECT path FROM documents WHERE deleted_at IS NULL AND path >= ? AND path < ?",
            (low, high)).fetchall()]
        subs = [r["path"] for r in self.db.execute(
            "SELECT path FROM folders WHERE path=? OR (path >= ? AND path < ?)",
            (path, low, high)).fetchall()]
        if not docs and not subs:
            raise ValueError(f"no folder at {path!r}, so there is nothing to remove (one that was never created by "
                             "itself goes away with its last document)")
        shortcuts = [s for s in self.shortcuts() if s["folder"] == path or s["folder"].startswith(path + "/")]
        if not recursive and (docs or shortcuts or [s for s in subs if s != path]):
            raise ValueError("folder not empty")
        for d in docs:
            self.delete(d)
        for s in subs:
            self.db.execute("DELETE FROM folders WHERE path=?", (s,))
        self.db.execute("DELETE FROM shortcuts WHERE folder=? OR (folder >= ? AND folder < ?)", (path, low, high))
        self.db.commit()
        return {"removed_folder": path, "deleted_docs": docs, "shortcuts": shortcuts}

    @_locked
    def move(self, old: str, new: str, kind: str | None = None) -> dict:
        """Move/rename a file OR a folder. A folder move cascades to every
        descendant folder and document (prefix rewrite), the way mv works on a
        directory. Pure metadata — no blob touched. Refuses, with a reason,
        anything that would overwrite or orphan something, and with `kind`
        ("document" or "folder") anything that is the other one."""
        old, new = norm(old), norm(new)
        if not old or not new:
            raise ValueError("empty path")
        is_folder = self._is_folder(old) and not (kind == "document" and self._exists("documents", old))
        if kind and kind != ("folder" if is_folder else "document"):
            raise ValueError(f"no {kind} at {old!r}")
        if old == new:
            return {"path": new, "folder": is_folder, "moved_docs": []}
        now = time.time()
        try:
            if is_folder:
                result = self._move_folder(old, new, now)
            else:
                result = self._move_file(old, new, now)
        except sqlite3.IntegrityError:
            self.db.rollback()
            raise ValueError(f"something already exists at {new!r}")
        except ValueError:
            self.db.rollback()
            raise
        self.db.commit()
        self._emit_manifest()
        return result

    def _exists(self, table: str, path: str) -> bool:
        return self.db.execute(f"SELECT 1 FROM {table} WHERE path=?", (path,)).fetchone() is not None

    @_locked
    def has_document(self, path: str) -> bool:
        """Whether there is a document at `path`, deleted ones aside."""
        return self.db.execute("SELECT 1 FROM documents WHERE path=? AND deleted_at IS NULL", (norm(path),)).fetchone() is not None

    def _is_folder(self, path: str) -> bool:
        """A folder is a row of its own, or only the path its live documents share."""
        low, high = _under(path)
        return self._exists("folders", path) or self.db.execute(
            "SELECT 1 FROM documents WHERE deleted_at IS NULL AND path >= ? AND path < ? LIMIT 1",
            (low, high)).fetchone() is not None

    def _move_file(self, old: str, new: str, now: float) -> dict:
        if not self._exists("documents", old):
            raise ValueError(f"no document at {old!r}")
        if self._exists("documents", new) or self._is_folder(new):
            raise ValueError(f"something already exists at {new!r}")
        self.db.execute("UPDATE documents SET path=?, updated_at=? WHERE path=?", (new, now, old))
        self._drop_needless_shortcuts()
        return {"path": new, "folder": False, "moved_docs": [(old, new)]}

    def _drop_needless_shortcuts(self) -> None:
        """Those in the folder their document is in by now."""
        for r in self.db.execute("SELECT s.doc_id, s.folder, d.path FROM shortcuts s JOIN documents d ON d.id=s.doc_id").fetchall():
            if r["path"].rpartition("/")[0] == r["folder"]:
                self.db.execute("DELETE FROM shortcuts WHERE doc_id=? AND folder=?", (r["doc_id"], r["folder"]))

    def _move_folder(self, old: str, new: str, now: float) -> dict:
        if new.startswith(old + "/"):
            raise ValueError("a folder cannot move into itself")
        if self._is_folder(new) or self._exists("documents", new):
            raise ValueError(f"something already exists at {new!r}")
        low, high = _under(old)
        for r in self.db.execute("SELECT path FROM folders WHERE path=? OR (path >= ? AND path < ?)",
                                 (old, low, high)).fetchall():
            self.db.execute("UPDATE folders SET path=? WHERE path=?", (new + r["path"][len(old):], r["path"]))
        moved_docs = []
        for r in self.db.execute("SELECT path FROM documents WHERE path >= ? AND path < ?", (low, high)).fetchall():
            target = new + r["path"][len(old):]
            self.db.execute("UPDATE documents SET path=?, updated_at=? WHERE path=?", (target, now, r["path"]))
            moved_docs.append((r["path"], target))
        for r in self.db.execute("SELECT DISTINCT folder FROM shortcuts WHERE folder=? OR (folder >= ? AND folder < ?)", (old, low, high)).fetchall():
            self.db.execute("UPDATE shortcuts SET folder=? WHERE folder=?", (new + r["folder"][len(old):], r["folder"]))
        self._drop_needless_shortcuts()
        return {"path": new, "folder": True, "moved_docs": moved_docs}

    @_locked
    def delete(self, path: str) -> dict:
        """Soft delete: tombstone the doc (hidden from the tree/manifest, kept
        in the DB + blobs) so recall can exclude it immediately and the reaper
        can physically purge it later — the gap is a free undo window."""
        path = norm(path)
        self.db.execute("UPDATE documents SET deleted_at=? WHERE path=? AND deleted_at IS NULL",
                        (time.time(), path))
        self.db.commit()
        self._emit_manifest()
        return {"deleted": path}

    @_locked
    def undelete(self, path: str) -> dict:
        path = norm(path)
        found = self.db.execute("UPDATE documents SET deleted_at=NULL WHERE path=?", (path,)).rowcount
        self.db.commit()
        self._emit_manifest()
        return {"restored": path if found else None}

    @_locked
    def tombstones(self, older_than_s: float | None = None) -> list[dict]:
        """Deleted docs, optionally only those tombstoned longer than a grace
        period (for the reaper)."""
        if older_than_s is None:
            rows = self.db.execute(
                "SELECT path, deleted_at FROM documents WHERE deleted_at IS NOT NULL").fetchall()
        else:
            cutoff = time.time() - older_than_s
            rows = self.db.execute(
                "SELECT path, deleted_at FROM documents WHERE deleted_at IS NOT NULL AND deleted_at < ?",
                (cutoff,)).fetchall()
        return [dict(r) for r in rows]

    @_locked
    def deleted_at(self, path: str) -> float | None:
        """When the document at `path` was deleted. None: it is not, or there is none."""
        row = self.db.execute("SELECT deleted_at FROM documents WHERE path=?", (norm(path),)).fetchone()
        return row["deleted_at"] if row else None

    @_locked
    def tombstoned_bytes(self) -> int:
        """Disk held only by deleted documents: their blobs that no live document's versions use."""
        rows = self.db.execute(
            "SELECT d.current_hash AS hash FROM documents d WHERE d.deleted_at IS NOT NULL "
            "UNION SELECT v.hash FROM versions v JOIN documents d ON d.id = v.doc_id WHERE d.deleted_at IS NOT NULL").fetchall()
        live = {r["hash"] for r in self.db.execute(
            "SELECT current_hash AS hash FROM documents WHERE deleted_at IS NULL "
            "UNION SELECT v.hash FROM versions v JOIN documents d ON d.id = v.doc_id WHERE d.deleted_at IS NULL").fetchall()}
        return sum(self.blobs.size(r["hash"]) for r in rows if r["hash"] not in live)

    @_locked
    def purge(self, path: str) -> dict:
        """Hard delete: remove the doc row + all its versions, and GC every blob
        no longer referenced. Called by the reaper after PG/Qdrant are cleared."""
        path = norm(path)
        r = self.db.execute("SELECT id, current_hash FROM documents WHERE path=?", (path,)).fetchone()
        if not r:
            return {"purged": path, "found": False}
        hashes = [x["hash"] for x in
                  self.db.execute("SELECT hash FROM versions WHERE doc_id=?", (r["id"],)).fetchall()]
        hashes.append(r["current_hash"])
        self.db.execute("DELETE FROM versions WHERE doc_id=?", (r["id"],))
        self.db.execute("DELETE FROM shortcuts WHERE doc_id=?", (r["id"],))
        self.db.execute("DELETE FROM documents WHERE id=?", (r["id"],))
        self.db.commit()
        for h in set(hashes):
            self._gc_blob(h)
        self._emit_manifest()
        return {"purged": path, "found": True}

    # --- paths stored before norm() stripped each segment ---
    @_locked
    def clean_paths(self) -> None:
        """Rename what norm() would no longer find, a name that begins or ends with a space. Versions go with their
        document. Each rename is recorded in the same transaction, for the caller to carry over what else is keyed by
        path (uncarried, carried) and for a request that still says the old name (former). Does nothing a second time."""
        documents, folders = _renames([r["path"] for r in self.db.execute("SELECT path FROM documents")], self.folders())
        if not documents and not folders:
            return
        with self.db:
            for table, renamed, folder in (("documents", documents, 0), ("folders", folders, 1)):
                for old, new in renamed.items():
                    self.db.execute(f"UPDATE {table} SET path=? WHERE path=?", (new, old))
                    self.db.execute("INSERT OR REPLACE INTO renames(old, new, folder) VALUES(?,?,?)", (old, new, folder))
        self._emit_manifest()

    @_locked
    def uncarried(self) -> tuple[dict[str, str], dict[str, str]]:
        """The renames of documents and of folders, old -> new, that are not carried over yet."""
        rows = self.db.execute("SELECT old, new, folder FROM renames WHERE NOT carried").fetchall()
        return ({r["old"]: r["new"] for r in rows if not r["folder"]},
                {r["old"]: r["new"] for r in rows if r["folder"]})

    @_locked
    def carried(self) -> None:
        with self.db:
            self.db.execute("UPDATE renames SET carried=1")

    @_locked
    def former(self, path: str, folder: bool = False) -> str | None:
        """The path now of the document, or folder, that was renamed from exactly `path`, or None."""
        r = self.db.execute("SELECT new FROM renames WHERE old=? AND folder=?", (path, folder)).fetchone()
        return r["new"] if r else None

    def _emit_manifest(self):
        m = {r["path"]: r["current_hash"] for r in
             self.db.execute("SELECT path, current_hash FROM documents WHERE deleted_at IS NULL").fetchall()}
        tmp = self.root / "manifest.json.tmp"
        tmp.write_text(json.dumps(m, indent=2, sort_keys=True))
        tmp.replace(self.root / "manifest.json")
