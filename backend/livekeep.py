"""Live sessions carried over a restart (docs/storage.md).

A live session is a Yjs document in memory. When the server stops in good order it writes each one to
<state>/live-sessions.json, and when it starts again it takes them up under the same id, so a tab goes on as after a lost
connection: it sends what it still holds, and nothing has to be merged by comparing texts. The file is taken away as it is read.
After a crash there is none, or only if one was never read: then tabs rejoin with their text, as before. A session is taken
up only if what is stored is still the text that was stored when it was written down.
"""
from __future__ import annotations

import base64
import json
import logging
import os
import pathlib

from pycrdt import Doc, Text

import siteconfig

log = logging.getLogger("writer.livekeep")
FILE = siteconfig.STATE_DIR / "live-sessions.json"
VERSION = 1
MAX_BYTES = 64 * 1024 * 1024      # of all sessions together; those used last go first


def _b64(data: bytes) -> str:
    return base64.b64encode(data).decode()


def packed(path: str, session: dict, stored_hash: str) -> dict:
    return {"path": path, "stored": stored_hash, "id": session["id"], "client": session["doc"].client_id,
            "state": _b64(session["doc"].get_update()), "pending": [_b64(u) for u in session["pending"]],
            "seed": session["seed"], "seed_text": session["seed_text"], "refused": bool(session.get("refused")),
            "aclock": session.get("aclock", 0)}


def unpacked(kept: dict) -> dict:
    """What a session is made of, without what belongs to the running server (its lock, when it was used)."""
    doc = Doc(client_id=kept["client"])
    doc.apply_update(base64.b64decode(kept["state"]))
    pending = [base64.b64decode(u) for u in kept["pending"]]
    for update in pending:
        doc.apply_update(update)
    str(doc.get("content", type=Text))      # a state that is not a document fails here, not in a request
    return {"id": kept["id"], "doc": doc, "seed": kept["seed"], "seed_text": kept["seed_text"], "pending": pending,
            "refused": kept["refused"], "aclock": kept["aclock"]}


def write(sessions: list[dict], file: pathlib.Path | None = None) -> int:
    """Write down `sessions`, packed, the most important first. Returns how many fitted."""
    file, kept, size = file or FILE, [], 0
    for session in sessions:
        size += len(session["state"]) + len(session["seed"]) + len(session["seed_text"].encode()) + sum(map(len, session["pending"]))
        if size > MAX_BYTES:
            log.warning("%d live sessions are too much to carry over the restart; their tabs rejoin", len(sessions) - len(kept))
            break
        kept.append(session)
    file.parent.mkdir(parents=True, exist_ok=True)
    part = file.with_name(file.name + ".part")
    fd = os.open(part, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with open(fd, "w") as f:
        json.dump({"v": VERSION, "sessions": kept}, f)
        f.flush()
        os.fsync(f.fileno())
    os.replace(part, file)
    return len(kept)


def take(file: pathlib.Path | None = None) -> list[dict]:
    """The sessions that were written down, once: the file is gone before they are used, so that a server which then
    dies does not find them again, older than what its tabs have sent since."""
    file = file or FILE
    try:
        raw = file.read_bytes()
    except FileNotFoundError:
        return []
    except OSError as e:
        log.warning("the kept live sessions cannot be read: %s", e)
        raw = b"{}"
    try:
        file.unlink()
    except OSError as e:
        log.warning("the kept live sessions cannot be taken away, so they are not used: %s", e)
        return []
    try:
        data = json.loads(raw)
        return data["sessions"] if data["v"] == VERSION else []
    except (ValueError, KeyError, TypeError):
        log.warning("the kept live sessions are not readable; tabs rejoin")
        return []
